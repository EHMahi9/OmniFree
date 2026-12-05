import {
  MODEL_CATALOG,
  MODEL_KEYS,
  extractCustomModelId,
  extractOllamaModelTag,
  getFallbackChain,
  getModel,
  isCustomEngine,
  isOllamaEngine,
  isPolicyAllowed,
  resolveEffectiveMaxTokens,
  resolveModelKey,
  type LegacyEngineAlias,
  type ModelDefinition,
  type ModelKey,
  type ModelProvider,
  type ResponseLengthMode,
  type RoutingPolicy,
} from '../../shared/models';
import type { CompletionOutcome, OllamaStatus } from '../../shared/types';
import { GroqProvider } from './groq-provider';
import { OpenRouterProvider } from './openrouter-provider';
import { OllamaProvider, normalizeOllamaBaseUrl } from './ollama-provider';
import { CustomOpenAiProvider } from './custom-provider';
import { CloudSpendGuard } from '../billing/cloud-spend-guard';
import type { ApiErrorCode, ChatMessage } from './http-client';

export interface ModelQueryOptions {
  modelKey?: ModelKey | LegacyEngineAlias | string;
  /** Backwards-compatible alias for modelKey. */
  modelId?: string;
  prompt?: string;
  messages?: ChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  responseLength?: ResponseLengthMode;
  routingPolicy?: RoutingPolicy;
  groqKey?: string;
  openrouterKey?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  customBaseUrl?: string;
  customApiKey?: string;
  customModelId?: string;
  customIsPaid?: boolean;
  signal?: AbortSignal;
  onBeforeFallback?: (candidate: { key: string; modelId: string; provider: string; name: string }) => string | null;
  onDelta?: (delta: string, accumulated: string) => void;
}

export interface ModelQueryResult {
  ok: boolean;
  content: string;
  modelKey: ModelKey | string;
  modelId: string;
  provider: ModelProvider;
  name: string;
  latencyMs: number;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
  estimatedCostUsd?: number;
  finishReason?: string;
  completionOutcome?: CompletionOutcome;
  effectiveMaxTokens?: number;
  error?: string;
  code?: ApiErrorCode;
  usedFallback?: boolean;
  warnings?: string[];
}

export interface ProviderTestResult {
  ok: boolean;
  provider: ModelProvider;
  models: string[];
  error?: string;
  code?: ApiErrorCode;
}

export interface ModelAvailability {
  key: string;
  name: string;
  provider: ModelProvider;
  modelId: string;
  tier: ModelDefinition['tier'];
  available: boolean | null;
  reason?: string;
}

export class FastApiManager {
  private groq: GroqProvider;
  private openrouter: OpenRouterProvider;
  private ollama: OllamaProvider;
  private custom: CustomOpenAiProvider;
  private spendGuard: CloudSpendGuard;

  constructor(groqKey?: string, openrouterKey?: string, ollamaBaseUrl?: string, spendGuard?: CloudSpendGuard) {
    this.groq = new GroqProvider(groqKey);
    this.openrouter = new OpenRouterProvider(openrouterKey);
    this.ollama = new OllamaProvider(ollamaBaseUrl);
    this.custom = new CustomOpenAiProvider();
    this.spendGuard = spendGuard || new CloudSpendGuard({ monthlyCapUsd: 0 });
  }

  public getSpendGuard(): CloudSpendGuard {
    return this.spendGuard;
  }

  public configureSpendGuard(options: { monthlyCapUsd?: number; estimatedSpendUsd?: number; usageMonth?: string }): void {
    this.spendGuard.configure(options);
  }

  public updateCustomProvider(options: { baseUrl?: string; apiKey?: string; modelId?: string }): void {
    this.custom.configure(options);
  }

  public updateKeys(groqKey?: string, openrouterKey?: string, ollamaBaseUrl?: string): void {
    if (groqKey !== undefined) this.groq.setApiKey(groqKey);
    if (openrouterKey !== undefined) this.openrouter.setApiKey(openrouterKey);
    if (ollamaBaseUrl !== undefined) {
      try {
        this.ollama.setBaseUrl(ollamaBaseUrl);
      } catch {}
    }
  }

