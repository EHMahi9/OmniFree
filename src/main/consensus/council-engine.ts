import {
  DEFAULT_COUNCIL_MEMBERS,
  DEEP_COUNCIL_REVIEWER,
  extractOllamaModelTag,
  getModel,
  isOllamaEngine,
  isPolicyAllowed,
  resolveModelKey,
  type ModelKey,
  type RoutingPolicy,
} from '../../shared/models';
import type {
  CompletionOutcome,
  ConsensusDepthMode,
  CouncilTurn,
  ModelContribution,
  ResponseLengthMode,
  UniversalChatSession,
} from '../../shared/types';
import { FastApiManager } from '../providers/api-manager';
import type { ChatMessage } from '../providers/http-client';

export interface CouncilEngineOptions {
  prompt: string;
  history?: ChatMessage[];
  instructionSystemPrompt?: string;
  containsLocalOnlyContext?: boolean;
  depthMode: ConsensusDepthMode;
  responseLength?: ResponseLengthMode;
  leadModelKey?: string | null;
  memberKeys?: Array<string | null | undefined>;
  sessionId?: string;
  routingPolicy?: RoutingPolicy;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  keys?: { groqKey?: string; openrouterKey?: string };
  signal?: AbortSignal;
  onBeforeFallback?: (candidate: { key: string; modelId: string; provider: string; name: string }) => string | null;
  onEvent?: (event: CouncilEvent) => void;
}

export interface AnswerReviewOptions {
  userPrompt: string;
  candidateAnswer: string;
  contextPreview?: string;
  instructionSystemPrompt?: string;
  containsLocalOnlyContext?: boolean;
  routingPolicy?: RoutingPolicy;
  reviewerModel?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  keys?: { groqKey?: string; openrouterKey?: string };
  signal?: AbortSignal;
  onBeforeFallback?: (candidate: { key: string; modelId: string; provider: string; name: string }) => string | null;
  onEvent?: (event: CouncilEvent) => void;
}

export interface AnswerReviewResult extends CouncilTurn {
  reviewerDiff: string[];
  uncertainties: string[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  latencyMs: number;
}

/**
 * Conservative turn-level provenance classifier.
 * Legacy turns whose route cannot be verified as non-local cloud are treated as local-only
 * so private offline context never leaks onto external providers.
 */
export function isTurnLocalOnly(turn: Partial<CouncilTurn> | null | undefined): boolean {
  if (!turn) return false;
  if (turn.containsLocalOnlyContext === true) return true;
  if (turn.containsLocalOnlyContext === false) return false;
  if (turn.routingPolicy === 'local_only') return true;
  if (turn.resolvedProvider === 'ollama' || isOllamaEngine(turn.engine)) return true;
  if (turn.resolvedProvider === 'groq' || turn.resolvedProvider === 'openrouter') {
    return false;
  }
  // Legacy turn missing route/provider or routed to custom/unknown endpoint: withhold external replay.
  return true;
}

/**
 * Selects bounded chronological completed turns eligible for history replay.
 * When `forExternalRoute` is true, turns carrying local-only provenance are strictly excluded.
 */
export function selectBoundedHistoryTurns(
  session: UniversalChatSession | null | undefined,
  maxTurns = 6,
  maxChars = 12_000,
  options?: { forExternalRoute?: boolean }
): { turns: CouncilTurn[]; messages: ChatMessage[]; omittedLocalCount: number } {
  if (!session || !Array.isArray(session.turns) || session.turns.length === 0) {
    return { turns: [], messages: [], omittedLocalCount: 0 };
  }

  let omittedLocalCount = 0;
  const completed = session.turns.filter((t) => {
    if (
      !t ||
      t.status !== 'completed' ||
      typeof t.userPrompt !== 'string' ||
      t.userPrompt.trim().length === 0 ||
      typeof t.masterAnswer !== 'string' ||
      t.masterAnswer.trim().length === 0
    ) {
      return false;
    }
    if (options?.forExternalRoute && isTurnLocalOnly(t)) {
      omittedLocalCount += 1;
      return false;
    }
    return true;
  });

  const recent = completed.slice(-maxTurns);
  const selectedReversed: ChatMessage[] = [];
  const selectedTurnsReversed: CouncilTurn[] = [];
  let remaining = Math.max(0, maxChars);

  const fitText = (text: string, budget: number): string => {
    if (budget <= 0) return '';
    if (text.length <= budget) return text;
    if (budget <= 3) return text.slice(0, budget);
    return `${text.slice(0, budget - 3)}...`;
  };

  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (remaining <= 0) break;
    const turn = recent[i];
    const userText = turn.userPrompt.trim();
    const assistantText = turn.masterAnswer.trim();
    const pairCost = userText.length + assistantText.length;

    if (selectedReversed.length > 0 && pairCost > remaining) {
      break;
    }

    if (pairCost <= remaining) {
      selectedReversed.push({ role: 'assistant', content: assistantText });
      selectedReversed.push({ role: 'user', content: userText });
      selectedTurnsReversed.push(turn);
      remaining -= pairCost;
    } else {
      // Single turn larger than maxChars: split remaining budget strictly without ever exceeding maxChars.
      const userBudget = Math.min(userText.length, Math.max(1, Math.floor(remaining * 0.4)));
      const cappedUser = fitText(userText, userBudget);
      const assistantBudget = Math.max(0, remaining - cappedUser.length);
      const cappedAssistant = fitText(assistantText, assistantBudget);
      if (cappedAssistant) {
        selectedReversed.push({ role: 'assistant', content: cappedAssistant });
      }
      if (cappedUser) {
        selectedReversed.push({ role: 'user', content: cappedUser });
      }
      if (cappedUser || cappedAssistant) {
        selectedTurnsReversed.push(turn);
      }
      remaining = 0;
      break;
    }
  }

