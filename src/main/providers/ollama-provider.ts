import { isLoopbackHostname } from '../../shared/models';
import type { OllamaModelInfo, OllamaStatus } from '../../shared/types';
import {
  ApiError,
  fetchJson,
  streamSse,
  type ApiErrorCode,
  type ChatMessage,
  type StreamOptions,
} from './http-client';

export interface OllamaCompletionOptions {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  baseUrl?: string;
  requireLoopback?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  onDelta?: (delta: string, accumulated: string) => void;
}

export interface OllamaCompletionResult {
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

const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

/**
 * Validates and normalizes a local/custom Ollama base URL.
 * Defaults cleanly to http://127.0.0.1:11434 when unset.
 */
export function normalizeOllamaBaseUrl(raw?: string, requireLoopback = false): { url: string; isRemote: boolean } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  const candidate = trimmed || process.env.OLLAMA_HOST || DEFAULT_OLLAMA_BASE_URL;
  const withScheme = /^[a-zA-Z]+:\/\//.test(candidate) ? candidate : `http://${candidate}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new ApiError('BAD_REQUEST', `Invalid Ollama base URL "${candidate}".`, { provider: 'ollama' });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError('BAD_REQUEST', 'Ollama base URL must use http or https.', { provider: 'ollama' });
  }
  const loopback = isLoopbackHostname(parsed.hostname);
  if (requireLoopback && !loopback) {
    throw new ApiError(
      'BAD_REQUEST',
      `Local only mode blocks remote Ollama host "${parsed.hostname}". Configure a loopback host (127.0.0.1, localhost, or ::1) or switch route to Free cloud / Paid cloud.`,
      { provider: 'ollama' }
    );
  }
  return { url: parsed.toString().replace(/\/+$/, ''), isRemote: !loopback };
}

/**
 * Local Ollama provider speaking Ollama's /api/tags and OpenAI-compatible /v1/chat/completions API.
 */
export class OllamaProvider {
  private baseUrl: string;
  private remoteHost: boolean;

