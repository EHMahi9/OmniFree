import type { ModelProvider } from '../../shared/models';
import type { CompletionOutcome } from '../../shared/types';

export type ApiErrorCode =
  | 'AUTH'
  | 'RATE_LIMIT'
  | 'MODEL_UNAVAILABLE'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'BAD_REQUEST'
  | 'ABORTED'
  | 'UNKNOWN';

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export class ApiError extends Error {
  public readonly code: ApiErrorCode;
  public readonly status?: number;
  public retryAfterMs?: number;
  public readonly retryable: boolean;
  public readonly provider?: ModelProvider;
  public readonly partialContent?: string;
  public readonly partialUsage?: TokenUsage;
  public readonly finishReason?: string;

  constructor(
    code: ApiErrorCode,
    message: string,
    options: {
      status?: number;
      retryAfterMs?: number;
      retryable?: boolean;
      provider?: ModelProvider;
      partialContent?: string;
      partialUsage?: TokenUsage;
      finishReason?: string;
    } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.retryable = options.retryable ?? false;
    this.provider = options.provider;
    this.partialContent = options.partialContent;
    this.partialUsage = options.partialUsage;
    this.finishReason = options.finishReason;
  }
}

export function classifyCompletionOutcome(
  finishReason?: string | null,
  interrupted = false
): CompletionOutcome {
  const normalized = String(finishReason || '').trim().toLowerCase();
  if (normalized === 'length' || normalized === 'max_tokens' || normalized === 'max_output_tokens') {
    return 'output_limit';
  }
  if (interrupted) {
    return 'interrupted';
  }
  if (normalized === 'error' || normalized === 'failed') {
    return 'error';
  }
  return 'completed';
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface RequestOptions {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
  provider?: ModelProvider;
  rejectRedirects?: boolean;
}

export interface JsonResponse<T> {
  data: T;
  latencyMs: number;
  requestId: string;
}

export interface StreamResponse {
  content: string;
  model?: string;
  usage?: TokenUsage;
  finishReason?: string;
  completionOutcome: CompletionOutcome;
  interrupted?: boolean;
  latencyMs: number;
  requestId: string;
}

export interface ChatCompletionResult {
  ok: boolean;
  content?: string;
  model?: string;
  latencyMs: number;
  usage?: TokenUsage;
  finishReason?: string;
  completionOutcome?: CompletionOutcome;
  error?: string;
  code?: ApiErrorCode;
}

export interface StreamOptions extends RequestOptions {
  onDelta?: (delta: string, accumulated: string) => void;
}

let requestCounter = 0;
function nextRequestId(): string {
  requestCounter += 1;
  return `req-${Date.now().toString(36)}-${requestCounter}`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError('ABORTED', 'Request aborted by user.', { provider: undefined }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      clearTimeout(timer);
      reject(new ApiError('ABORTED', 'Request aborted by user.'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface TimeoutHandle {
  controller: AbortController;
  reset: () => void;
  cleanup: () => void;
  timedOut: () => boolean;
}

function createTimeoutHandle(timeoutMs: number, externalSignal?: AbortSignal): TimeoutHandle {
  const controller = new AbortController();
  let didTimeOut = false;

  const onExternalAbort = (): void => controller.abort();
  if (externalSignal?.aborted) {
    controller.abort();
  } else if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = (): void => {
    if (timer) clearTimeout(timer);
    if (controller.signal.aborted) return;
    timer = setTimeout(() => {
      didTimeOut = true;
      controller.abort();
    }, timeoutMs);
  };
  arm();

  return {
    controller,
    reset: () => {
      if (!didTimeOut && !controller.signal.aborted) {
        arm();
      }
    },
    cleanup: () => {
      if (timer) clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
    timedOut: () => didTimeOut,
  };
}

function retryDelayMs(response: Response | undefined, attempt: number): number {
  const header = response?.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) {
      return Math.max(0, Math.min(30_000, seconds * 1000));
    }
    const date = Date.parse(header);
    if (!Number.isNaN(date)) {
      return Math.max(0, Math.min(30_000, date - Date.now()));
    }
  }
  return Math.min(8000, 400 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
}

async function errorMessageFrom(response: Response): Promise<string> {
  try {
    const text = await response.text();
    try {
      const parsed = JSON.parse(text);
      return parsed?.error?.message || parsed?.message || text || `HTTP ${response.status}`;
    } catch {
      return text || `HTTP ${response.status}`;
    }
  } catch {
    return `HTTP ${response.status}`;
  }
}

function errorFromStatus(status: number, message: string, provider?: ModelProvider): ApiError {
  if (status === 401 || status === 403) {
    return new ApiError('AUTH', `Authentication failed: ${message}`, { status, provider });
  }
  if (status === 404) {
    return new ApiError('MODEL_UNAVAILABLE', `Model unavailable: ${message}`, { status, provider });
  }
  if (status === 429) {
    return new ApiError('RATE_LIMIT', `Rate limited: ${message}`, {
      status,
      retryable: true,
      provider,
    });
  }
  if (status === 400 || status === 422) {
    return new ApiError('BAD_REQUEST', `Bad request: ${message}`, { status, provider });
  }
  if (status === 408 || status >= 500) {
    return new ApiError(status === 408 ? 'TIMEOUT' : 'UNKNOWN', `Provider error (${status}): ${message}`, {
      status,
      retryable: true,
      provider,
    });
  }
  return new ApiError('UNKNOWN', `HTTP ${status}: ${message}`, { status, provider });
}

interface RawResponse {
  response: Response;
  latencyMs: number;
  requestId: string;
  timeout: TimeoutHandle;
  timeoutMs: number;
}

/** Performs a request with timeout, abort support and bounded retries. */
export async function fetchWithRetry(options: RequestOptions): Promise<RawResponse> {
  const requestId = nextRequestId();
  const timeoutMs = options.timeoutMs ?? 90_000;
  const retries = options.retries ?? 2;
  const started = Date.now();
  let lastError: ApiError | null = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (options.signal?.aborted) {
      throw new ApiError('ABORTED', 'Request aborted by user.', { provider: options.provider });
    }

    const timeout = createTimeoutHandle(timeoutMs, options.signal);
    let response: Response | undefined;

    try {
      response = await fetch(options.url, {
        method: options.method ?? 'GET',
        headers: options.headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: timeout.controller.signal,
        ...(options.rejectRedirects ? { redirect: 'manual' as const } : {}),
      });

      if (
        options.rejectRedirects &&
        (response.redirected ||
          response.type === 'opaqueredirect' ||
          (response.status >= 300 && response.status < 400))
      ) {
        throw new ApiError('BAD_REQUEST', 'HTTP redirects are rejected under Local only security policy.', {
          status: response.status,
          provider: options.provider,
        });
      }

      if (!response.ok) {
        const message = await errorMessageFrom(response);
        if (timeout.controller.signal.aborted) {
          throw new ApiError(
            options.signal?.aborted ? 'ABORTED' : 'TIMEOUT',
            options.signal?.aborted ? 'Request aborted by user.' : `Request timed out after ${timeoutMs} ms.`,
            { provider: options.provider },
          );
        }
        const error = errorFromStatus(response.status, message, options.provider);
        if (error.code === 'RATE_LIMIT') {
          error.retryAfterMs = retryDelayMs(response, attempt);
        }
        lastError = error;

        if (!error.retryable || attempt === retries) {
          throw error;
        }
        timeout.cleanup();
        await sleep(error.retryAfterMs ?? retryDelayMs(response, attempt), options.signal);
        continue;
      }

      // Keep the timeout and abort signal active until the caller finishes reading the body.
      return { response, latencyMs: Date.now() - started, requestId, timeout, timeoutMs };
    } catch (err: any) {
      timeout.cleanup();

      if (err instanceof ApiError) {
        if (!err.retryable || attempt === retries) throw err;
        lastError = err;
        await sleep(retryDelayMs(response, attempt), options.signal);
        continue;
      }

      if (options.signal?.aborted) {
        throw new ApiError('ABORTED', 'Request aborted by user.', { provider: options.provider });
      }
      if (timeout.timedOut()) {
        throw new ApiError('TIMEOUT', `Request timed out after ${timeoutMs} ms.`, {
          provider: options.provider,
        });
      }

      lastError = new ApiError('NETWORK', err?.message || 'Network request failed.', {
        provider: options.provider,
      });
      if (attempt === retries) throw lastError;
      await sleep(retryDelayMs(undefined, attempt), options.signal);
    }
  }

  throw lastError || new ApiError('UNKNOWN', 'Request failed.', { provider: options.provider });
}

export async function fetchJson<T>(options: RequestOptions): Promise<JsonResponse<T>> {
  const { response, latencyMs, requestId, timeout, timeoutMs } = await fetchWithRetry(options);
  try {
    const data = await new Promise<T>((resolve, reject) => {
      if (timeout.controller.signal.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const onAbort = (): void => reject(new Error('Aborted'));
      timeout.controller.signal.addEventListener('abort', onAbort, { once: true });
      response.json()
        .then((parsed) => {
          timeout.controller.signal.removeEventListener('abort', onAbort);
          resolve(parsed as T);
        })
        .catch((err) => {
          timeout.controller.signal.removeEventListener('abort', onAbort);
          reject(err);
        });
    });
    return { data, latencyMs, requestId };
  } catch {
    if (options.signal?.aborted) {
      throw new ApiError('ABORTED', 'Request aborted by user.', { provider: options.provider });
    }
    if (timeout.timedOut()) {
      throw new ApiError('TIMEOUT', `Request timed out after ${timeoutMs} ms.`, {
        provider: options.provider,
      });
    }
    throw new ApiError('BAD_REQUEST', 'Provider returned invalid JSON.', {
      provider: options.provider,
    });
  } finally {
    timeout.cleanup();
  }
}

/** Parse an OpenAI-compatible SSE stream and emit text deltas as they arrive. */
export async function streamSse(options: StreamOptions): Promise<StreamResponse> {
  const started = Date.now();
  const { response, requestId, timeout, timeoutMs } = await fetchWithRetry(options);

  if (!response.body) {
    timeout.cleanup();
    throw new ApiError('NETWORK', 'Provider returned an empty stream.', {
      provider: options.provider,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let model: string | undefined;
  let usage: TokenUsage | undefined;
  let finishReason: string | undefined;
  let sawDone = false;

  const onBodyAbort = (): void => {
    reader.cancel().catch(() => {});
  };
  if (timeout.controller.signal.aborted) {
    reader.cancel().catch(() => {});
  } else {
    timeout.controller.signal.addEventListener('abort', onBodyAbort, { once: true });
  }

  const consumeEvent = (event: string): boolean => {
    const dataLines = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .filter((line) => line.length > 0);

    if (dataLines.length === 0) return false;

    for (const payload of dataLines) {
      if (payload.trim() === '[DONE]') {
        sawDone = true;
        return true;
      }
      let parsed: any;
      try {
        parsed = JSON.parse(payload);
      } catch {
        // A malformed SSE frame should not destroy the whole response.
        continue;
      }
      if (parsed?.error) {
        const errMessage =
          parsed.error?.message ||
          (typeof parsed.error === 'string' ? parsed.error : '') ||
          parsed?.message ||
          'Provider returned an in-stream error.';
        const status = typeof parsed.error?.code === 'number' ? parsed.error.code : undefined;
        const mappedCode: ApiErrorCode =
          status === 401 || status === 403
            ? 'AUTH'
            : status === 429
              ? 'RATE_LIMIT'
              : 'NETWORK';
        throw new ApiError(mappedCode, errMessage, {
          status,
          provider: options.provider,
          partialContent: content || undefined,
          partialUsage: usage,
          finishReason: finishReason || 'error',
        });
      }
      if (parsed?.model) model = parsed.model;
      if (parsed?.usage) {
        usage = {
          promptTokens: parsed.usage.prompt_tokens ?? parsed.usage.promptTokens ?? 0,
          completionTokens: parsed.usage.completion_tokens ?? parsed.usage.completionTokens ?? 0,
          totalTokens: parsed.usage.total_tokens ?? parsed.usage.totalTokens ?? 0,
        };
      }
      const rawReason = parsed?.choices?.[0]?.finish_reason ?? parsed?.done_reason;
      if (typeof rawReason === 'string' && rawReason.trim().length > 0) {
        finishReason = rawReason.trim();
      }
      const delta = parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        content += delta;
        options.onDelta?.(delta, content);
      }
    }
    return false;
  };

  try {
    for (;;) {
      if (timeout.controller.signal.aborted) {
        if (timeout.timedOut()) {
          throw new ApiError('TIMEOUT', `Request timed out after ${timeoutMs} ms.`, {
            provider: options.provider,
            partialContent: content || undefined,
            partialUsage: usage,
            finishReason,
          });
        }
        throw new ApiError('ABORTED', 'Request aborted by user.', {
          provider: options.provider,
          partialContent: content || undefined,
          partialUsage: usage,
          finishReason,
        });
      }

      const { done, value } = await reader.read();
      if (timeout.controller.signal.aborted) {
        if (timeout.timedOut()) {
          throw new ApiError('TIMEOUT', `Request timed out after ${timeoutMs} ms.`, {
            provider: options.provider,
            partialContent: content || undefined,
            partialUsage: usage,
            finishReason,
          });
        }
        throw new ApiError('ABORTED', 'Request aborted by user.', {
          provider: options.provider,
          partialContent: content || undefined,
          partialUsage: usage,
          finishReason,
        });
      }
      if (done) break;
      if (value && value.byteLength > 0) {
        // Treat timeoutMs during active SSE streaming as an inactivity window so slow local models can stream long replies.
        timeout.reset();
      }
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (consumeEvent(event)) {
          reader.cancel().catch(() => {});
          const interrupted = !sawDone && !finishReason;
          const completionOutcome = classifyCompletionOutcome(finishReason, interrupted);
          return {
            content,
            model,
            usage,
            finishReason,
            completionOutcome,
            interrupted,
            latencyMs: Date.now() - started,
            requestId,
          };
        }
        boundary = buffer.indexOf('\n\n');
      }
    }

    if (buffer.trim().length > 0) consumeEvent(buffer);
  } catch (err: any) {
    reader.cancel().catch(() => {});
    if (err instanceof ApiError) {
      if (!err.partialContent && content) {
        throw new ApiError(err.code, err.message, {
          status: err.status,
          retryAfterMs: err.retryAfterMs,
          retryable: err.retryable,
          provider: err.provider ?? options.provider,
          partialContent: content,
          partialUsage: err.partialUsage ?? usage,
          finishReason: err.finishReason ?? finishReason,
        });
      }
      throw err;
    }
    if (timeout.timedOut()) {
      throw new ApiError('TIMEOUT', `Request timed out after ${timeoutMs} ms.`, {
        provider: options.provider,
        partialContent: content || undefined,
        partialUsage: usage,
        finishReason,
      });
    }
    if (options.signal?.aborted || err?.name === 'AbortError') {
      throw new ApiError('ABORTED', 'Request aborted by user.', {
        provider: options.provider,
        partialContent: content || undefined,
        partialUsage: usage,
        finishReason,
      });
    }
    throw new ApiError('NETWORK', err?.message || 'Stream interrupted.', {
      provider: options.provider,
      partialContent: content || undefined,
      partialUsage: usage,
      finishReason,
    });
  } finally {
    timeout.controller.signal.removeEventListener('abort', onBodyAbort);
    reader.releaseLock();
    timeout.cleanup();
  }

  const interrupted = !sawDone && !finishReason;
  const effectiveReason = interrupted ? 'eof' : finishReason;
  return {
    content,
    model,
    usage,
    finishReason: effectiveReason,
    completionOutcome: classifyCompletionOutcome(effectiveReason, interrupted),
    interrupted,
    latencyMs: Date.now() - started,
    requestId,
  };
}

/** Shared OpenAI-compatible completion runner used by all direct provider adapters. */
export async function executeChatCompletion(
  base: Omit<StreamOptions, 'onDelta'>,
  options: {
    fallbackModel?: string;
    fallbackError: string;
    onDelta?: (delta: string, accumulated: string) => void;
  }
): Promise<ChatCompletionResult> {
  try {
    if (typeof options.onDelta === 'function') {
      const streamed = await streamSse({ ...base, onDelta: options.onDelta });
      if (streamed.interrupted) {
        return {
          ok: false,
          content: streamed.content,
          model: streamed.model || options.fallbackModel,
          latencyMs: streamed.latencyMs,
          usage: streamed.usage,
          finishReason: streamed.finishReason || 'eof',
          completionOutcome: 'interrupted',
          error: 'Response stream ended unexpectedly before completion (missing terminal signal).',
          code: 'NETWORK',
        };
      }
      return {
        ok: true,
        content: streamed.content,
        model: streamed.model || options.fallbackModel,
        latencyMs: streamed.latencyMs,
        usage: streamed.usage,
        finishReason: streamed.finishReason,
        completionOutcome: streamed.completionOutcome,
      };
    }

    const { data, latencyMs } = await fetchJson<any>(base);
    const choice = data?.choices?.[0];
    const msg = choice?.message?.content ?? choice?.delta?.content ?? data?.message?.content ?? '';
    const content = typeof msg === 'string' ? msg : JSON.stringify(msg);
    const rawReason = choice?.finish_reason ?? data?.done_reason;
    const finishReason = typeof rawReason === 'string' && rawReason.trim().length > 0 ? rawReason.trim() : undefined;
    const completionOutcome = classifyCompletionOutcome(finishReason, false);
    const usage: TokenUsage | undefined = data?.usage
      ? {
          promptTokens: data.usage.prompt_tokens ?? data.usage.promptTokens ?? 0,
          completionTokens: data.usage.completion_tokens ?? data.usage.completionTokens ?? 0,
          totalTokens: data.usage.total_tokens ?? data.usage.totalTokens ?? 0,
        }
      : undefined;

    return {
      ok: true,
      content,
      model: data?.model || options.fallbackModel,
      latencyMs,
      usage,
      finishReason,
      completionOutcome,
    };
  } catch (err: any) {
    const apiErr = err instanceof ApiError ? err : null;
    const code: ApiErrorCode = apiErr?.code || 'UNKNOWN';
    const partialContent = apiErr?.partialContent;
    const completionOutcome: CompletionOutcome =
      code === 'ABORTED'
        ? 'stopped'
        : code === 'TIMEOUT'
          ? 'timeout'
          : partialContent
            ? 'interrupted'
            : 'error';
    return {
      ok: false,
      content: partialContent,
      model: options.fallbackModel,
      latencyMs: 0,
      usage: apiErr?.partialUsage,
      finishReason: apiErr?.finishReason,
      completionOutcome,
      error: apiErr?.message || err?.message || options.fallbackError,
      code,
    };
  }
}