  return {
    turns: selectedTurnsReversed.reverse(),
    messages: selectedReversed.reverse(),
    omittedLocalCount,
  };
}

/**
 * Builds bounded chronological chat history messages from eligible session turns.
 */
export function buildBoundedHistoryMessages(
  session: UniversalChatSession | null | undefined,
  maxTurns = 6,
  maxChars = 12_000,
  options?: { forExternalRoute?: boolean }
): ChatMessage[] {
  return selectBoundedHistoryTurns(session, maxTurns, maxChars, options).messages;
}

export interface CouncilEvent {
  phase: 'fanout' | 'critique' | 'synthesis' | 'done' | 'error' | 'delta';
  memberKey?: ModelKey;
  memberName?: string;
  text?: string;
  ok?: boolean;
}

function clampScore(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 6;
  return Math.max(0, Math.min(10, num));
}

function scoreFromText(text: string, failed: boolean): number {
  if (failed) return 0;
  let score = 7.2;
  if (text.length > 1200) score += 0.8;
  if (text.includes('```')) score += 0.4;
  if (/\b(risk|tradeoff|edge case|test|security)\b/i.test(text)) score += 0.5;
  if (/\b(I don't know|cannot|unavailable)\b/i.test(text)) score -= 1.5;
  return Math.round(clampScore(score) * 10) / 10;
}

export class CouncilEngine {
  constructor(private readonly api: FastApiManager) {}

  public async run(options: CouncilEngineOptions): Promise<CouncilTurn> {
    const started = Date.now();
    const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const history = Array.isArray(options.history) ? options.history : [];

    const baseSystemWithInstr = (rolePrompt: string): string =>
      options.instructionSystemPrompt ? `${options.instructionSystemPrompt}\n\n${rolePrompt}` : rolePrompt;

    // Strict Local-only Council path: never sends member or synthesis calls to cloud providers.
    if (options.routingPolicy === 'local_only') {
      const ollamaEngine = options.ollamaModel ? `ollama:${options.ollamaModel}` : 'ollama';
      this.emit(options, { phase: 'fanout', memberName: 'Ollama Local' });
      const draftRes = await this.api.queryModel({
        modelKey: ollamaEngine,
        messages: [...history, { role: 'user', content: options.prompt }],
        systemPrompt: baseSystemWithInstr('You are an offline engineering assistant. Answer accurately, cite provided excerpts cleanly, and note any uncertainty.'),
        routingPolicy: 'local_only',
        ollamaBaseUrl: options.ollamaBaseUrl,
        ollamaModel: options.ollamaModel,
        signal: options.signal,
      });

      if (options.signal?.aborted || draftRes.code === 'ABORTED') {
        return {
          id: turnId,
          timestamp: new Date().toISOString(),
          userPrompt: options.prompt,
          depthMode: options.depthMode,
          leadModel: 'chatgpt',
          masterAnswer: '',
          consensusScore: 0,
          quorum: '0/1',
          contributions: [],
          status: 'cancelled',
          error: 'Stopped by user.',
        };
      }

      if (!draftRes.ok) {
        return {
          id: turnId,
          timestamp: new Date().toISOString(),
          userPrompt: options.prompt,
          depthMode: options.depthMode,
          leadModel: 'chatgpt',
          masterAnswer: '',
          consensusScore: 0,
          quorum: '0/1',
          contributions: [],
          status: 'error',
          error: draftRes.error || 'Local Ollama Council run failed.',
        };
      }

      this.emit(options, { phase: 'synthesis' });
      const reviewed = await this.api.queryModel({
        modelKey: ollamaEngine,
        prompt: `Original prompt:\n${options.prompt}\n\nInitial local draft:\n${draftRes.content}\n\nReview the draft for gaps or errors and return an improved final answer in Markdown.`,
        systemPrompt: 'You are reviewing a local draft offline. Improve clarity and correctness without inventing facts.',
        routingPolicy: 'local_only',
        ollamaBaseUrl: options.ollamaBaseUrl,
        ollamaModel: options.ollamaModel,
        signal: options.signal,
        onDelta: options.onEvent ? (text) => {
          if (!options.signal?.aborted) this.emit(options, { phase: 'delta', text });
        } : undefined,
      });

      if (options.signal?.aborted || reviewed.code === 'ABORTED') {
        return {
          id: turnId,
          timestamp: new Date().toISOString(),
          userPrompt: options.prompt,
          depthMode: options.depthMode,
          leadModel: 'chatgpt',
          masterAnswer: '',
          consensusScore: 0,
          quorum: '1/1',
          contributions: [{ providerId: 'chatgpt', name: draftRes.name, response: draftRes.content, latencyMs: draftRes.latencyMs }],
          status: 'cancelled',
          error: 'Stopped by user.',
        };
      }

      const finalAnswer = reviewed.ok ? reviewed.content : draftRes.content;
      const effectiveFinishReason = reviewed.ok ? reviewed.finishReason : draftRes.finishReason;
      const effectiveOutcome: CompletionOutcome =
        (reviewed.ok ? reviewed.completionOutcome : draftRes.completionOutcome) || 'completed';
      const contributions: ModelContribution[] = [
        {
          providerId: 'chatgpt',
          name: draftRes.name,
          response: draftRes.content,
          score: scoreFromText(draftRes.content, false),
          finishReason: draftRes.finishReason,
          completionOutcome: draftRes.completionOutcome,
          latencyMs: draftRes.latencyMs,
        },
      ];
      this.emit(options, { phase: 'done', ok: true, text: finalAnswer });
      return {
        id: turnId,
        timestamp: new Date().toISOString(),
        userPrompt: options.prompt,
        depthMode: options.depthMode,
        leadModel: 'chatgpt',
        masterAnswer: finalAnswer,
        consensusScore: 86,
        quorum: '1/1',
        contributions,
        resolvedModelLabel: `${draftRes.name} (Local Review)`,
        resolvedProvider: 'ollama',
        routingPolicy: 'local_only',
        latencyMs: Date.now() - started,
        usage: reviewed.usage || draftRes.usage,
        finishReason: effectiveFinishReason,
        completionOutcome: effectiveOutcome,
        containsLocalOnlyContext: Boolean(options.containsLocalOnlyContext || options.routingPolicy === 'local_only'),
        status: 'completed',
      };
    }

    const memberKeys = this.resolveMembers(options.memberKeys, options.routingPolicy);
    const requestedLead = resolveModelKey(options.leadModelKey);
    const leadAllowed = requestedLead && isPolicyAllowed(options.routingPolicy, getModel(requestedLead).provider, getModel(requestedLead).tier);
    const leadModelKey = leadAllowed ? requestedLead : memberKeys[0] || DEFAULT_COUNCIL_MEMBERS[0];

    this.emit(options, { phase: 'fanout' });

    const memberResults = await Promise.all(
      memberKeys.map(async (key) => {
        const model = getModel(key);
        this.emit(options, { phase: 'fanout', memberKey: key, memberName: model.name });
        const result = await this.api.queryModel({
          modelKey: key,
          messages: [...history, { role: 'user', content: options.prompt }],
          systemPrompt: options.instructionSystemPrompt
            ? `${options.instructionSystemPrompt}\n\n${this.memberSystemPrompt(model.role, model.name)}`
            : this.memberSystemPrompt(model.role, model.name),
          routingPolicy: options.routingPolicy,
          responseLength: options.responseLength,
          groqKey: options.keys?.groqKey,
          openrouterKey: options.keys?.openrouterKey,
          signal: options.signal,
          onBeforeFallback: options.onBeforeFallback,
        });
        return { key, model, result };
      })
    );

    const contributions: ModelContribution[] = memberResults.map(({ key, model, result }) => {
      const failed = !result.ok;
      return {
        providerId: this.providerIdForKey(key),
        name: model.name,
        response: result.ok ? result.content : `[Unavailable: ${result.error || 'request failed'}]`,
        score: scoreFromText(result.content, failed),
        finishReason: result.finishReason,
        completionOutcome: result.completionOutcome,
        latencyMs: result.latencyMs,
      };
    });

    const successful = memberResults.filter((m) => m.result.ok);
    const failedCount = memberResults.length - successful.length;
    const anyMemberAborted = memberResults.some((m) => m.result.code === 'ABORTED');
    let quorum = `${successful.length}/${memberResults.length}`;

    if (options.signal?.aborted || anyMemberAborted) {
      return {
        id: turnId,
        timestamp: new Date().toISOString(),
        userPrompt: options.prompt,
        depthMode: options.depthMode,
        leadModel: this.providerIdForKey(leadModelKey),
        masterAnswer: '',
        consensusScore: 0,
        quorum,
        contributions,
        status: 'cancelled',
        error: 'Stopped by user.',
      };
    }

    if (successful.length === 0) {
      const error = memberResults.map((m) => m.result.error).filter(Boolean).join(' | ') || 'All council members failed.';
      return {
        id: turnId,
        timestamp: new Date().toISOString(),
        userPrompt: options.prompt,
        depthMode: options.depthMode,
        leadModel: this.providerIdForKey(leadModelKey),
        masterAnswer: '',
        consensusScore: 0,
        quorum: '0/0',
        contributions,
        status: 'error',
        error,
      };
    }

    let critiqueText = '';
    if (options.depthMode === 'deep' && successful.length > 1) {
      if (options.signal?.aborted) {
        return {
          id: turnId,
          timestamp: new Date().toISOString(),
          userPrompt: options.prompt,
          depthMode: options.depthMode,
          leadModel: this.providerIdForKey(leadModelKey),
          masterAnswer: '',
          consensusScore: 0,
          quorum,
          contributions,
          status: 'cancelled',
          error: 'Stopped by user.',
        };
      }
      this.emit(options, { phase: 'critique' });
      critiqueText = await this.runCritique(options, memberResults, contributions);
    }

    if (options.signal?.aborted) {
      return {
        id: turnId,
        timestamp: new Date().toISOString(),
        userPrompt: options.prompt,
        depthMode: options.depthMode,
        leadModel: this.providerIdForKey(leadModelKey),
        masterAnswer: '',
        consensusScore: 0,
        quorum,
        contributions,
        status: 'cancelled',
        error: 'Stopped by user.',
      };
    }

    this.emit(options, { phase: 'synthesis' });
    const synthesis = await this.synthesize(options, leadModelKey, memberResults, critiqueText);

    if (options.signal?.aborted || synthesis.code === 'ABORTED') {
      return {
        id: turnId,
        timestamp: new Date().toISOString(),
        userPrompt: options.prompt,
        depthMode: options.depthMode,
        leadModel: this.providerIdForKey(leadModelKey),
        masterAnswer: '',
        consensusScore: 0,
        quorum,
        contributions,
        status: 'cancelled',
        error: 'Stopped by user.',
      };
    }

    const degraded = failedCount > 0 || !synthesis.ok;
    const fallbackBest = synthesis.ok ? null : this.fallbackSynthesisMember(memberResults);
    const masterAnswer = synthesis.ok
      ? synthesis.content
      : this.fallbackSynthesis(memberResults);
    const completionOutcome: CompletionOutcome = synthesis.ok
      ? synthesis.completionOutcome || 'completed'
      : fallbackBest?.result.completionOutcome || 'completed';
    const finishReason = synthesis.ok ? synthesis.finishReason : fallbackBest?.result.finishReason;

    const consensusScore = this.computeConsensusScore(contributions, successful.length, memberResults.length, degraded);
    if (degraded) quorum = `${successful.length}/${memberResults.length} (degraded)`;

    const totalUsage = memberResults.reduce(
      (acc, m) => {
        if (m.result.usage) {
          acc.promptTokens += m.result.usage.promptTokens || 0;
          acc.completionTokens += m.result.usage.completionTokens || 0;
          acc.totalTokens += m.result.usage.totalTokens || 0;
        }
        return acc;
      },
      {
        promptTokens: synthesis.usage?.promptTokens || 0,
        completionTokens: synthesis.usage?.completionTokens || 0,
        totalTokens: synthesis.usage?.totalTokens || 0,
      }
    );

    this.emit(options, { phase: 'done', ok: true, text: masterAnswer });

    return {
      id: turnId,
      timestamp: new Date().toISOString(),
      userPrompt: options.prompt,
      depthMode: options.depthMode,
      leadModel: this.providerIdForKey(leadModelKey),
      masterAnswer,
      consensusScore,
      quorum,
      contributions,
      latencyMs: Date.now() - started,
      usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
      routingPolicy: options.routingPolicy,
      responseLength: options.responseLength,
      finishReason,
      completionOutcome,
      containsLocalOnlyContext: Boolean(options.containsLocalOnlyContext),
      status: 'completed',
      error: degraded && !synthesis.ok ? synthesis.error : undefined,
    };
  }

  /**
   * Targeted "Review this answer" flow for verifying and tightening an existing single-model response.
   * Returns structured reviewerDiff[] (what changed) and uncertainties[] alongside the refined answer.
   */
  public async reviewAnswer(options: AnswerReviewOptions): Promise<AnswerReviewResult> {
    const started = Date.now();
    const turnId = `review-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    let targetKey: string = 'nemotron-ultra';
    if (options.routingPolicy === 'local_only' || isOllamaEngine(options.reviewerModel)) {
      const tag = extractOllamaModelTag(options.reviewerModel) || options.ollamaModel;
      targetKey = tag ? `ollama:${tag}` : 'ollama';
    } else if (options.reviewerModel) {
      const resolved = resolveModelKey(options.reviewerModel);
      if (resolved && isPolicyAllowed(options.routingPolicy, getModel(resolved).provider, getModel(resolved).tier)) {
        targetKey = resolved;
      }
    } else {
      const allowed = this.resolveMembers(['nemotron-ultra', 'gpt-oss-120b', 'gemma-31b'], options.routingPolicy);
      targetKey = allowed[0] || 'gpt-oss-120b';
    }

    this.emit(options, { phase: 'critique', memberName: targetKey });

    const contextBlock = options.contextPreview
      ? `\n\nWorkspace excerpts supplied for this task:\n${options.contextPreview.slice(0, 6000)}`
      : '';

    const reviewPrompt = [
      `User question:\n${options.userPrompt}`,
      '',
      `Candidate answer to verify:\n${options.candidateAnswer}`,
      contextBlock,
      '',
      'Return your review in three exact Markdown sections:',
      '## Revised Answer',
      '<improved, verified answer preserving all correct details>',
      '',
      '## What Reviewer Changed',
      '- <concise bullet list of factual fixes, security/edge-case corrections, or refinements; say "No substantive errors found" if unchanged>',
      '',
      '## Remaining Uncertainties',
      '- <concise bullet list of unverified assumptions, missing runtime evidence, or open risks>',
    ].filter(Boolean).join('\n');

    this.emit(options, { phase: 'synthesis' });
    const res = await this.api.queryModel({
      modelKey: targetKey,
      prompt: reviewPrompt,
      systemPrompt: options.instructionSystemPrompt
        ? `${options.instructionSystemPrompt}\n\nYou are a careful technical peer reviewer. Verify claims strictly against the provided excerpts, call out uncertainties honestly, and return clean Markdown.`
        : 'You are a careful technical peer reviewer. Verify claims strictly against the provided excerpts, call out uncertainties honestly, and return clean Markdown.',
      routingPolicy: options.routingPolicy,
      groqKey: options.keys?.groqKey,
      openrouterKey: options.keys?.openrouterKey,
      ollamaBaseUrl: options.ollamaBaseUrl,
      ollamaModel: options.ollamaModel,
      signal: options.signal,
      onBeforeFallback: options.onBeforeFallback,
      onDelta: options.onEvent ? (text) => {
        if (!options.signal?.aborted) this.emit(options, { phase: 'delta', text });
      } : undefined,
    });

    const latencyMs = Date.now() - started;
    if (options.signal?.aborted || res.code === 'ABORTED') {
      return {
        id: turnId,
        timestamp: new Date().toISOString(),
        userPrompt: options.userPrompt,
        depthMode: 'deep',
        leadModel: 'deepseek',
        masterAnswer: '',
        consensusScore: 0,
        quorum: '0/1',
        contributions: [],
        reviewerDiff: [],
        uncertainties: [],
        latencyMs,
        status: 'cancelled',
        error: 'Stopped by user.',
      };
    }

    if (!res.ok) {
      return {
        id: turnId,
        timestamp: new Date().toISOString(),
        userPrompt: options.userPrompt,
        depthMode: 'deep',
        leadModel: 'deepseek',
        masterAnswer: '',
        consensusScore: 0,
        quorum: '0/1',
        contributions: [],
        reviewerDiff: [],
        uncertainties: [],
        latencyMs,
        status: 'error',
        error: res.error || 'Answer review failed.',
      } as AnswerReviewResult;
    }

    const parsed = parseReviewSections(res.content);
    this.emit(options, { phase: 'done', ok: true, text: parsed.revisedAnswer });

    return {
      id: turnId,
      timestamp: new Date().toISOString(),
      userPrompt: options.userPrompt,
      depthMode: 'deep',
      leadModel: 'deepseek',
      masterAnswer: parsed.revisedAnswer,
      consensusScore: 90,
      quorum: '1/1 Review',
      contributions: [
        {
          providerId: 'deepseek',
          name: `${res.name} (Reviewer)`,
          response: res.content,
          critique: parsed.reviewerDiff.join('; '),
          score: 9.0,
          finishReason: res.finishReason,
          completionOutcome: res.completionOutcome,
          latencyMs: res.latencyMs,
        },
      ],
      resolvedModelLabel: `${res.name} (Review)`,
      resolvedProvider: res.provider,
      routingPolicy: options.routingPolicy,
      reviewerDiff: parsed.reviewerDiff,
      uncertainties: parsed.uncertainties,
      usage: res.usage,
      finishReason: res.finishReason,
      completionOutcome: res.completionOutcome || 'completed',
      containsLocalOnlyContext: Boolean(options.containsLocalOnlyContext || options.routingPolicy === 'local_only'),
      latencyMs,
      status: 'completed',
    };
  }

  private resolveMembers(memberKeys?: Array<string | null | undefined>, policy?: RoutingPolicy): ModelKey[] {
    const requested = (memberKeys || [])
      .map((value) => resolveModelKey(value || undefined))
      .filter((value): value is ModelKey => Boolean(value));

    const candidates = (requested.length > 0 ? requested : DEFAULT_COUNCIL_MEMBERS).filter((key) =>
      isPolicyAllowed(policy, getModel(key).provider, getModel(key).tier)
    );
    const deduped: ModelKey[] = [];
    for (const key of candidates) {
      if (!deduped.includes(key)) deduped.push(key);
      if (deduped.length >= 4) break;
    }
    if (deduped.length > 0) return deduped;
    return DEFAULT_COUNCIL_MEMBERS.filter((key) =>
      isPolicyAllowed(policy, getModel(key).provider, getModel(key).tier)
    );
  }

  private async runCritique(
    options: CouncilEngineOptions,
    memberResults: Array<{ key: ModelKey; model: ReturnType<typeof getModel>; result: any }>,
    contributions: ModelContribution[]
  ): Promise<string> {
    const reviewer = getModel(DEEP_COUNCIL_REVIEWER);
    if (!isPolicyAllowed(options.routingPolicy, reviewer.provider, reviewer.tier)) {
      return '';
    }
    const digest = memberResults
      .filter((m) => m.result.ok)
      .map((m, i) => `Member ${i + 1} (${m.model.shortName}):\n${m.result.content.slice(0, 1800)}`)
      .join('\n\n---\n\n');

    const critique = await this.api.queryModel({
      modelKey: reviewer.key,
      prompt: `User prompt:\n${options.prompt}\n\nDraft answers:\n${digest}\n\nReturn a compact critique: major disagreements, missing risks, and which draft is strongest.`,
      systemPrompt: options.instructionSystemPrompt
        ? `${options.instructionSystemPrompt}\n\nYou are a blind reviewer. Be concise, specific, and critical. Do not invent facts.`
        : 'You are a blind reviewer. Be concise, specific, and critical. Do not invent facts.',
      routingPolicy: options.routingPolicy,
      groqKey: options.keys?.groqKey,
      openrouterKey: options.keys?.openrouterKey,
      signal: options.signal,
      onBeforeFallback: options.onBeforeFallback,
    });

    if (critique.ok) {
      const idx = contributions.findIndex((c) => c.name === getModel(DEEP_COUNCIL_REVIEWER).name);
      if (idx >= 0) contributions[idx].critique = critique.content.slice(0, 400);
      return critique.content;
    }
    return '';
  }

  private async synthesize(
    options: CouncilEngineOptions,
    leadModelKey: ModelKey,
    memberResults: Array<{ key: ModelKey; model: ReturnType<typeof getModel>; result: any }>,
    critiqueText: string
  ) {
    const digest = memberResults
      .map((m) => {
        const body = m.result.ok ? m.result.content : `[FAILED: ${m.result.error || 'unavailable'}]`;
        return `### ${m.model.name}\n${body}`;
      })
      .join('\n\n');

    const historyDigest = Array.isArray(options.history) && options.history.length > 0
      ? `Prior conversation context (most recent turns):\n${options.history
          .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 800)}`)
          .join('\n')}\n\n`
      : '';

    const prompt = [
      historyDigest ? historyDigest.trimEnd() : '',
      `User prompt:\n${options.prompt}`,
      '',
      'Council member outputs:',
      digest,
      critiqueText ? `\nBlind critique:\n${critiqueText}` : '',
      '',
      'Write the final answer for the user. Resolve conflicts, keep correct details, call out uncertainty, and do not mention internal model IDs unless useful. Use markdown.',
    ].filter(Boolean).join('\n');

    return this.api.queryModel({
      modelKey: leadModelKey,
      prompt,
      systemPrompt: options.instructionSystemPrompt
        ? `${options.instructionSystemPrompt}\n\nYou are the OmniFree Council synthesizer. Produce one accurate, actionable answer. Prefer correctness over verbosity. If members disagree, explain the tradeoff briefly.`
        : 'You are the OmniFree Council synthesizer. Produce one accurate, actionable answer. Prefer correctness over verbosity. If members disagree, explain the tradeoff briefly.',
      routingPolicy: options.routingPolicy,
      responseLength: options.responseLength,
      groqKey: options.keys?.groqKey,
      openrouterKey: options.keys?.openrouterKey,
      signal: options.signal,
      onBeforeFallback: options.onBeforeFallback,
      onDelta: options.onEvent ? (text) => {
        if (!options.signal?.aborted) this.emit(options, { phase: 'delta', text });
      } : undefined,
    });
  }

  private fallbackSynthesisMember(memberResults: Array<{ model: ReturnType<typeof getModel>; result: any }>) {
    return memberResults
      .filter((m) => m.result.ok)
      .sort((a, b) => (b.result.content?.length || 0) - (a.result.content?.length || 0))[0];
  }

  private fallbackSynthesis(memberResults: Array<{ model: ReturnType<typeof getModel>; result: any }>): string {
    const best = this.fallbackSynthesisMember(memberResults);
    if (!best) return 'All council members failed. Check API keys and model availability in Settings → Model APIs.';
    return `## Best Available Answer (Degraded Synthesis)\n\n${best.result.content}\n\n---\n_Source: ${best.model.name}. Synthesis was unavailable, so OmniFree returned the strongest member response._`;
  }

  private computeConsensusScore(
    contributions: ModelContribution[],
    successCount: number,
    total: number,
    degraded: boolean
  ): number {
    const scores = contributions.map((c) => c.score || 0).filter((s) => s > 0);
    const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    const quorumRatio = total > 0 ? successCount / total : 0;
    let score = avg * 10 * (0.6 + 0.4 * quorumRatio);
    if (degraded) score -= 8;
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  private memberSystemPrompt(role: string, name: string): string {
    return `You are ${name} serving as the ${role} in the OmniFree Council. Be specific, factual, and useful. If uncertain, say what is uncertain. Use markdown when helpful.`;
  }

  private providerIdForKey(key: ModelKey): CouncilTurn['leadModel'] {
    const role = getModel(key).role;
    if (role === 'architect') return 'chatgpt';
    if (role === 'implementation') return 'gemini';
    if (role === 'auditor') return 'deepseek';
    return 'claude';
  }

  private emit(options: { onEvent?: (event: CouncilEvent) => void }, event: CouncilEvent): void {
    options.onEvent?.(event);
  }
}

function parseReviewSections(raw: string): {
  revisedAnswer: string;
  reviewerDiff: string[];
  uncertainties: string[];
} {
  const normalized = String(raw || '').replace(/\r\n/g, '\n').trim();
  const extractSection = (headingPattern: RegExp): string => {
    const match = headingPattern.exec(normalized);
    if (!match) return '';
    const start = match.index + match[0].length;
    const rest = normalized.slice(start);
    const nextHeading = rest.search(/\n##\s+/);
    return (nextHeading === -1 ? rest : rest.slice(0, nextHeading)).trim();
  };

  const toBullets = (section: string): string[] =>
    section
      .split('\n')
      .map((line) => line.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 8);

  const revisedRaw = extractSection(/(?:^|\n)##\s*Revised Answer\s*\n?/i);
  const changedRaw = extractSection(/(?:^|\n)##\s*What Reviewer Changed\s*\n?/i);
  const uncertaintyRaw = extractSection(/(?:^|\n)##\s*Remaining Uncertainties\s*\n?/i);

  return {
    revisedAnswer: revisedRaw || normalized,
    reviewerDiff: toBullets(changedRaw),
    uncertainties: toBullets(uncertaintyRaw),
  };
}
