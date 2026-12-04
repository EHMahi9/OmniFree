/**
 * Single source of truth for every model OmniFree can call.
 *
 * Cloud model IDs are validated at runtime against each provider's /models endpoint,
 * and local Ollama models are discovered from the local Ollama /api/tags endpoint.
 */

export type ModelProvider = 'groq' | 'openrouter' | 'ollama';
export type ModelTier = 'free' | 'pro';
export type ModelRole = 'architect' | 'implementation' | 'auditor' | 'reviewer' | 'synthesizer' | 'general';
export type RoutingPolicy = 'local_only' | 'free_cloud' | 'paid_cloud';

export type ModelKey =
  | 'gpt-oss-120b'
  | 'gpt-oss-20b'
  | 'nemotron-ultra'
  | 'gemma-31b'
  | 'llama70b'
  | 'qwencoder'
  | 'deepseek_r1'
  | 'qwen3-coder'
  | 'deepseek-r1-0528'
  | 'deepseek-v4-flash';

export type LegacyEngineAlias = 'chatgpt' | 'gemini' | 'deepseek' | 'claude';

export interface ModelDefinition {
  key: ModelKey;
  provider: Exclude<ModelProvider, 'ollama'>;
  modelId: string;
  name: string;
  shortName: string;
  role: ModelRole;
  tier: ModelTier;
  contextTokens: number;
  maxTokens: number;
  temperature: number;
  strengths: string;
  fallbackKeys: ModelKey[];
}

export const MODEL_CATALOG: Record<ModelKey, ModelDefinition> = {
  'gpt-oss-120b': {
    key: 'gpt-oss-120b',
    provider: 'groq',
    modelId: 'openai/gpt-oss-120b',
    name: 'GPT-OSS 120B (Groq Free)',
    shortName: 'GPT-OSS 120B',
    role: 'architect',
    tier: 'free',
    contextTokens: 131072,
    maxTokens: 4096,
    temperature: 0.5,
    strengths: 'Architecture, system design, long-context reasoning',
    fallbackKeys: ['gpt-oss-20b', 'nemotron-ultra'],
  },
  'gpt-oss-20b': {
    key: 'gpt-oss-20b',
    provider: 'groq',
    modelId: 'openai/gpt-oss-20b',
    name: 'GPT-OSS 20B (Groq Free)',
    shortName: 'GPT-OSS 20B',
    role: 'implementation',
    tier: 'free',
    contextTokens: 131072,
    maxTokens: 4096,
    temperature: 0.35,
    strengths: 'Fast implementation drafts, code, iteration',
    fallbackKeys: ['gpt-oss-120b', 'gemma-31b'],
  },
  'nemotron-ultra': {
    key: 'nemotron-ultra',
    provider: 'openrouter',
    modelId: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron 3 Ultra 550B (OpenRouter Free)',
    shortName: 'Nemotron 550B',
    role: 'auditor',
    tier: 'free',
    contextTokens: 1000000,
    maxTokens: 4096,
    temperature: 0.4,
    strengths: 'Independent reasoning, audit, edge-case detection',
    fallbackKeys: ['gemma-31b'],
  },
  'gemma-31b': {
    key: 'gemma-31b',
    provider: 'openrouter',
    modelId: 'google/gemma-4-31b-it:free',
    name: 'Gemma 4 31B (OpenRouter Free)',
    shortName: 'Gemma 31B',
    role: 'reviewer',
    tier: 'free',
    contextTokens: 262144,
    maxTokens: 4096,
    temperature: 0.45,
    strengths: 'Independent review, concise critique, drafting',
    fallbackKeys: ['nemotron-ultra', 'gpt-oss-20b'],
  },
  llama70b: {
    key: 'llama70b',
    provider: 'groq',
    modelId: 'llama-3.3-70b-versatile',
    name: 'Llama 3.3 70B (Groq Free)',
    shortName: 'Llama 3.3 70B',
    role: 'architect',
    tier: 'free',
    contextTokens: 131072,
    maxTokens: 4096,
    temperature: 0.5,
    strengths: 'Architectural synthesis, planning, general reasoning',
    fallbackKeys: ['gpt-oss-120b', 'gpt-oss-20b'],
  },
  qwencoder: {
    key: 'qwencoder',
    provider: 'groq',
    modelId: 'qwen-2.5-coder-32b',
    name: 'Qwen 2.5 Coder 32B (Groq Free)',
    shortName: 'Qwen 2.5 Coder 32B',
    role: 'implementation',
    tier: 'free',
    contextTokens: 131072,
    maxTokens: 4096,
    temperature: 0.3,
    strengths: 'Fast code synthesis and targeted refactoring',
    fallbackKeys: ['gpt-oss-20b', 'gpt-oss-120b'],
  },
  deepseek_r1: {
    key: 'deepseek_r1',
    provider: 'openrouter',
    modelId: 'deepseek/deepseek-r1:free',
    name: 'DeepSeek R1 (OpenRouter Free)',
    shortName: 'DeepSeek R1 Free',
    role: 'auditor',
    tier: 'free',
    contextTokens: 163840,
    maxTokens: 4096,
    temperature: 0.5,
    strengths: 'Chain-of-thought reasoning and security verification',
    fallbackKeys: ['nemotron-ultra', 'gemma-31b'],
  },
  'qwen3-coder': {
    key: 'qwen3-coder',
    provider: 'openrouter',
    modelId: 'qwen/qwen3-coder',
    name: 'Qwen3 Coder (Paid Catalog)',
    shortName: 'Qwen3 Coder',
    role: 'implementation',
    tier: 'pro',
    contextTokens: 262144,
    maxTokens: 8192,
    temperature: 0.3,
    strengths: 'Production code synthesis, refactors, tests',
    fallbackKeys: ['gpt-oss-20b'],
  },
  'deepseek-r1-0528': {
    key: 'deepseek-r1-0528',
    provider: 'openrouter',
    modelId: 'deepseek/deepseek-r1-0528',
    name: 'DeepSeek R1 0528 (Paid Catalog)',
    shortName: 'DeepSeek R1',
    role: 'auditor',
    tier: 'pro',
    contextTokens: 163840,
    maxTokens: 8192,
    temperature: 0.55,
    strengths: 'Deep reasoning, mathematics, security auditing',
    fallbackKeys: ['nemotron-ultra'],
  },
  'deepseek-v4-flash': {
    key: 'deepseek-v4-flash',
    provider: 'openrouter',
    modelId: 'deepseek/deepseek-v4-flash',
    name: 'DeepSeek V4 Flash (Paid Catalog)',
    shortName: 'DeepSeek V4 Flash',
    role: 'general',
    tier: 'pro',
    contextTokens: 1048576,
    maxTokens: 4096,
    temperature: 0.4,
    strengths: 'Fast low-cost reasoning and long context',
    fallbackKeys: ['nemotron-ultra'],
  },
};

