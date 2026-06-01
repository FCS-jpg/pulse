// Free-tier model registry — verify IDs at openrouter.ai/models?category=free before shipping
// Groq free-tier models — all free, no credits needed
export const MODEL_IDS = {
  qwen3:   'qwen/qwen3-32b',           // best coding quality on Groq
  llama33: 'llama-3.3-70b-versatile',  // fast, great fallback
  llama31: 'llama-3.1-8b-instant',     // fastest, simple tasks
} as const;

export type ModelId = (typeof MODEL_IDS)[keyof typeof MODEL_IDS];

// Priority order: best coding model first
export const MODEL_PRIORITY: ModelId[] = [
  MODEL_IDS.qwen3,
  MODEL_IDS.llama33,
  MODEL_IDS.llama31,
];

export const FAST_MODEL: ModelId = MODEL_IDS.llama33;
export const FAST_MAX_TOOL_CALLS = 3;
export const DEFAULT_MAX_TOOL_CALLS = 20;
