import type { ModelProvider } from '../../shared/models';
import {
  ApiError,
  executeChatCompletion,
  fetchJson,
  type ChatCompletionResult,
  type ChatMessage,
  type StreamOptions,
  type TokenUsage,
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

export type GroqUsage = TokenUsage;
export type GroqCompletionResult = ChatCompletionResult;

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

    return executeChatCompletion(base, {
      fallbackModel: options.model,
      fallbackError: 'Groq request failed.',
      onDelta: options.onDelta,
    });
  }
}
