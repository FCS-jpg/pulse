// Free-tier model registry — verify IDs at openrouter.ai/models?category=free before shipping
export const MODEL_IDS = {
  qwen3coder:    'qwen/qwen3-coder',
  deepseekFlash: 'deepseek/deepseek-v4-flash',
  llama33:       'meta-llama/llama-3.3-70b-instruct',
} as const;

export type ModelId = (typeof MODEL_IDS)[keyof typeof MODEL_IDS];

// Priority order: best quality first, fastest last (used in --fast mode)
export const MODEL_PRIORITY: ModelId[] = [
  MODEL_IDS.qwen3coder,
  MODEL_IDS.deepseekFlash,
  MODEL_IDS.llama33,
];

export const FAST_MODEL: ModelId = MODEL_IDS.llama33;
export const FAST_MAX_TOOL_CALLS = 3;
export const DEFAULT_MAX_TOOL_CALLS = 20;
