#!/usr/bin/env node
import readline from 'node:readline';
import process from 'node:process';
import { loadConfig, saveConfig, incrementSessionCount, loadProjectMemory, parseFastFlag } from './config.js';
import { runAgentLoop } from './agent/loop.js';
import type { Message } from './providers/openrouter.js';
import type { ConfirmFn } from './agent/tools.js';

// ── Terminal width guard ────────────────────────────────────────────────────
const MIN_COLS = 60;
if (process.stdout.columns && process.stdout.columns < MIN_COLS) {
  console.error(`Pulse: terminal too narrow (${process.stdout.columns} cols, min ${MIN_COLS}). Resize and try again.`);
  process.exit(1);
}

const args = process.argv.slice(2);
const fast = parseFastFlag(args);
const nonFlagArgs = args.filter(a => !a.startsWith('--') && !a.startsWith('-'));

// ── Config / onboarding ────────────────────────────────────────────────────

async function promptForApiKey(rl: readline.Interface): Promise<string> {
  return new Promise((resolve) => {
    console.log('');
    console.log('  P U L S E');
    console.log('  The free AI coding agent. No API costs, ever.');
    console.log('');
    console.log('  To get started, you need a free OpenRouter key.');
    console.log('  Get one at: openrouter.ai/keys (takes 30 seconds)');
    console.log('');
    rl.question('  Enter your key: ', (answer) => {
      resolve(answer.trim());
    });
  });
}

async function validateKey(apiKey: string): Promise<boolean> {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Headless confirm (CLI fallback before TUI) ─────────────────────────────

function makeHeadlessConfirm(rl: readline.Interface): ConfirmFn {
  return (prompt, preview) => new Promise((resolve) => {
    console.log('');
    console.log(`  ${prompt}`);
    console.log('  ─────────────────────────────────');
    preview.split('\n').slice(0, 20).forEach(line => console.log(`  ${line}`));
    if (preview.split('\n').length > 20) {
      console.log(`  [and ${preview.split('\n').length - 20} more lines...]`);
    }
    console.log('  ─────────────────────────────────');
    rl.question('  Proceed? [y/n] ', (answer) => {
      resolve(answer.trim().toLowerCase() === 'y');
    });
  });
}

// ── Session tracking ──────────────────────────────────────────────────────

const sessionStats = { requests: 0, filesEdited: new Set<string>(), exchanges: 0 };

// ── Main ──────────────────────────────────────────────────────────────────

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  rl.on('close', () => {
    printSessionSummary();
    process.exit(0);
  });

  // Config / onboarding
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    const error = err as Error;
    if (error.message === 'NO_CONFIG' || error.message === 'NO_API_KEY') {
      // First run
      let apiKey = '';
      while (!apiKey) {
        apiKey = await promptForApiKey(rl);
        if (!apiKey) { console.log('  Key cannot be empty.'); continue; }
        process.stdout.write('  Validating key... ');
        const valid = await validateKey(apiKey);
        if (valid) {
          console.log('✓');
          config = { api_key: apiKey, sessionsCount: 0 };
          saveConfig(config);
          break;
        } else {
          console.log('✗ Invalid key. Try again.');
          apiKey = '';
        }
      }
    } else {
      console.error('Error loading config:', error.message);
      process.exit(1);
    }
  }

  if (!config) { rl.close(); return; }

  // Increment session count
  config = incrementSessionCount(config);

  const projectMemory = loadProjectMemory();
  if (projectMemory) {
    console.log('\x1b[2m  Project context loaded from .pulse.md\x1b[0m');
  }

  const confirmFn = makeHeadlessConfirm(rl);

  // Show header
  const modelLabel = fast ? '⚡ Fast mode' : 'qwen/qwen3-coder';
  console.log(`\x1b[36m\n  P U L S E\x1b[0m  ${modelLabel}`);
  if (fast) console.log('  \x1b[33m--fast: using llama-3.3-70b, max 3 tool calls\x1b[0m');
  console.log('  Type your request. Ctrl+C to exit.\n');

  // If a task was passed as a CLI arg, run it once and exit
  if (nonFlagArgs.length > 0) {
    const task = nonFlagArgs.join(' ');
    await runTask(task, [], config.api_key, projectMemory, confirmFn, fast);
    rl.close();
    return;
  }

  // Interactive REPL
  const history: Message[] = [];

  const askNext = () => {
    rl.question('\x1b[36m> \x1b[0m', async (input) => {
      const task = input.trim();
      if (!task || task === 'exit' || task === 'quit') {
        rl.close();
        return;
      }
      const updatedHistory = await runTask(task, history, config!.api_key, projectMemory, confirmFn, fast);
      history.push(...updatedHistory.slice(history.length));
      sessionStats.exchanges++;
      askNext();
    });
  };

  askNext();
}

async function runTask(
  task: string,
  history: Message[],
  apiKey: string,
  projectMemory: string | null,
  confirmFn: ConfirmFn,
  fast: boolean,
): Promise<Message[]> {
  let thinking = true;
  const thinkingTimer = setTimeout(() => {
    if (thinking) process.stdout.write('\x1b[2m  Thinking...\x1b[0m\n');
  }, 300);

  let firstToken = true;

  return runAgentLoop(task, history, apiKey, projectMemory, {
    onToken(token) {
      if (firstToken) {
        clearTimeout(thinkingTimer);
        thinking = false;
        if (firstToken) process.stdout.write('\n  \x1b[0m');
        firstToken = false;
      }
      process.stdout.write(token);
    },
    onToolStart(name, args) {
      clearTimeout(thinkingTimer);
      thinking = false;
      const label = name === 'read_file' || name === 'write_file' ? args.path
        : name === 'run_shell' ? args.command
        : name === 'search_code' ? args.query
        : args.path ?? '';
      process.stdout.write(`\n  \x1b[2m▶ ${name} ${label} ...\x1b[0m`);
      if (name === 'write_file') sessionStats.filesEdited.add(args.path);
      sessionStats.requests++;
    },
    onToolDone(name, result) {
      process.stdout.write(`\r  \x1b[2m▶ ${name} \x1b[32m✓\x1b[0m\x1b[2m  view\x1b[0m\n`);
      if (!result.ok) process.stdout.write(`  \x1b[31m  error: see above\x1b[0m\n`);
    },
    onShellLine(line) {
      process.stdout.write(`  \x1b[2m  ${line}\x1b[0m\n`);
    },
    async onPreflightEstimate(estimate) {
      return new Promise((resolve) => {
        const rl2 = readline.createInterface({ input: process.stdin, output: process.stdout });
        rl2.question(`\n  \x1b[33m⚡ This task: ${estimate}. Proceed? [y/n] \x1b[0m`, (answer) => {
          rl2.close();
          resolve(answer.trim().toLowerCase() !== 'n');
        });
      });
    },
    confirmFn,
  }, { fast });
}

function printSessionSummary() {
  console.log('\n\x1b[2m  Pulse session ended.\x1b[0m');
  console.log(`\x1b[2m  Requests used:  ~${sessionStats.requests}\x1b[0m`);
  if (sessionStats.filesEdited.size > 0) {
    console.log(`\x1b[2m  Files edited:   ${sessionStats.filesEdited.size}  (${[...sessionStats.filesEdited].join(', ')})\x1b[0m`);
  }
  console.log(`\x1b[2m  Exchanges:      ${sessionStats.exchanges}\x1b[0m`);
  console.log('');
}

main().catch((err) => {
  console.error('\nPulse error:', (err as Error).message);
  process.exit(1);
});