export const MODEL_KEYS = Object.keys(MODEL_CATALOG) as ModelKey[];

export const DEFAULT_COUNCIL_MEMBERS: ModelKey[] = ['gpt-oss-120b', 'gpt-oss-20b', 'nemotron-ultra'];
export const DEEP_COUNCIL_REVIEWER: ModelKey = 'gemma-31b';

/**
 * Old engine IDs and provider IDs map onto real, currently available models.
 */
export const MODEL_ALIASES: Record<string, ModelKey> = {
  chatgpt: 'gpt-oss-120b',
  gemini: 'gpt-oss-20b',
  deepseek: 'nemotron-ultra',
  claude: 'gemma-31b',
  'openai/gpt-oss-120b': 'gpt-oss-120b',
  'openai/gpt-oss-20b': 'gpt-oss-20b',
  'nvidia/nemotron-3-ultra-550b-a55b:free': 'nemotron-ultra',
  'google/gemma-4-31b-it:free': 'gemma-31b',
  'qwen/qwen3-coder': 'qwen3-coder',
  'deepseek/deepseek-r1-0528': 'deepseek-r1-0528',
  'deepseek/deepseek-v4-flash': 'deepseek-v4-flash',
  'llama-3.3-70b-versatile': 'llama70b',
  'qwen-2.5-coder-32b': 'qwencoder',
  'deepseek/deepseek-r1:free': 'deepseek_r1',
};

export function isModelKey(value: unknown): value is ModelKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODEL_CATALOG, value);
}

export function resolveModelKey(value?: string | null): ModelKey | null {
  if (typeof value !== 'string') return null;
  if (isModelKey(value)) return value;
  return Object.hasOwn(MODEL_ALIASES, value) ? MODEL_ALIASES[value] : null;
}

export function isOllamaEngine(value?: string | null): boolean {
  return typeof value === 'string' && (value === 'ollama' || value.startsWith('ollama:'));
}

export function isLoopbackHostname(hostname: string): boolean {
  const bare = hostname.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');
  if (!bare) return false;
  if (bare === 'localhost' || bare.endsWith('.localhost') || bare === '::1' || bare === '::ffff:127.0.0.1') {
    return true;
  }
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(bare);
  if (!m) return false;
  return Number(m[1]) <= 255 && Number(m[2]) <= 255 && Number(m[3]) <= 255;
}

export function isLoopbackOllamaUrl(raw?: string | null): boolean {
  const candidate = (typeof raw === 'string' ? raw.trim() : '') || 'http://127.0.0.1:11434';
  const withScheme = /^[a-zA-Z]+:\/\//.test(candidate) ? candidate : `http://${candidate}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function extractOllamaModelTag(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (value.startsWith('ollama:')) {
    const tag = value.slice('ollama:'.length).trim();
    return tag || undefined;
  }
  return undefined;
}

export function getModel(key: ModelKey): ModelDefinition {
  return MODEL_CATALOG[key];
}

export function getFallbackChain(key: ModelKey): ModelKey[] {
  const seen = new Set<ModelKey>([key]);
  const chain: ModelKey[] = [];
  for (const fallback of MODEL_CATALOG[key].fallbackKeys) {
    if (!seen.has(fallback)) {
      seen.add(fallback);
      chain.push(fallback);
    }
  }
  return chain;
}

export function isFree(key: ModelKey): boolean {
  return MODEL_CATALOG[key].tier === 'free';
}

export function isPolicyAllowed(
  policy: RoutingPolicy | undefined,
  provider: ModelProvider,
  tier: ModelTier = 'free'
): boolean {
  const effective: RoutingPolicy = policy || 'free_cloud';
  if (effective === 'local_only') {
    return provider === 'ollama';
  }
  if (effective === 'free_cloud') {
    return provider === 'ollama' || tier === 'free';
  }
  return true;
}

export function modelsForProvider(provider: Exclude<ModelProvider, 'ollama'>): ModelDefinition[] {
  return MODEL_KEYS.map((key) => MODEL_CATALOG[key]).filter((model) => model.provider === provider);
}