  public async checkOllamaStatus(baseUrl?: string): Promise<OllamaStatus> {
    return this.ollama.checkStatus(baseUrl);
  }

  public async pullOllamaModel(
    modelName: string,
    baseUrl?: string
  ): Promise<{ ok: boolean; model?: string; status?: string; error?: string }> {
    return this.ollama.pullModel(modelName, baseUrl, true);
  }

  public async testProvider(
    provider: ModelProvider,
    apiKey?: string,
    baseUrl?: string,
    modelId?: string
  ): Promise<ProviderTestResult> {
    if (provider === 'ollama') {
      const status = await this.ollama.checkStatus(baseUrl);
      return {
        ok: status.ok,
        provider: 'ollama',
        models: status.models.map((m) => m.id),
        error: status.error,
        code: status.ok ? undefined : 'NETWORK',
      };
    }

    if (provider === 'custom') {
      const res = await this.custom.testConnection({ baseUrl, apiKey, modelId });
      return {
        ok: res.ok,
        provider: 'custom',
        models: res.models,
        error: res.error,
        code: res.code,
      };
    }

    const client = provider === 'groq' ? this.groq : this.openrouter;
    const scopedKey = apiKey !== undefined && apiKey.trim().length > 0 ? apiKey.trim() : undefined;

    try {
      const models = await client.listModels(scopedKey);
      return {
        ok: true,
        provider,
        models: models.map((m) => m.id),
      };
    } catch (err: any) {
      return {
        ok: false,
        provider,
        models: [],
        error: err?.message || 'Connection test failed.',
        code: err?.code || 'UNKNOWN',
      };
    }
  }

  public async getModelAvailability(keys?: {
    groqKey?: string;
    openrouterKey?: string;
    ollamaBaseUrl?: string;
    customApiKey?: string;
    customBaseUrl?: string;
    customModelId?: string;
  }): Promise<ModelAvailability[]> {
    const customCfg = this.custom.getConfig();
    const hasCustomUrl = Boolean((keys?.customBaseUrl ?? customCfg.baseUrl).trim());
    const [groqTest, openrouterTest, ollamaStatus, customTest] = await Promise.all([
      this.testProvider('groq', keys?.groqKey),
      this.testProvider('openrouter', keys?.openrouterKey),
      this.ollama.checkStatus(keys?.ollamaBaseUrl),
      hasCustomUrl
        ? this.testProvider('custom', keys?.customApiKey, keys?.customBaseUrl, keys?.customModelId)
        : Promise.resolve(null),
    ]);

    const availableIds = new Map<'groq' | 'openrouter', Set<string>>();
    if (groqTest.ok) availableIds.set('groq', new Set(groqTest.models));
    if (openrouterTest.ok) availableIds.set('openrouter', new Set(openrouterTest.models));

    const cloudRows: ModelAvailability[] = MODEL_KEYS.map((key) => {
      const model = MODEL_CATALOG[key];
      const ids = availableIds.get(model.provider);
      if (!ids) {
        return {
          key,
          name: model.name,
          provider: model.provider,
          modelId: model.modelId,
          tier: model.tier,
          available: null,
          reason: model.provider === 'groq' ? groqTest.error : openrouterTest.error,
        };
      }
      return {
        key,
        name: model.name,
        provider: model.provider,
        modelId: model.modelId,
        tier: model.tier,
        available: ids.has(model.modelId),
        reason: ids.has(model.modelId) ? undefined : `Model ID ${model.modelId} was not returned by the provider.`,
      };
    });

    const localRows: ModelAvailability[] = ollamaStatus.models.map((item) => ({
      key: `ollama:${item.id}`,
      name: `${item.name} (Ollama Local)`,
      provider: 'ollama',
      modelId: item.id,
      tier: 'free',
      available: true,
    }));

    const customRows: ModelAvailability[] = [];
    const customModel = (keys?.customModelId || customCfg.modelId).trim();
    if (hasCustomUrl && customModel) {
      customRows.push({
        key: `custom:${customModel}`,
        name: `${customModel} (Custom Endpoint)`,
        provider: 'custom',
        modelId: customModel,
        tier: 'free',
        available: customTest ? customTest.ok : null,
        reason: customTest && !customTest.ok ? customTest.error : undefined,
      });
    }

    return [...localRows, ...customRows, ...cloudRows];
  }

