import fs from 'node:fs';
import path from 'node:path';
import { spawn, exec } from 'node:child_process';
import type { ToolDefinition } from '../providers/openrouter.js';

export interface ToolResult {
  ok: boolean;
  output?: string;
  error?: string;
}

// Callback for write_file and run_shell confirmation (injected from TUI or test stubs)
export type ConfirmFn = (prompt: string, preview: string) => Promise<boolean>;
// Callback for streaming shell output lines to the UI
export type ShellLineFn = (line: string) => void;

// Shell blocklist — substring match (case-insensitive)
const SHELL_BLOCKLIST = [
  'rm -rf', 'rm -r', 'rmdir', 'drop table', 'format c:', 'mkfs', 'dd if=',
  'sudo rm', '> /dev/', 'find / -delete', 'chmod 777 /', 'truncate -s 0',
  'shred', 'git push --force',
] as const;

function isBlocked(command: string): boolean {
  const lower = command.toLowerCase();
  return SHELL_BLOCKLIST.some(pattern => lower.includes(pattern));
}

const READ_FILE_MAX_BYTES = 8 * 1024; // 8 KB — keeps token usage within Groq free limits
const LIST_DIR_DEPTH = 2;
const SHELL_TIMEOUT_MS = 60_000;
const SHELL_MAX_OUTPUT_CHARS = 10_000;

// ── Tool implementations ───────────────────────────────────────────────────

export async function readFile(filePath: string): Promise<ToolResult> {
  try {
    const resolved = path.resolve(filePath);
    const stat = fs.statSync(resolved);
    let content = fs.readFileSync(resolved, 'utf8');
    if (stat.size > READ_FILE_MAX_BYTES) {
      content = content.slice(0, READ_FILE_MAX_BYTES) + `\n[file truncated — ${stat.size - READ_FILE_MAX_BYTES} bytes omitted]`;
    }
    return { ok: true, output: content };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') return { ok: false, error: `file not found: ${filePath}` };
    if (e.code === 'EACCES') return { ok: false, error: `permission denied: ${filePath}` };
    return { ok: false, error: (err as Error).message };
  }
}

export async function writeFile(
  filePath: string,
  content: string,
  confirmFn: ConfirmFn,
): Promise<ToolResult> {
  const preview = content.split('\n').slice(0, 20).join('\n')
    + (content.split('\n').length > 20 ? `\n[and ${content.split('\n').length - 20} more lines...]` : '');

  let approved: boolean;
  try {
    approved = await Promise.race([
      confirmFn(`Write ${filePath}?`, preview),
      new Promise<boolean>((_, reject) =>
        setTimeout(() => reject(new Error('CONFIRM_TIMEOUT')), 30_000)
      ),
    ]);
  } catch {
    return { ok: false, error: 'CANCELLED (timeout or interrupted)' };
  }

  if (!approved) return { ok: false, error: 'CANCELLED' };

  try {
    const dir = path.dirname(path.resolve(filePath));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.resolve(filePath), content, 'utf8');
    return { ok: true, output: `wrote ${filePath}` };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'EACCES') return { ok: false, error: `permission denied: ${filePath}` };
    if (e.code === 'ENOSPC') return { ok: false, error: 'disk full' };
    return { ok: false, error: (err as Error).message };
  }
}

