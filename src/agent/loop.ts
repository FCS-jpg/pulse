import { jsonrepair } from 'jsonrepair';
import type { Message } from '../providers/openrouter.js';
import { callOpenRouter } from '../providers/openrouter.js';
import type { ModelId } from '../providers/models.js';
import { DEFAULT_MAX_TOOL_CALLS, FAST_MAX_TOOL_CALLS } from '../providers/models.js';
import { TOOL_DEFINITIONS, dispatchTool } from './tools.js';
import type { ConfirmFn, ShellLineFn } from './tools.js';
import type { StreamCallback } from '../providers/openrouter.js';
import { buildSystemPrompt } from './prompt.js';

export interface AgentCallbacks {
  onToken?: StreamCallback;
  onToolStart?: (name: string, args: Record<string, string>) => void;
  onToolDone?: (name: string, result: { ok: boolean }) => void;
  onShellLine?: ShellLineFn;
  onPreflightEstimate?: (estimate: string) => Promise<boolean>; // returns false to cancel
  confirmFn: ConfirmFn;
  onProviderStateChange?: (model: string, remaining: number) => void;
}

export interface AgentOptions {
  fast?: boolean;
  modelOverride?: ModelId;
}

// Codebase-aware request estimation — uses directory size, not text length
async function estimateRequests(
  userMessage: string,
  cwd = process.cwd(),
): Promise<{ low: number; high: number }> {
  // Count relevant files in CWD (local, zero API cost)
  let fileCount = 0;
  try {
    const { readdirSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    function countFiles(dir: string, depth: number): void {
      if (depth > 2) return;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        if (entry.isFile()) fileCount++;
        else if (entry.isDirectory()) countFiles(join(dir, entry.name), depth + 1);
      }
    }
    countFiles(cwd, 0);
  } catch {
    fileCount = 10; // fallback
  }

  const msg = userMessage.toLowerCase();
  const isComplex = msg.includes('refactor') || msg.includes('all') || msg.includes('every')
    || msg.includes('test') || msg.includes('fix') || msg.includes('update') || msg.length > 100;

  if (fileCount < 20) {
    return isComplex ? { low: 5, high: 12 } : { low: 2, high: 5 };
  } else if (fileCount < 100) {
    return isComplex ? { low: 8, high: 20 } : { low: 4, high: 10 };
  } else {
    return isComplex ? { low: 12, high: 30 } : { low: 6, high: 15 };
  }
}

const PREFLIGHT_THRESHOLD = 5; // show estimate if min > this

export async function runAgentLoop(
  userMessage: string,
  history: Message[],
  apiKey: string,
  projectMemory: string | null,
  callbacks: AgentCallbacks,
  options: AgentOptions = {},
): Promise<Message[]> {
  const { fast = false, modelOverride } = options;
  const maxToolCalls = fast ? FAST_MAX_TOOL_CALLS : DEFAULT_MAX_TOOL_CALLS;

  // Pre-flight estimate (skip in fast mode — it's for quick tasks)
  if (!fast && callbacks.onPreflightEstimate) {
    const { low, high } = await estimateRequests(userMessage);
    if (low > PREFLIGHT_THRESHOLD) {
      const proceed = await callbacks.onPreflightEstimate(`~${low}–${high} requests`);
      if (!proceed) return history; // user cancelled
    }
  }

  const systemPrompt = buildSystemPrompt(projectMemory);
  // Keep last 6 messages to stay within Groq's free-tier token limits
  const trimmedHistory = history.slice(-6);
  const messages: Message[] = [
    { role: 'system', content: systemPrompt },
    ...trimmedHistory,
    { role: 'user', content: userMessage },
  ];

  let toolCallCount = 0;

  while (true) {
    const response = await callOpenRouter(
      apiKey,
      messages,
      TOOL_DEFINITIONS,
      modelOverride,
      callbacks.onToken,
    );

    const msg = response.choices[0]?.message;
    if (!msg) break;

    // Push assistant message to history
    messages.push({
      role: 'assistant',
      content: msg.content ?? '',
      tool_calls: msg.tool_calls,
    });

    // No tool calls = model is done
    if (!msg.tool_calls || msg.tool_calls.length === 0) break;

    // Check max tool call limit
    if (toolCallCount >= maxToolCalls) {
      // Inject a summary instruction
      messages.push({
        role: 'user',
        content: 'Tool call limit reached. Please summarize what you have done and what still needs to be done.',
      });
      const summaryResp = await callOpenRouter(apiKey, messages, [], modelOverride);
      const summaryMsg = summaryResp.choices[0]?.message;
      if (summaryMsg) {
        messages.push({ role: 'assistant', content: summaryMsg.content ?? '' });
        if (callbacks.onToken) callbacks.onToken(summaryMsg.content ?? '');
      }
      break;
    }

    // Execute tool calls
    for (const tc of msg.tool_calls) {
      toolCallCount++;
      let args: Record<string, string>;

      try {
        const repaired = jsonrepair(tc.function.arguments);
        args = JSON.parse(repaired) as Record<string, string>;
      } catch {
        // Double-failure — surface to model
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: 'ERROR: could not parse tool arguments',
        });
        continue;
      }

      callbacks.onToolStart?.(tc.function.name, args);
      const result = await dispatchTool(
        tc.function.name,
        args,
        callbacks.confirmFn,
        callbacks.onShellLine,
      );
      callbacks.onToolDone?.(tc.function.name, result);

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: result.ok ? (result.output ?? 'done') : `ERROR: ${result.error}`,
      });
    }
  }

  // Return updated history (excluding the system prompt)
  return messages.slice(1);
}