  public async queryModel(options: ModelQueryOptions): Promise<ModelQueryResult> {
    const requested = options.modelKey || options.modelId || '';
    const messages = this.buildMessages(options);

    if (isOllamaEngine(requested)) {
      const requireLoopback = options.routingPolicy === 'local_only';
      let validatedOllamaUrl = this.ollama.getBaseUrl();
      try {
        validatedOllamaUrl = normalizeOllamaBaseUrl(options.ollamaBaseUrl || this.ollama.getBaseUrl(), requireLoopback).url;
      } catch (err: any) {
        return {
          ok: false,
          content: '',
          modelKey: requested,
          modelId: extractOllamaModelTag(requested) || options.ollamaModel || 'ollama',
          provider: 'ollama',
          name: 'Ollama Local',
          latencyMs: 0,
          error: err?.message || 'Blocked non-loopback Ollama endpoint under Local only policy.',
          code: 'BAD_REQUEST',
        };
      }

      if (messages.length === 0) {
        return {
          ok: false,
          content: '',
          modelKey: requested,
          modelId: extractOllamaModelTag(requested) || options.ollamaModel || 'ollama',
          provider: 'ollama',
          name: 'Ollama Local',
          latencyMs: 0,
          error: 'Empty prompt.',
          code: 'BAD_REQUEST',
        };
      }

      let modelTag = extractOllamaModelTag(requested) || options.ollamaModel?.trim();
      if (!modelTag) {
        const status = await this.ollama.checkStatus(validatedOllamaUrl, requireLoopback);
        if (!status.ok) {
          return {
            ok: false,
            content: '',
            modelKey: requested,
            modelId: 'ollama',
            provider: 'ollama',
            name: 'Ollama Local',
            latencyMs: 0,
            error: status.error || `Ollama is not running at ${status.baseUrl}. Start Ollama or switch to a cloud route.`,
            code: status.error?.includes('Local only') ? 'BAD_REQUEST' : 'NETWORK',
          };
        }
        modelTag = status.models[0]?.id;
        if (!modelTag) {
          return {
            ok: false,
            content: '',
            modelKey: requested,
            modelId: 'ollama',
            provider: 'ollama',
            name: 'Ollama Local',
            latencyMs: 0,
            error: 'Ollama is running, but no local models are pulled yet (e.g. `ollama pull qwen2.5-coder:7b`).',
            code: 'MODEL_UNAVAILABLE',
          };
        }
      }

      const localMaxTokens = options.maxTokens ?? 4096;
      const localResult = await this.ollama.complete({
        model: modelTag,
        messages,
        temperature: options.temperature ?? 0.4,
        maxTokens: localMaxTokens,
        baseUrl: validatedOllamaUrl,
        requireLoopback,
        signal: options.signal,
        onDelta: options.onDelta,
      });

      if (options.signal?.aborted || localResult.code === 'ABORTED') {
        return {
          ok: false,
          content: localResult.content || '',
          modelKey: `ollama:${modelTag}`,
          modelId: modelTag,
          provider: 'ollama',
          name: `${modelTag} (Ollama Local)`,
          latencyMs: localResult.latencyMs,
          usage: localResult.usage,
          finishReason: localResult.finishReason,
          completionOutcome: 'stopped',
          effectiveMaxTokens: localMaxTokens,
          error: 'Request aborted by user.',
          code: 'ABORTED',
        };
      }

      if (localResult.ok && localResult.content?.trim()) {
        return {
          ok: true,
          content: localResult.content,
          modelKey: `ollama:${modelTag}`,
          modelId: localResult.model || modelTag,
          provider: 'ollama',
          name: `${modelTag} (Ollama Local)`,
          latencyMs: localResult.latencyMs,
          usage: localResult.usage,
          finishReason: localResult.finishReason,
          completionOutcome: localResult.completionOutcome || 'completed',
          effectiveMaxTokens: localMaxTokens,
          usedFallback: false,
          warnings: [],
        };
      }

      return {
        ok: false,
        content: localResult.content || '',
        modelKey: `ollama:${modelTag}`,
        modelId: modelTag,
        provider: 'ollama',
        name: `${modelTag} (Ollama Local)`,
        latencyMs: localResult.latencyMs,
        usage: localResult.usage,
        finishReason: localResult.finishReason,
        completionOutcome: localResult.completionOutcome || (localResult.code === 'TIMEOUT' ? 'timeout' : 'error'),
        effectiveMaxTokens: localMaxTokens,
        error: localResult.error || (localResult.ok ? 'Local model returned an empty answer.' : 'Ollama request failed.'),
        code: localResult.code || 'NETWORK',
      };
    }

    if (isCustomEngine(requested)) {
      const customCfg = this.custom.getConfig();
      const targetModel = extractCustomModelId(requested) || options.customModelId || customCfg.modelId;
      const targetBase = options.customBaseUrl || customCfg.baseUrl;
      const requireLoopback = options.routingPolicy === 'local_only';

      if (options.routingPolicy === 'free_cloud' && options.customIsPaid) {
        return {
          ok: false,
          content: '',
          modelKey: requested,
          modelId: targetModel,
          provider: 'custom',
          name: `${targetModel || 'Custom Model'} (Paid Endpoint)`,
          latencyMs: 0,
          error: 'Custom endpoint is marked Paid and blocked under Free cloud allowed routing policy.',
          code: 'BAD_REQUEST',
        };
      }

      if (messages.length === 0) {
        return {
          ok: false,
          content: '',
          modelKey: requested,
          modelId: targetModel,
          provider: 'custom',
          name: targetModel || 'Custom Endpoint',
          latencyMs: 0,
          error: 'Empty prompt.',
          code: 'BAD_REQUEST',
        };
      }

      const customMaxTokens = options.maxTokens ?? 4096;
      const customRes = await this.custom.complete({
        baseUrl: targetBase,
        apiKey: options.customApiKey,
        model: targetModel,
        messages,
        temperature: options.temperature ?? 0.5,
        maxTokens: customMaxTokens,
        requireLoopback,
        signal: options.signal,
        onDelta: options.onDelta,
      });

      if (options.signal?.aborted || customRes.code === 'ABORTED') {
        return {
          ok: false,
          content: customRes.content || '',
          modelKey: `custom:${targetModel}`,
          modelId: targetModel,
          provider: 'custom',
          name: targetModel || 'Custom Endpoint',
          latencyMs: customRes.latencyMs,
          usage: customRes.usage,
          finishReason: customRes.finishReason,
          completionOutcome: 'stopped',
          effectiveMaxTokens: customMaxTokens,
          error: 'Request aborted by user.',
          code: 'ABORTED',
        };
      }

      if (customRes.ok && customRes.content?.trim()) {
        return {
          ok: true,
          content: customRes.content,
          modelKey: `custom:${targetModel}`,
          modelId: customRes.model || targetModel,
          provider: 'custom',
          name: `${targetModel} (Custom Endpoint)`,
          latencyMs: customRes.latencyMs,
          usage: customRes.usage,
          finishReason: customRes.finishReason,
          completionOutcome: customRes.completionOutcome || 'completed',
          effectiveMaxTokens: customMaxTokens,
          usedFallback: false,
          warnings: [],
        };
      }

      return {
        ok: false,
        content: customRes.content || '',
        modelKey: `custom:${targetModel}`,
        modelId: targetModel,
        provider: 'custom',
        name: targetModel || 'Custom Endpoint',
        latencyMs: customRes.latencyMs,
        usage: customRes.usage,
        finishReason: customRes.finishReason,
        completionOutcome: customRes.completionOutcome || (customRes.code === 'TIMEOUT' ? 'timeout' : 'error'),
        effectiveMaxTokens: customMaxTokens,
        error: customRes.error || (customRes.ok ? 'Custom endpoint returned an empty answer.' : 'Custom request failed.'),
        code: customRes.code || 'NETWORK',
      };
    }

    const resolved = resolveModelKey(requested);
    if (!resolved) {
      return {
        ok: false,
        content: '',
        modelKey: 'gpt-oss-120b',
        modelId: requested,
        provider: 'groq',
        name: requested || 'Unknown model',
        latencyMs: 0,
        error: `Unknown model "${requested}". Use a model from the registry or Settings -> Model Setup.`,
        code: 'BAD_REQUEST',
      };
    }

    const primaryModel = getModel(resolved);
    if (options.routingPolicy && !isPolicyAllowed(options.routingPolicy, primaryModel.provider, primaryModel.tier)) {
      const policyLabel = options.routingPolicy === 'local_only' ? 'Local only' : 'Free cloud allowed';
      return {
        ok: false,
        content: '',
        modelKey: resolved,
        modelId: primaryModel.modelId,
        provider: primaryModel.provider,
        name: primaryModel.name,
        latencyMs: 0,
        error: `${primaryModel.name} is blocked by the "${policyLabel}" routing policy. Select a matching model or change the route policy.`,
        code: 'BAD_REQUEST',
      };
    }

    if (messages.length === 0) {
      return {
        ok: false,
        content: '',
        modelKey: resolved,
        modelId: primaryModel.modelId,
        provider: primaryModel.provider,
        name: primaryModel.name,
        latencyMs: 0,
        error: 'Empty prompt.',
        code: 'BAD_REQUEST',
      };
    }

    const chain = [resolved, ...getFallbackChain(resolved)].filter((candidateKey) => {
      if (!options.routingPolicy) return true;
      const candidate = getModel(candidateKey);
      return isPolicyAllowed(options.routingPolicy, candidate.provider, candidate.tier);
    });
    const warnings: string[] = [];
    let lastError = 'Model request failed.';
    let lastCode: ApiErrorCode = 'UNKNOWN';
    let primaryError: string | undefined;
    let primaryCode: ApiErrorCode | undefined;

    for (let index = 0; index < chain.length; index += 1) {
      if (options.signal?.aborted) {
        lastError = 'Request aborted by user.';
        lastCode = 'ABORTED';
        break;
      }

      const key = chain[index];
      const model = getModel(key);
      if (index > 0 && options.onBeforeFallback) {
        const blockReason = options.onBeforeFallback({
          key,
          modelId: model.modelId,
          provider: model.provider,
          name: model.name,
        });
        if (blockReason) {
          warnings.push(`${model.name}: ${blockReason}`);
          lastError = blockReason;
          lastCode = 'BAD_REQUEST';
          break;
        }
      }
      const client = model.provider === 'groq' ? this.groq : this.openrouter;
      const apiKey = model.provider === 'groq' ? options.groqKey : options.openrouterKey;

      if (!client.hasKey() && !(apiKey && apiKey.trim().length > 0)) {
        const message = `${model.provider === 'groq' ? 'Groq' : 'OpenRouter'} API key is not configured. Add a free key in Settings → Model APIs.`;
        warnings.push(`${model.name}: ${model.provider === 'groq' ? 'Groq' : 'OpenRouter'} API key not configured.`);
        lastError = message;
        lastCode = 'AUTH';
        if (index === 0) {
          primaryError = message;
          primaryCode = 'AUTH';
        }
        continue;
      }

      const effectiveMaxTokens = resolveEffectiveMaxTokens(model, options.maxTokens, options.responseLength);
      const promptChars = messages.reduce((sum, m) => sum + (m.content?.length || 0), 0);
      const spendReservation = this.spendGuard.reserveForRequest({
        modelKey: key,
        promptChars,
        maxTokens: effectiveMaxTokens,
      });
      if (!spendReservation.allowed) {
        const message = spendReservation.error || 'Estimated monthly cloud spend cap reached.';
        warnings.push(`${model.name}: ${message}`);
        lastError = message;
        lastCode = 'RATE_LIMIT';
        if (index === 0) {
          primaryError = message;
          primaryCode = 'RATE_LIMIT';
        }
        break;
      }

      let result: any;
      let estimatedCostUsd = 0;
      try {
        result = await client.complete({
          model: model.modelId,
          messages,
          temperature: options.temperature ?? model.temperature,
          maxTokens: effectiveMaxTokens,
          apiKey,
          signal: options.signal,
          onDelta: index === 0 ? options.onDelta : undefined,
        });

        if (result.ok && result.content?.trim() && !options.signal?.aborted) {
          estimatedCostUsd = this.spendGuard.settle(spendReservation.reservationId, result.usage);
          return {
            ok: true,
            content: result.content || '',
            modelKey: key,
            modelId: result.model || model.modelId,
            provider: model.provider,
            name: model.name,
            latencyMs: result.latencyMs,
            usage: result.usage,
            estimatedCostUsd: estimatedCostUsd || undefined,
            finishReason: result.finishReason,
            completionOutcome: result.completionOutcome || 'completed',
            effectiveMaxTokens,
            usedFallback: index > 0,
            warnings,
          };
        }

        // Preserve partial text if an active stream was interrupted, timed out, or stopped mid-response.
        if (!result.ok && result.content && result.content.trim().length > 0) {
          estimatedCostUsd = this.spendGuard.settle(spendReservation.reservationId, result.usage);
          return {
            ok: false,
            content: result.content,
            modelKey: key,
            modelId: result.model || model.modelId,
            provider: model.provider,
            name: model.name,
            latencyMs: result.latencyMs,
            usage: result.usage,
            estimatedCostUsd: estimatedCostUsd || undefined,
            finishReason: result.finishReason,
            completionOutcome:
              options.signal?.aborted || result.code === 'ABORTED'
                ? 'stopped'
                : result.completionOutcome || (result.code === 'TIMEOUT' ? 'timeout' : 'interrupted'),
            effectiveMaxTokens,
            usedFallback: index > 0,
            warnings,
            error: result.error || 'Response interrupted before completion.',
            code: options.signal?.aborted ? 'ABORTED' : result.code || 'NETWORK',
          };
        }
      } finally {
        this.spendGuard.release(spendReservation.reservationId);
      }

      if (options.signal?.aborted || result.code === 'ABORTED') {
        lastError = 'Request aborted by user.';
        lastCode = 'ABORTED';
        primaryError = lastError;
        primaryCode = lastCode;
        break;
      }

      lastError = result.error || (result.ok ? 'Model returned an empty answer.' : 'Model request failed.');
      warnings.push(`${model.name}: ${lastError}`);
      lastCode = result.code || 'UNKNOWN';
      if (index === 0) {
        primaryError = lastError;
        primaryCode = lastCode;
      }
    }

    if (lastCode === 'ABORTED' || options.signal?.aborted) {
      return {
        ok: false,
        content: '',
        modelKey: resolved,
        modelId: getModel(resolved).modelId,
        provider: getModel(resolved).provider,
        name: getModel(resolved).name,
        latencyMs: 0,
        error: 'Request aborted by user.',
        code: 'ABORTED',
        warnings,
      };
    }

    // A fallback onto another provider must not replace a clear primary-provider
    // problem (especially a missing/invalid key) with "key not configured" for a
    // provider the user never selected. Warnings retain the full fallback trail.
    const reportPrimary = Boolean(primaryError) && (primaryCode === 'AUTH' || lastCode === 'AUTH');

    return {
      ok: false,
      content: '',
      modelKey: resolved,
      modelId: getModel(resolved).modelId,
      provider: getModel(resolved).provider,
      name: getModel(resolved).name,
      latencyMs: 0,
      error: reportPrimary && primaryError ? primaryError : lastError,
      code: reportPrimary && primaryCode ? primaryCode : lastCode,
      warnings,
    };
  }

  private buildMessages(options: ModelQueryOptions): ChatMessage[] {
    const messages: ChatMessage[] = [];
    if (options.systemPrompt) {
      messages.push({ role: 'system', content: options.systemPrompt });
    }
    if (options.messages && options.messages.length > 0) {
      messages.push(...options.messages);
    } else if (options.prompt && options.prompt.trim().length > 0) {
      messages.push({ role: 'user', content: options.prompt.trim() });
    }
    return messages;
  }
}