  constructor(baseUrl?: string) {
    const normalized = normalizeOllamaBaseUrl(baseUrl, false);
    this.baseUrl = normalized.url;
    this.remoteHost = normalized.isRemote;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  public isRemote(): boolean {
    return this.remoteHost;
  }

  public setBaseUrl(baseUrl?: string): void {
    const normalized = normalizeOllamaBaseUrl(baseUrl, false);
    this.baseUrl = normalized.url;
    this.remoteHost = normalized.isRemote;
  }

  /** Probes Ollama for installed models without throwing caller errors. */
  public async checkStatus(baseUrl?: string, requireLoopback = false): Promise<OllamaStatus> {
    let target = this.baseUrl;
    let isRemote = this.remoteHost;
    try {
      const normalized = normalizeOllamaBaseUrl(baseUrl || this.baseUrl, requireLoopback);
      target = normalized.url;
      isRemote = normalized.isRemote;
      const { data } = await fetchJson<any>({
        url: `${target}/api/tags`,
        method: 'GET',
        timeoutMs: 3500,
        retries: 0,
        provider: 'ollama',
        rejectRedirects: requireLoopback || !isRemote,
      });

      const models: OllamaModelInfo[] = Array.isArray(data?.models)
        ? data.models
            .map((item: any): OllamaModelInfo => ({
              id: String(item?.name || item?.model || '').trim(),
              name: String(item?.name || item?.model || '').trim(),
              sizeBytes: typeof item?.size === 'number' ? item.size : undefined,
              parameterSize: item?.details?.parameter_size,
              quantization: item?.details?.quantization_level,
              family: item?.details?.family,
            }))
            .filter((m: OllamaModelInfo) => Boolean(m.id))
        : [];

      return { ok: true, baseUrl: target, isRemote, models };
    } catch (err: any) {
      return {
        ok: false,
        baseUrl: target,
        isRemote,
        models: [],
        error: err?.message || `Ollama not reachable at ${target}.`,
      };
    }
  }

  /** Lists installed Ollama models or throws an ApiError if unreachable or blocked by Local only. */
  public async listModels(baseUrl?: string, requireLoopback = false): Promise<OllamaModelInfo[]> {
    const { url: target, isRemote } = normalizeOllamaBaseUrl(baseUrl || this.baseUrl, requireLoopback);
    const { data } = await fetchJson<any>({
      url: `${target}/api/tags`,
      method: 'GET',
      timeoutMs: 4000,
      retries: 0,
      provider: 'ollama',
      rejectRedirects: requireLoopback || !isRemote,
    });

    return Array.isArray(data?.models)
      ? data.models
          .map((item: any): OllamaModelInfo => ({
            id: String(item?.name || item?.model || '').trim(),
            name: String(item?.name || item?.model || '').trim(),
            sizeBytes: typeof item?.size === 'number' ? item.size : undefined,
            parameterSize: item?.details?.parameter_size,
            quantization: item?.details?.quantization_level,
            family: item?.details?.family,
          }))
          .filter((m: OllamaModelInfo) => Boolean(m.id))
      : [];
  }

  /** Executes a chat completion against Ollama's OpenAI-compatible endpoint. */
  public async complete(options: OllamaCompletionOptions): Promise<OllamaCompletionResult> {
    let target: string;
    let isRemote = false;
    try {
      const normalized = normalizeOllamaBaseUrl(options.baseUrl || this.baseUrl, Boolean(options.requireLoopback));
      target = normalized.url;
      isRemote = normalized.isRemote;
    } catch (err: any) {
      return {
        ok: false,
        latencyMs: 0,
        error: err?.message || 'Invalid Ollama URL.',
        code: 'BAD_REQUEST',
      };
    }

    const modelName = String(options.model || '').trim();
    if (!modelName) {
      return {
        ok: false,
        latencyMs: 0,
        error: 'No Ollama model selected. Pull a local model (e.g. `ollama pull qwen2.5-coder:7b`) or choose one in Settings.',
        code: 'MODEL_UNAVAILABLE',
      };
    }

    const base: Omit<StreamOptions, 'onDelta'> = {
      url: `${target}/v1/chat/completions`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: {
        model: modelName,
        messages: options.messages,
        temperature: options.temperature ?? 0.4,
        max_tokens: options.maxTokens ?? 4096,
        stream: typeof options.onDelta === 'function',
      },
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 120_000,
      retries: 0,
      provider: 'ollama',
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
      const content = choice?.message?.content ?? data?.message?.content ?? '';
      return {
        ok: true,
        content: typeof content === 'string' ? content : JSON.stringify(content),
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
        error: err?.message || `Ollama request failed at ${target}.`,
        code: err?.code || 'NETWORK',
      };
    }
  }

  /** Pulls a model into the local Ollama daemon via POST /api/pull (loopback-enforced). */
  public async pullModel(
    modelName: string,
    baseUrl?: string,
    requireLoopback = true
  ): Promise<{ ok: boolean; model?: string; status?: string; error?: string }> {
    const cleanModel = String(modelName || '').trim();
    if (!cleanModel) {
      return { ok: false, error: 'Model tag is required (e.g. deepseek-r1:7b).' };
    }
    let target: string;
    try {
      target = normalizeOllamaBaseUrl(baseUrl || this.baseUrl, requireLoopback).url;
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Invalid or non-loopback Ollama URL.' };
    }

    try {
      const { data } = await fetchJson<any>({
        url: `${target}/api/pull`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: { name: cleanModel, stream: false },
        timeoutMs: 600_000,
        retries: 0,
        provider: 'ollama',
        rejectRedirects: true,
      });
      return { ok: true, model: cleanModel, status: String(data?.status || 'success') };
    } catch (err: any) {
      return {
        ok: false,
        model: cleanModel,
        error: err?.message || `Failed to pull "${cleanModel}" from Ollama at ${target}. Ensure Ollama is installed and running.`,
      };
    }
  }
}