export async function runShell(
  command: string,
  confirmFn: ConfirmFn,
  onLine?: ShellLineFn,
): Promise<ToolResult> {
  if (isBlocked(command)) {
    let approved: boolean;
    try {
      approved = await Promise.race([
        confirmFn(`⚠ Potentially destructive command`, `$ ${command}`),
        new Promise<boolean>((_, reject) =>
          setTimeout(() => reject(new Error('CONFIRM_TIMEOUT')), 30_000)
        ),
      ]);
    } catch {
      return { ok: false, error: 'CANCELLED (timeout)' };
    }
    if (!approved) return { ok: false, error: 'CANCELLED' };
  }

  return new Promise((resolve) => {
    const child = spawn('sh', ['-c', command], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, SHELL_TIMEOUT_MS);

    function handleData(chunk: Buffer) {
      const text = chunk.toString();
      output += text;
      if (onLine) {
        for (const line of text.split('\n')) {
          if (line.trim()) onLine(line);
        }
      }
    }

    child.stdout.on('data', handleData);
    child.stderr.on('data', handleData);

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        resolve({ ok: false, error: `command timed out after 60s` });
        return;
      }
      if (output.length > SHELL_MAX_OUTPUT_CHARS) {
        output = output.slice(0, SHELL_MAX_OUTPUT_CHARS) + `\n[output truncated — ${output.length - SHELL_MAX_OUTPUT_CHARS} chars omitted]`;
      }
      resolve({
        ok: code === 0,
        output: output || '(no output)',
        error: code !== 0 ? `exit code ${code}` : undefined,
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: err.message });
    });
  });
}

export async function listDir(dirPath: string): Promise<ToolResult> {
  try {
    const entries = readdirRecursive(path.resolve(dirPath), 0);
    return { ok: true, output: entries.join('\n') || '(empty directory)' };
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') return { ok: false, error: `directory not found: ${dirPath}` };
    return { ok: false, error: (err as Error).message };
  }
}

function readdirRecursive(dir: string, depth: number): string[] {
  if (depth > LIST_DIR_DEPTH) return [];
  const entries: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const relative = path.relative(process.cwd(), path.join(dir, entry.name));
    entries.push(entry.isDirectory() ? `${relative}/` : relative);
    if (entry.isDirectory()) {
      entries.push(...readdirRecursive(path.join(dir, entry.name), depth + 1));
    }
  }
  return entries;
}

export async function searchCode(query: string, searchPath = '.'): Promise<ToolResult> {
  return new Promise((resolve) => {
    // Try ripgrep first, fall back to grep
    const rgCmd = `rg -n "${query.replace(/"/g, '\\"')}" "${path.resolve(searchPath)}" 2>/dev/null`;
    exec(rgCmd, { timeout: 10_000 }, (err, stdout) => {
      if (!err || stdout) {
        const result = stdout.trim();
        return resolve({
          ok: true,
          output: result || `No matches for '${query}' in ${searchPath}`,
        });
      }
      // rg not found or no results — try grep
      const grepCmd = `grep -rn "${query.replace(/"/g, '\\"')}" "${path.resolve(searchPath)}" 2>/dev/null`;
      exec(grepCmd, { timeout: 10_000 }, (_err2, stdout2) => {
        const result = stdout2.trim();
        resolve({
          ok: true,
          output: result || `No matches for '${query}' in ${searchPath}`,
        });
      });
    });
  });
}

// ── Tool definitions for OpenRouter function calling ──────────────────────

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a file from the filesystem. Returns file content.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'File path to read' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Write content to a file. Will ask user for confirmation before writing.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to write' },
          content: { type: 'string', description: 'Content to write to the file' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_shell',
      description: 'Execute a shell command. Returns stdout and stderr. Use for running tests, installing packages, etc.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string', description: 'Shell command to execute' } },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: 'List directory contents (depth 2, excludes node_modules and .git).',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Directory path to list' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: 'Search for a pattern in the codebase using ripgrep (or grep as fallback). Returns file:line:match results.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Pattern to search for' },
          path: { type: 'string', description: 'Directory to search in (defaults to current directory)' },
        },
        required: ['query'],
      },
    },
  },
];

// ── Tool dispatcher ────────────────────────────────────────────────────────

export async function dispatchTool(
  name: string,
  args: Record<string, string>,
  confirmFn: ConfirmFn,
  onLine?: ShellLineFn,
): Promise<ToolResult> {
  switch (name) {
    case 'read_file':   return readFile(args.path);
    case 'write_file':  return writeFile(args.path, args.content, confirmFn);
    case 'run_shell':   return runShell(args.command, confirmFn, onLine);
    case 'list_dir':    return listDir(args.path ?? '.');
    case 'search_code': return searchCode(args.query, args.path ?? '.');
    default:            return { ok: false, error: `unknown tool: ${name}` };
  }
}
