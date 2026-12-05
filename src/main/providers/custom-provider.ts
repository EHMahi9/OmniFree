import { isLoopbackHostname } from '../../shared/models';
import {
  ApiError,
  fetchJson,
  streamSse,
  type ApiErrorCode,
  type ChatMessage,
  type StreamOptions,
} from './http-client';

export interface CustomCompletionOptions {
  baseUrl?: string;
  apiKey?: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  requireLoopback?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  onDelta?: (delta: string, accumulated: string) => void;
}

export interface CustomCompletionResult {
  ok: boolean;
  content?: string;
  model?: string;
  latencyMs: number;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  error?: string;
  code?: ApiErrorCode;
}

export function normalizeCustomBaseUrl(raw?: string, requireLoopback = false): { url: string; isRemote: boolean } {
  const candidate = typeof raw === 'string' ? raw.trim() : '';
  if (!candidate) {
    throw new ApiError('BAD_REQUEST', 'Custom provider base URL is not configured.', { provider: 'custom' });
  }
  const withScheme = /^[a-zA-Z]+:\/\//.test(candidate) ? candidate : `https://${candidate}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new ApiError('BAD_REQUEST', `Invalid custom endpoint URL "${candidate}".`, { provider: 'custom' });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError('BAD_REQUEST', 'Custom endpoint URL must use http or https.', { provider: 'custom' });
  }
  const loopback = isLoopbackHostname(parsed.hostname);
  if (requireLoopback && !loopback) {
    throw new ApiError(
      'BAD_REQUEST',
      `Local only mode blocks remote endpoint "${parsed.hostname}". Switch Route to Free cloud or Paid cloud to use remote APIs.`,
      { provider: 'custom' }
    );
  }
  return { url: parsed.toString().replace(/\/+$/, ''), isRemote: !loopback };
}

/**
 * OpenAI-compatible provider adapter supporting NVIDIA NIM (DeepSeek-R1),
 * GitHub Models (DeepSeek-R1), DeepSeek Official API, or custom endpoints.
 */
export class CustomOpenAiProvider {
  private defaultBaseUrl: string;
  private defaultApiKey: string;
  private defaultModelId: string;

  constructor(options: { baseUrl?: string; apiKey?: string; modelId?: string } = {}) {
    this.defaultBaseUrl = options.baseUrl || '';
    this.defaultApiKey = options.apiKey || '';
    this.defaultModelId = options.modelId || '';
  }

  public configure(options: { baseUrl?: string; apiKey?: string; modelId?: string }): void {
    if (options.baseUrl !== undefined) this.defaultBaseUrl = options.baseUrl.trim();
    if (options.apiKey !== undefined) this.defaultApiKey = options.apiKey;
    if (options.modelId !== undefined) this.defaultModelId = options.modelId.trim();
  }

  public getConfig(): { baseUrl: string; modelId: string; hasKey: boolean } {
    return {
      baseUrl: this.defaultBaseUrl,
      modelId: this.defaultModelId,
      hasKey: this.defaultApiKey.trim().length > 0,
    };
  }

