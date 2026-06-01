import type { ModelId } from './models.js';
import { MODEL_PRIORITY } from './models.js';

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, { type: string; description?: string }>;
      required: string[];
    };
  };
}

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface OpenRouterResponse {
  choices: Array<{
    message: {
      role: 'assistant';
      content: string | null;
      tool_calls?: ToolCall[];
    };
  }>;
}

// In-memory rate limit state — no file persistence needed
interface RateLimitState {
  remaining: number;
  resetAt: number; // Unix timestamp
}

const rateLimitState: Record<string, RateLimitState> = {};

export function getRateLimitState(): Record<string, RateLimitState> {
  return rateLimitState;
}

// Total remaining requests across all models (for the low-requests warning)
export function getTotalRemaining(): number {
  const now = Date.now() / 1000;
  return Object.entries(rateLimitState).reduce((sum, [, state]) => {
    const isReset = state.resetAt > 0 && now > state.resetAt;
    return sum + (isReset ? 200 : state.remaining);
  }, MODEL_PRIORITY.length * 200); // default to full budget if no state yet
}

let currentModelIndex = 0;

export function getCurrentModel(): ModelId {
  return MODEL_PRIORITY[currentModelIndex];
}

function rotateModel(): ModelId | null {
  currentModelIndex = (currentModelIndex + 1) % MODEL_PRIORITY.length;
  // If we've cycled back to start, all models exhausted
  return currentModelIndex === 0 ? null : MODEL_PRIORITY[currentModelIndex];
}

function isModelExhausted(modelId: string): boolean {
  const state = rateLimitState[modelId];
  if (!state) return false;
  const now = Date.now() / 1000;
  if (state.resetAt > 0 && now > state.resetAt) return false; // reset time passed
  return state.remaining < 3;
}

function updateRateLimitFromHeaders(modelId: string, headers: Headers): void {
  const remaining = headers.get('X-RateLimit-Remaining');
  const reset = headers.get('X-RateLimit-Reset');
  rateLimitState[modelId] = {
    remaining: remaining != null ? parseInt(remaining, 10) : 999,
    resetAt: reset != null ? parseInt(reset, 10) : 0,
  };
}

export type StreamCallback = (token: string) => void;

export async function callOpenRouter(
  apiKey: string,
  messages: Message[],
  tools: ToolDefinition[],
  modelOverride?: ModelId,
  onToken?: StreamCallback,
): Promise<OpenRouterResponse> {
  const model = modelOverride ?? getCurrentModel();

  // Proactively rotate if model is exhausted before the request
  if (!modelOverride && isModelExhausted(model)) {
    const next = rotateModel();
    if (!next) throw new Error('ALL_MODELS_EXHAUSTED');
  }

  const useModel = modelOverride ?? getCurrentModel();

  const body = JSON.stringify({
    model: useModel,
    messages,
    tools: tools.length > 0 ? tools : undefined,
    tool_choice: tools.length > 0 ? 'auto' : undefined,
    stream: !!onToken,
  });

  let res: Response;
  try {
    res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/pulse-agent/pulse',
        'X-Title': 'Pulse',
      },
      body,
    });
  } catch (err) {
    // Network errors (DNS failure, no internet)
    throw new Error(`NETWORK_ERROR:${(err as Error).message}`);
  }

  // Update rate limit state from response headers
  updateRateLimitFromHeaders(useModel, res.headers);

  if (res.status === 429) {
    // Rotate and retry once
    const next = rotateModel();
    if (!next) throw new Error('ALL_MODELS_EXHAUSTED');
    return callOpenRouter(apiKey, messages, tools, next, onToken);
  }

  if (res.status >= 500) {
    throw new Error(`SERVER_ERROR:${res.status}`);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API_ERROR:${res.status}:${text.slice(0, 200)}`);
  }

  if (onToken) {
    return streamResponse(res, onToken);
  }

  return res.json() as Promise<OpenRouterResponse>;
}

async function streamResponse(res: Response, onToken: StreamCallback): Promise<OpenRouterResponse> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('No response body to stream');

  const decoder = new TextDecoder();
  let fullContent = '';
  const toolCalls: ToolCall[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    const chunk = decoder.decode(value, { stream: true });
    const lines = chunk.split('\n');

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') continue;

      try {
        const parsed = JSON.parse(data) as {
          choices: Array<{
            delta: {
              content?: string;
              tool_calls?: Array<{
                index: number;
                id?: string;
                type?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
        };
        const delta = parsed.choices[0]?.delta;
        if (delta?.content) {
          fullContent += delta.content;
          onToken(delta.content);
        }
        if (delta?.tool_calls) {
          for (const tc of delta.tool_calls) {
            if (!toolCalls[tc.index]) {
              toolCalls[tc.index] = { id: tc.id ?? '', type: 'function', function: { name: tc.function?.name ?? '', arguments: '' } };
            }
            if (tc.function?.arguments) {
              toolCalls[tc.index].function.arguments += tc.function.arguments;
            }
          }
        }
      } catch {
        // Malformed SSE chunk — skip
      }
    }
  }

  return {
    choices: [{
      message: {
        role: 'assistant',
        content: fullContent || null,
        tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
      },
    }],
  };
}
