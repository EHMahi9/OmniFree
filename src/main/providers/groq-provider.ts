import type { ModelProvider } from '../../shared/models';
import {
  ApiError,
  fetchJson,
  streamSse,
  type ApiErrorCode,
  type ChatMessage,
  type StreamOptions,
} from './http-client';

export interface GroqCompletionOptions {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  apiKey?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onDelta?: (delta: string, accumulated: string) => void;
}

export interface GroqUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface GroqCompletionResult {
  ok: boolean;
  content?: string;
  model?: string;
  latencyMs: number;
  usage?: GroqUsage;
  error?: string;
  code?: ApiErrorCode;
}

export interface GroqModelInfo {
  id: string;
  name?: string;
  contextLength?: number;
}

export class GroqProvider {
  private defaultApiKey: string;
  private readonly endpoint = 'https://api.groq.com/openai/v1/chat/completions';
  private readonly modelsEndpoint = 'https://api.groq.com/openai/v1/models';
  private readonly provider: ModelProvider = 'groq';

  constructor(apiKey?: string) {
    this.defaultApiKey = apiKey || process.env.GROQ_API_KEY || '';
  }

  public setApiKey(key: string): void {
    this.defaultApiKey = key;
  }

  public hasKey(): boolean {
    return this.defaultApiKey.trim().length > 0;
  }

  public async listModels(apiKey?: string): Promise<GroqModelInfo[]> {
    const key = apiKey || this.defaultApiKey;
    if (!key) throw new ApiError('AUTH', 'Groq API key is not configured.', { provider: this.provider });

    const { data } = await fetchJson<any>({
      url: this.modelsEndpoint,
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      provider: this.provider,
    });

    return (data?.data || []).map((item: any) => ({
      id: String(item?.id || ''),
      name: item?.name,
      contextLength: item?.context_window,
    }));
  }

  public async complete(options: GroqCompletionOptions): Promise<GroqCompletionResult> {
    const apiKey = options.apiKey || this.defaultApiKey;
    if (!apiKey) {
      return {
        ok: false,
        latencyMs: 0,
        error: 'Groq API key is not configured. Add a free key in Settings → Model APIs.',
        code: 'AUTH',
      };
    }

    const base: Omit<StreamOptions, 'onDelta'> = {
      url: this.endpoint,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: {
        model: options.model,
        messages: options.messages,
        temperature: options.temperature ?? 0.5,
        max_tokens: options.maxTokens ?? 4096,
        stream: typeof options.onDelta === 'function',
        ...(typeof options.onDelta === 'function' ? { stream_options: { include_usage: true } } : {}),
      },
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 90_000,
      retries: 2,
      provider: this.provider,
    };

    try {
      if (typeof options.onDelta === 'function') {
        const streamed = await streamSse({ ...base, onDelta: options.onDelta });
        return {
          ok: true,
          content: streamed.content,
          model: streamed.model,
          latencyMs: streamed.latencyMs,
          usage: streamed.usage,
        };
      }

      const { data, latencyMs } = await fetchJson<any>(base);
      const choice = data?.choices?.[0];
      return {
        ok: true,
        content: choice?.message?.content || '',
        model: data?.model,
        latencyMs,
        usage: {
          promptTokens: data?.usage?.prompt_tokens ?? 0,
          completionTokens: data?.usage?.completion_tokens ?? 0,
          totalTokens: data?.usage?.total_tokens ?? 0,
        },
      };
    } catch (err: any) {
      const error = err instanceof ApiError ? err : null;
      return {
        ok: false,
        latencyMs: 0,
        error: error?.message || err?.message || 'Groq request failed.',
        code: error?.code || 'UNKNOWN',
      };
    }
  }
}