  public async testConnection(options: {
    baseUrl?: string;
    apiKey?: string;
    modelId?: string;
    requireLoopback?: boolean;
  } = {}): Promise<{ ok: boolean; models: string[]; error?: string; code?: ApiErrorCode }> {
    let target: string;
    let isRemote = true;
    try {
      const normalized = normalizeCustomBaseUrl(options.baseUrl || this.defaultBaseUrl, Boolean(options.requireLoopback));
      target = normalized.url;
      isRemote = normalized.isRemote;
    } catch (err: any) {
      return { ok: false, models: [], error: err?.message || 'Invalid custom base URL.', code: 'BAD_REQUEST' };
    }

    const key = (options.apiKey !== undefined ? options.apiKey : this.defaultApiKey).trim();
    const headers: Record<string, string> = {};
    if (key) headers.Authorization = `Bearer ${key}`;

    try {
      const { data } = await fetchJson<any>({
        url: `${target}/models`,
        method: 'GET',
        headers,
        timeoutMs: 12_000,
        retries: 0,
        provider: 'custom',
        rejectRedirects: Boolean(options.requireLoopback) || !isRemote,
      });

      const list = Array.isArray(data?.data)
        ? data.data.map((m: any) => String(m?.id || m?.name || '').trim()).filter(Boolean)
        : Array.isArray(data)
          ? data.map((m: any) => String(m?.id || m?.name || '').trim()).filter(Boolean)
          : [];
      const fallbackModel = (options.modelId || this.defaultModelId).trim();
      return { ok: true, models: list.length > 0 ? list : fallbackModel ? [fallbackModel] : [] };
    } catch (err: any) {
      // Endpoints like GitHub Models (/chat/completions) may return 404 on GET /models; verify via minimal chat call if modelId given.
      const modelId = (options.modelId || this.defaultModelId).trim();
      if (err instanceof ApiError && err.code === 'MODEL_UNAVAILABLE' && modelId) {
        const probe = await this.complete({
          baseUrl: target,
          apiKey: key,
          model: modelId,
          messages: [{ role: 'user', content: 'Reply with OK' }],
          maxTokens: 4,
          temperature: 0,
          requireLoopback: options.requireLoopback,
          timeoutMs: 15_000,
        });
        if (probe.ok) {
          return { ok: true, models: [modelId] };
        }
        return { ok: false, models: [], error: probe.error, code: probe.code };
      }
      return {
        ok: false,
        models: [],
        error: err?.message || `Connection test failed for ${target}.`,
        code: err?.code || 'UNKNOWN',
      };
    }
  }

  public async complete(options: CustomCompletionOptions): Promise<CustomCompletionResult> {
    let target: string;
    let isRemote = true;
    try {
      const normalized = normalizeCustomBaseUrl(options.baseUrl || this.defaultBaseUrl, Boolean(options.requireLoopback));
      target = normalized.url;
      isRemote = normalized.isRemote;
    } catch (err: any) {
      return { ok: false, latencyMs: 0, error: err?.message || 'Custom URL invalid.', code: 'BAD_REQUEST' };
    }

    const modelName = (options.model || this.defaultModelId).trim();
    if (!modelName) {
      return {
        ok: false,
        latencyMs: 0,
        error: 'Custom model ID is empty. Enter a model ID (e.g. `deepseek-ai/deepseek-r1` or `DeepSeek-R1`) in Models & Settings.',
        code: 'MODEL_UNAVAILABLE',
      };
    }

    const key = (options.apiKey !== undefined ? options.apiKey : this.defaultApiKey).trim();
    if (!key && isRemote) {
      return {
        ok: false,
        latencyMs: 0,
        error: 'API key is not configured for this remote custom provider. Add it in Models & Settings -> Custom Provider.',
        code: 'AUTH',
      };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = `Bearer ${key}`;

    const base: Omit<StreamOptions, 'onDelta'> = {
      url: `${target}/chat/completions`,
      method: 'POST',
      headers,
      body: {
        model: modelName,
        messages: options.messages,
        temperature: options.temperature ?? 0.5,
        max_tokens: options.maxTokens ?? 4096,
        stream: typeof options.onDelta === 'function',
      },
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 90_000,
      retries: 1,
      provider: 'custom',
      rejectRedirects: Boolean(options.requireLoopback) || !isRemote,
    };

    try {
      if (typeof options.onDelta === 'function') {
        const streamed = await streamSse({ ...base, onDelta: options.onDelta });
        return {
          ok: true,
          content: streamed.content,
          model: streamed.model || modelName,
          latencyMs: streamed.latencyMs,
          usage: streamed.usage,
        };
      }

      const { data, latencyMs } = await fetchJson<any>(base);
      const choice = data?.choices?.[0];
      const msg = choice?.message?.content ?? choice?.delta?.content ?? '';
      return {
        ok: true,
        content: typeof msg === 'string' ? msg : JSON.stringify(msg),
        model: data?.model || modelName,
        latencyMs,
        usage: data?.usage
          ? {
              promptTokens: data.usage.prompt_tokens || 0,
              completionTokens: data.usage.completion_tokens || 0,
              totalTokens: data.usage.total_tokens || 0,
            }
          : undefined,
      };
    } catch (err: any) {
      return {
        ok: false,
        latencyMs: 0,
        error: err?.message || `Custom provider request failed (${target}).`,
        code: err?.code || 'UNKNOWN',
      };
    }
  }
}
