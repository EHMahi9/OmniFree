import { createHash } from 'crypto';
import {
  DEFAULT_COUNCIL_MEMBERS,
  getFallbackChain,
  getModel,
  isCustomEngine,
  isLoopbackOllamaUrl,
  isOllamaEngine,
  isPolicyAllowed,
  resolveModelKey,
  type ModelKey,
} from '../../shared/models';
import { buildContinuationPrompt, normalizeFenceContinuation } from '../../shared/markdown';
import type {
  CompletionOutcome,
  ConsensusDepthMode,
  CouncilTurn,
  MemoryMatchPreview,
  OmniEngine,
  OmniQueryParams,
  OmniQueryResult,
  ProviderId,
  ResponseLengthMode,
  RoutingPolicy,
  RuntimeProvider,
  UniversalChatSession,
  WorkspaceCitation,
  WorkspaceContextPreviewResult,
} from '../../shared/types';
import type { FastApiManager } from '../providers/api-manager';
import {
  isTurnLocalOnly,
  selectBoundedHistoryTurns,
  type CouncilEngine,
  type CouncilEvent,
} from '../consensus/council-engine';
import type { SessionManager } from '../sessions/session-manager';
import { normalizeProjectRoot, type ProjectIndexService } from '../workspace/project-index';
import type { MemorySelectionResult, MemoryStore } from './memory-store';

export interface DestinationDescriptor {
  trustClass: 'loopback_local' | 'external';
  isExternal: boolean;
  destinationKey: string;
  summary: string;
  fallbackDestinations: string[];
}

export function classifyDestination(options: {
  engine: OmniEngine | string;
  routingPolicy: RoutingPolicy;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  customBaseUrl?: string;
  customModelId?: string;
  memberKeys?: ModelKey[];
}): DestinationDescriptor {
  const { engine, routingPolicy } = options;

  if (isOllamaEngine(engine)) {
    const tag = engine.startsWith('ollama:') ? engine.slice('ollama:'.length).trim() : (options.ollamaModel || 'auto');
    const loopback = isLoopbackOllamaUrl(options.ollamaBaseUrl);
    return {
      trustClass: loopback ? 'loopback_local' : 'external',
      isExternal: !loopback,
      destinationKey: `${loopback ? 'ollama_loopback' : `ollama_remote:${options.ollamaBaseUrl || ''}`}:${tag}`,
      summary: loopback ? `Loopback Local · Ollama ${tag}` : `External Remote · Ollama (${options.ollamaBaseUrl || 'remote'}) ${tag}`,
      fallbackDestinations: [],
    };
  }

  if (isCustomEngine(engine)) {
    const modelId = engine.startsWith('custom:') ? engine.slice('custom:'.length).trim() : (options.customModelId || 'custom');
    const baseUrl = (options.customBaseUrl || '').trim();
    const loopback = isLoopbackOllamaUrl(baseUrl);
    return {
      trustClass: loopback ? 'loopback_local' : 'external',
      isExternal: !loopback,
      destinationKey: `${loopback ? 'custom_loopback' : `custom_remote:${baseUrl}`}:${modelId}`,
      summary: loopback ? `Loopback Local · Custom ${modelId}` : `External Remote · Custom (${baseUrl || 'remote'}) ${modelId}`,
      fallbackDestinations: [],
    };
  }

  if (engine === 'council_pro') {
    if (routingPolicy === 'local_only') {
      const loopback = isLoopbackOllamaUrl(options.ollamaBaseUrl);
      const tag = options.ollamaModel || 'auto';
      return {
        trustClass: loopback ? 'loopback_local' : 'external',
        isExternal: !loopback,
        destinationKey: `${loopback ? 'council_local_loopback' : `council_local_remote:${options.ollamaBaseUrl || ''}`}:${tag}`,
        summary: loopback ? `Loopback Local Council · Ollama ${tag}` : `External Remote · Ollama ${tag}`,
        fallbackDestinations: [],
      };
    }
    const rawMembers = options.memberKeys && options.memberKeys.length > 0 ? options.memberKeys : DEFAULT_COUNCIL_MEMBERS;
    const resolvedMembers = rawMembers
      .map((m) => resolveModelKey(m))
      .filter((k): k is ModelKey => Boolean(k));
    const members = resolvedMembers.length > 0 ? resolvedMembers : DEFAULT_COUNCIL_MEMBERS;
    return {
      trustClass: 'external',
      isExternal: true,
      destinationKey: `council:${members.join('+')}`,
      summary: `External Council · ${members.map((m) => getModel(m).shortName).join(' + ')}`,
      fallbackDestinations: members.map((m) => `${getModel(m).provider}:${getModel(m).modelId}`),
    };
  }

  const resolved = resolveModelKey(engine);
  if (resolved) {
    const model = getModel(resolved);
    const fallbacks = getFallbackChain(resolved)
      .filter((k) => isPolicyAllowed(routingPolicy, getModel(k).provider, getModel(k).tier))
      .map((k) => `${getModel(k).provider}:${getModel(k).modelId}`);
    return {
      trustClass: 'external',
      isExternal: true,
      destinationKey: `${model.provider}:${model.modelId}`,
      summary: `External Cloud · ${model.name}`,
      fallbackDestinations: fallbacks,
    };
  }

  return {
    trustClass: 'external',
    isExternal: true,
    destinationKey: `unknown:${String(engine)}`,
    summary: `External Route · ${String(engine)}`,
    fallbackDestinations: [],
  };
}

export interface PreparedOutboundRequest {
  blockedCode?: 'LOCAL_CONTEXT_REQUIRED' | 'TARGET_NOT_FOUND' | 'EMPTY_PROMPT';
  blockedError?: string;
  destination: DestinationDescriptor;
  session: UniversalChatSession | null;
  sessionProjectPath?: string;
  activeProjectPath?: string;
  isLegacyUnassigned: boolean;
  projectMismatch: boolean;
  targetTurn?: CouncilTurn;
  continuationOpenFenceLang: string | null;
  historyTurns: CouncilTurn[];
  historyMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  citations: WorkspaceCitation[];
  excludedPaths: string[];
  memorySelection: MemorySelectionResult;
  instructionSystemPrompt: string;
  effectiveUserPrompt: string;
  containsLocalOnlyContext: boolean;
  previewFingerprint: string;
}

export function prepareOutboundRequest(deps: {
  sessionManager: SessionManager;
  projectIndex: ProjectIndexService;
  memoryStore: MemoryStore;
}, params: {
  query: string;
  sessionId?: string;
  engine: OmniEngine | string;
  routingPolicy: RoutingPolicy;
  responseLength?: ResponseLengthMode;
  attachments?: string[];
  includeProjectSearch?: boolean;
  disableMemory?: boolean;
  memoryEnabledSetting: boolean;
  continueFromTurnId?: string;
  reviewTurnId?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  customBaseUrl?: string;
  customModelId?: string;
  memberKeys?: ModelKey[];
}): PreparedOutboundRequest {
  const { sessionManager, projectIndex, memoryStore } = deps;
  const session = params.sessionId ? sessionManager.getSession(params.sessionId) : null;
  const activeProjectPath = normalizeProjectRoot(projectIndex.getSummary()?.rootPath);
  const sessionProjectPath = normalizeProjectRoot(session?.projectPath);

  const isLegacyUnassigned = Boolean(session && !sessionProjectPath);
  const projectMismatch = Boolean(session && sessionProjectPath && activeProjectPath && sessionProjectPath !== activeProjectPath);
  const allowAutomaticWorkspace = Boolean(activeProjectPath && !isLegacyUnassigned && !projectMismatch);

  const destination = classifyDestination({
    engine: params.engine,
    routingPolicy: params.routingPolicy,
    ollamaBaseUrl: params.ollamaBaseUrl,
    ollamaModel: params.ollamaModel,
    customBaseUrl: params.customBaseUrl,
    customModelId: params.customModelId,
    memberKeys: params.memberKeys,
  });

  // Target resolution for Continue or Peer Review
  let targetTurn: CouncilTurn | undefined;
  let historySourceSession: UniversalChatSession | null = session;
  let continuationOpenFenceLang: string | null = null;
  let basePrompt = String(params.query || '').trim();

  const targetId = params.continueFromTurnId || params.reviewTurnId;
  if (targetId) {
    const targetIdx = session?.turns.findIndex((t) => t.id === targetId) ?? -1;
    if (!session || targetIdx === -1) {
      return {
        blockedCode: 'TARGET_NOT_FOUND',
        blockedError: 'Target response turn could not be found in this session.',
        destination,
        session,
        sessionProjectPath,
        activeProjectPath,
        isLegacyUnassigned,
        projectMismatch,
        continuationOpenFenceLang: null,
        historyTurns: [],
        historyMessages: [],
        citations: [],
        excludedPaths: [],
        memorySelection: memoryStore.selectForPrompt({
          query: '',
          externalDestination: destination.isExternal,
          activeProjectPath: undefined,
          memoryEnabled: false,
        }),
        instructionSystemPrompt: '',
        effectiveUserPrompt: '',
        containsLocalOnlyContext: false,
        previewFingerprint: '',
      };
    }
    targetTurn = session.turns[targetIdx];
    if (isTurnLocalOnly(targetTurn) && destination.isExternal) {
      return {
        blockedCode: 'LOCAL_CONTEXT_REQUIRED',
        blockedError:
          'This response contains local-only context and cannot be continued or reviewed on an external route. Select a local Ollama or local custom endpoint to proceed.',
        destination,
        session,
        sessionProjectPath,
        activeProjectPath,
        isLegacyUnassigned,
        projectMismatch,
        targetTurn,
        continuationOpenFenceLang: null,
        historyTurns: [],
        historyMessages: [],
        citations: [],
        excludedPaths: [],
        memorySelection: memoryStore.selectForPrompt({
          query: '',
          externalDestination: true,
          activeProjectPath: undefined,
          memoryEnabled: false,
        }),
        instructionSystemPrompt: '',
        effectiveUserPrompt: '',
        containsLocalOnlyContext: true,
        previewFingerprint: '',
      };
    }
    if (params.continueFromTurnId) {
      const built = buildContinuationPrompt(targetTurn.userPrompt, targetTurn.masterAnswer);
      basePrompt = built.prompt;
      continuationOpenFenceLang = built.openFenceLang;
      historySourceSession = {
        ...session,
        turns: session.turns.slice(0, targetIdx),
      };
    }
  }

  // History filtering (never replay turns with local-only provenance to external routes)
  const historySel = params.reviewTurnId
    ? { turns: [], messages: [], omittedLocalCount: 0 }
    : selectBoundedHistoryTurns(historySourceSession, 6, 12_000, {
        forExternalRoute: destination.isExternal,
      });

  // Workspace context (omitted on unassigned old chats or mismatched projects)
  const effectiveIncludeProjectSearch = Boolean(
    !params.reviewTurnId &&
    allowAutomaticWorkspace &&
    params.includeProjectSearch !== false
  );
  const workspaceBundle = params.reviewTurnId
    ? { citations: [], contextPreview: '', promptPrefix: '', excludedPaths: [] }
    : projectIndex.buildContextBundle({
        query: basePrompt,
        attachments: params.attachments,
        includeProjectSearch: effectiveIncludeProjectSearch,
      });

  // Eligible memory + custom instructions
  const memorySelection = memoryStore.selectForPrompt({
    query: basePrompt,
    externalDestination: destination.isExternal,
    activeProjectPath: allowAutomaticWorkspace ? activeProjectPath : undefined,
    memoryEnabled: Boolean(params.memoryEnabledSetting && !params.disableMemory),
  });

  // Assemble user reference context cleanly (kept strictly separate from system instructions)
  const promptParts = [
    memorySelection.referenceContextBlock,
    workspaceBundle.promptPrefix,
    workspaceBundle.promptPrefix || memorySelection.referenceContextBlock
      ? `User request:\n${basePrompt}`
      : basePrompt,
  ].filter(Boolean);
  const effectiveUserPrompt = promptParts.join('\n\n');

  // Transitive local-only provenance from ALL actual request inputs
  const containsLocalOnlyContext = Boolean(
    memorySelection.containsLocalOnlyContext ||
    workspaceBundle.citations.length > 0 ||
    historySel.turns.some((t) => isTurnLocalOnly(t)) ||
    (targetTurn && isTurnLocalOnly(targetTurn))
  );

  // Deterministic preview fingerprint tied to exact destination + included payload
  const hash = createHash('sha256');
  hash.update(
    JSON.stringify({
      destinationKey: destination.destinationKey,
      isExternal: destination.isExternal,
      trustClass: destination.trustClass,
      responseLength: params.responseLength || 'standard',
      historyTurnIds: historySel.turns.map((t) => t.id),
      citations: workspaceBundle.citations.map((c) => [c.relativePath, c.startLine, c.endLine]),
      instructionSystemPrompt: memorySelection.instructionSystemPrompt,
      referenceContextBlock: memorySelection.referenceContextBlock,
      memoryIds: memorySelection.usedMemories.map((m) => m.id),
      targetTurnId: targetId || '',
      sessionProjectPath: sessionProjectPath || '',
      activeProjectPath: allowAutomaticWorkspace ? activeProjectPath || '' : '',
      projectMismatch,
      isLegacyUnassigned,
      basePrompt,
    })
  );
  const previewFingerprint = hash.digest('hex').slice(0, 24);

  return {
    destination,
    session,
    sessionProjectPath,
    activeProjectPath,
    isLegacyUnassigned,
    projectMismatch,
    targetTurn,
    continuationOpenFenceLang,
    historyTurns: historySel.turns,
    historyMessages: historySel.messages,
    citations: workspaceBundle.citations,
    excludedPaths: workspaceBundle.excludedPaths,
    memorySelection,
    instructionSystemPrompt: memorySelection.instructionSystemPrompt,
    effectiveUserPrompt,
    containsLocalOnlyContext,
    previewFingerprint,
  };
}

export function buildPreviewResult(
  prepared: PreparedOutboundRequest,
  memoryEnabled: boolean,
  totalProjectFiles?: number
): WorkspaceContextPreviewResult {
  const projectNote = prepared.activeProjectPath ? prepared.activeProjectPath : '';
  const workspaceActive = !prepared.projectMismatch && !prepared.isLegacyUnassigned && Boolean(projectNote);
  return {
    rootPath: workspaceActive ? projectNote : '',
    totalIndexedFiles: workspaceActive ? (totalProjectFiles ?? prepared.citations.length) : 0,
    citations: prepared.citations,
    contextPreview: prepared.citations.map((c) => `[${c.relativePath}:${c.startLine}-${c.endLine}]\n${c.snippet}`).join('\n\n---\n\n'),
    excludedPaths: prepared.excludedPaths,
    usedMemories: prepared.memorySelection.usedMemories,
    customInstructionsActive: prepared.memorySelection.customInstructionsActive,
    customInstructionsVisibility: prepared.memorySelection.customInstructionsVisibility,
    memoryEnabled,
    destinationSummary: prepared.destination.summary,
    isExternalDestination: prepared.destination.isExternal,
    fallbackDestinations: prepared.destination.fallbackDestinations,
    historyTurnsIncluded: prepared.historyTurns.length,
    containsLocalOnlyContext: prepared.containsLocalOnlyContext,
    sessionProjectPath: prepared.sessionProjectPath,
    projectMismatch: prepared.projectMismatch,
    previewFingerprint: prepared.previewFingerprint,
  };
}

export interface QueryRunnerRuntime {
  sessionManager: SessionManager;
  projectIndex: ProjectIndexService;
  memoryStore: MemoryStore;
  fastApiManager: FastApiManager;
  councilEngine: CouncilEngine;
  settings: {
    routingPolicy: RoutingPolicy;
    ollamaBaseUrl: string;
    ollamaModel: string;
    customBaseUrl?: string;
    customModelId?: string;
    customIsPaid?: boolean;
    defaultDepthMode: ConsensusDepthMode;
    defaultLeadModel: ProviderId;
    memoryEnabled: boolean;
  };
  keys: {
    groqKey: string;
    openrouterKey: string;
    customKey: string;
  };
  memberKeys?: ModelKey[];
  leadModelForCouncil?: string;
  signal?: AbortSignal;
  onEmit?: (event: any) => void;
  onLog?: (msg: string) => void;
}

export async function runPreparedQuery(
  runtime: QueryRunnerRuntime,
  params: OmniQueryParams
): Promise<OmniQueryResult> {
  const queryId = params.queryId || `query-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const routingPolicy: RoutingPolicy = params.routingPolicy || runtime.settings.routingPolicy || 'free_cloud';
  const isCouncil = params.engine === 'council_pro';
  const depthMode = params.depthMode || runtime.settings.defaultDepthMode;
  const prompt = (typeof params.prompt === 'string' && params.prompt.trim())
    ? params.prompt.trim()
    : (params.continueFromTurnId ? 'Continue generating from previous cutoff' : '');

  if (!params.continueFromTurnId && !prompt) {
    return { ok: false, error: 'Empty prompt.', queryId, sessionId: params.sessionId };
  }

  const prepared = prepareOutboundRequest(
    {
      sessionManager: runtime.sessionManager,
      projectIndex: runtime.projectIndex,
      memoryStore: runtime.memoryStore,
    },
    {
      query: prompt,
      sessionId: params.sessionId,
      engine: params.engine,
      routingPolicy,
      responseLength: params.responseLength,
      attachments: params.attachments,
      includeProjectSearch: params.includeProjectSearch,
      disableMemory: params.disableMemory,
      memoryEnabledSetting: runtime.settings.memoryEnabled,
      continueFromTurnId: params.continueFromTurnId,
      ollamaBaseUrl: runtime.settings.ollamaBaseUrl,
      ollamaModel: runtime.settings.ollamaModel,
      customBaseUrl: runtime.settings.customBaseUrl,
      customModelId: runtime.settings.customModelId,
      memberKeys: runtime.memberKeys,
    }
  );

  if (prepared.blockedCode) {
    return {
      ok: false,
      error: prepared.blockedError || 'Request blocked.',
      code: prepared.blockedCode,
      containsLocalOnlyContext: prepared.containsLocalOnlyContext,
      queryId,
      sessionId: params.sessionId,
    };
  }

  // Verify preview fingerprint if user reviewed a preview before sending
  if (params.previewFingerprint && params.previewFingerprint !== prepared.previewFingerprint) {
    return {
      ok: false,
      previewStale: true,
      code: 'PREVIEW_STALE',
      error: 'Destination, workspace, history, or saved memories changed since preview. Refresh preview before sending.',
      queryId,
      sessionId: params.sessionId,
    };
  }

  const onBeforeFallback = params.previewFingerprint && !params.allowUnreviewedFallback
    ? (candidate: { key: string; modelId: string; provider: string; name: string }): string | null => {
        const candidateDestKey = `${candidate.provider}:${candidate.modelId}`;
        if (candidateDestKey !== prepared.destination.destinationKey) {
          return `PREVIEW_STALE: Fallback destination "${candidate.name}" was not reviewed in Preview Outbound Context.`;
        }
        return null;
      }
    : undefined;

  if (prepared.excludedPaths.length > 0) {
    runtime.onLog?.(`[Workspace Privacy] Excluded paths: ${prepared.excludedPaths.join(', ')}\n`);
  }
  if (prepared.citations.length > 0) {
    runtime.onEmit?.({ phase: 'citations', citations: prepared.citations, ok: true });
  }

  const usedMemories: MemoryMatchPreview[] = prepared.memorySelection.usedMemories;
  const continuationOfTurnId = prepared.targetTurn?.id;
  const turnProjectPath = prepared.sessionProjectPath;
  let streamedSoFar = '';

  if (isCouncil) {
    const turn = await runtime.councilEngine.run({
      prompt: prepared.effectiveUserPrompt,
      history: prepared.historyMessages,
      instructionSystemPrompt: prepared.instructionSystemPrompt || undefined,
      containsLocalOnlyContext: prepared.containsLocalOnlyContext,
      depthMode,
      responseLength: params.responseLength,
      leadModelKey: runtime.leadModelForCouncil || (params.leadModel as string) || runtime.settings.defaultLeadModel,
      memberKeys: runtime.memberKeys,
      sessionId: params.sessionId,
      routingPolicy,
      ollamaBaseUrl: runtime.settings.ollamaBaseUrl,
      ollamaModel: runtime.settings.ollamaModel,
      keys: {
        groqKey: runtime.keys.groqKey,
        openrouterKey: runtime.keys.openrouterKey,
      },
      signal: runtime.signal,
      onBeforeFallback,
      onEvent: (event: CouncilEvent) => {
        if (event.phase === 'delta' && event.text) streamedSoFar += event.text;
        runtime.onEmit?.(event);
      },
    });

    const transitiveLocal = Boolean(prepared.containsLocalOnlyContext || turn.containsLocalOnlyContext);

    if (turn.status === 'cancelled' || runtime.signal?.aborted) {
      const partial = (turn.masterAnswer || streamedSoFar).trimEnd();
      if (params.sessionId) {
        runtime.sessionManager.appendTurn(params.sessionId, {
          ...turn,
          id: `turn-${queryId}`,
          runId: queryId,
          sessionId: params.sessionId,
          projectPath: turnProjectPath,
          userPrompt: prompt,
          engine: 'council_pro',
          routingPolicy,
          responseLength: params.responseLength,
          continuationOfTurnId,
          usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
          containsLocalOnlyContext: transitiveLocal,
          masterAnswer: partial,
          completionOutcome: 'stopped',
          status: 'stopped',
        });
      }
      return {
        ok: false,
        cancelled: true,
        response: partial || undefined,
        completionOutcome: 'stopped',
        continuationOfTurnId,
        usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
        containsLocalOnlyContext: transitiveLocal,
        error: turn.error || 'Query stopped by user.',
        code: 'ABORTED',
        queryId,
        sessionId: params.sessionId,
      };
    }

    if (turn.status === 'error') {
      return {
        ok: false,
        error: turn.error || 'All council members failed.',
        completionOutcome: 'error',
        code: /PREVIEW_STALE/.test(turn.error || '') ? 'PREVIEW_STALE' : undefined,
        previewStale: /PREVIEW_STALE/.test(turn.error || '') || undefined,
        containsLocalOnlyContext: transitiveLocal,
        queryId,
        sessionId: params.sessionId,
      };
    }

    const resolvedProvider = turn.resolvedProvider || (routingPolicy === 'local_only' ? 'ollama' : 'groq');
    const resolvedModelLabel = turn.resolvedModelLabel || 'Council Synthesis';
    const completionOutcome: CompletionOutcome = turn.completionOutcome || 'completed';

    if (params.sessionId) {
      runtime.sessionManager.appendTurn(params.sessionId, {
        ...turn,
        id: `turn-${queryId}`,
        runId: queryId,
        sessionId: params.sessionId,
        projectPath: turnProjectPath,
        userPrompt: prompt,
        engine: 'council_pro',
        routingPolicy,
        responseLength: params.responseLength,
        continuationOfTurnId,
        usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
        containsLocalOnlyContext: transitiveLocal,
        resolvedModelLabel,
        resolvedProvider,
        completionOutcome,
        citations: prepared.citations,
        attachments: params.attachments,
        contextPreview: prepared.citations.map((c) => `[${c.relativePath}:${c.startLine}-${c.endLine}]\n${c.snippet}`).join('\n\n---\n\n') || undefined,
      });
    }

    runtime.onEmit?.({ phase: 'done', ok: true, text: turn.masterAnswer, finishReason: turn.finishReason, completionOutcome });
    return {
      ok: true,
      response: turn.masterAnswer,
      queryId,
      sessionId: params.sessionId,
      resolvedModelLabel,
      resolvedProvider,
      routingPolicy,
      responseLength: params.responseLength,
      finishReason: turn.finishReason,
      completionOutcome,
      continuationOfTurnId,
      usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
      containsLocalOnlyContext: transitiveLocal,
      latencyMs: turn.latencyMs || 0,
      quorum: turn.quorum,
      consensusScore: turn.consensusScore,
      contributions: turn.contributions,
      citations: prepared.citations,
      usage: turn.usage,
      degraded: turn.quorum.includes('degraded'),
    };
  }

  // Single-model execution
  const result = await runtime.fastApiManager.queryModel({
    modelKey: params.engine,
    messages: [...prepared.historyMessages, { role: 'user', content: prepared.effectiveUserPrompt }],
    systemPrompt: prepared.instructionSystemPrompt || undefined,
    temperature: params.temperature,
    maxTokens: params.maxTokens,
    responseLength: params.responseLength,
    routingPolicy,
    groqKey: runtime.keys.groqKey,
    openrouterKey: runtime.keys.openrouterKey,
    ollamaBaseUrl: runtime.settings.ollamaBaseUrl,
    ollamaModel: runtime.settings.ollamaModel,
    customBaseUrl: runtime.settings.customBaseUrl,
    customApiKey: runtime.keys.customKey,
    customModelId: runtime.settings.customModelId,
    customIsPaid: Boolean(runtime.settings.customIsPaid),
    signal: runtime.signal,
    onBeforeFallback,
    onDelta: (delta) => {
      streamedSoFar += delta;
      runtime.onEmit?.({ phase: 'delta', text: delta });
    },
  });

  if (runtime.signal?.aborted || result.code === 'ABORTED') {
    const partial = (result.content || streamedSoFar).trimEnd();
    if (params.sessionId) {
      runtime.sessionManager.appendTurn(params.sessionId, {
        id: `turn-${queryId}`,
        runId: queryId,
        sessionId: params.sessionId,
        projectPath: turnProjectPath,
        engine: params.engine,
        routingPolicy,
        responseLength: params.responseLength,
        effectiveMaxTokens: result.effectiveMaxTokens,
        continuationOfTurnId,
        usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
        containsLocalOnlyContext: prepared.containsLocalOnlyContext,
        resolvedModelLabel: result.name,
        resolvedProvider: result.provider,
        timestamp: new Date().toISOString(),
        userPrompt: prompt,
        depthMode,
        leadModel: 'chatgpt',
        masterAnswer: partial,
        consensusScore: 0,
        quorum: '0/1',
        contributions: [],
        usage: result.usage,
        finishReason: result.finishReason,
        completionOutcome: 'stopped',
        latencyMs: result.latencyMs,
        status: 'stopped',
      });
    }
    return {
      ok: false,
      cancelled: true,
      response: partial || undefined,
      completionOutcome: 'stopped',
      finishReason: result.finishReason,
      effectiveMaxTokens: result.effectiveMaxTokens,
      continuationOfTurnId,
      usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
      containsLocalOnlyContext: prepared.containsLocalOnlyContext,
      error: 'Query stopped by user.',
      code: 'ABORTED',
      queryId,
      sessionId: params.sessionId,
    };
  }

  if (!result.ok) {
    const partial = (result.content || streamedSoFar).trimEnd();
    const outcome: CompletionOutcome =
      result.completionOutcome ||
      (result.code === 'TIMEOUT' ? 'timeout' : partial ? 'interrupted' : 'error');
    const isPreviewStale = /PREVIEW_STALE/.test(result.error || '');
    if (params.sessionId && (partial.length > 0 || outcome === 'timeout' || outcome === 'interrupted')) {
      runtime.sessionManager.appendTurn(params.sessionId, {
        id: `turn-${queryId}`,
        runId: queryId,
        sessionId: params.sessionId,
        projectPath: turnProjectPath,
        engine: params.engine,
        routingPolicy,
        responseLength: params.responseLength,
        effectiveMaxTokens: result.effectiveMaxTokens,
        continuationOfTurnId,
        usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
        containsLocalOnlyContext: prepared.containsLocalOnlyContext,
        resolvedModelLabel: result.name,
        resolvedProvider: result.provider,
        timestamp: new Date().toISOString(),
        userPrompt: prompt,
        depthMode,
        leadModel: 'chatgpt',
        masterAnswer: partial,
        consensusScore: 0,
        quorum: '0/1',
        contributions: [],
        usage: result.usage,
        estimatedCostUsd: result.estimatedCostUsd || undefined,
        finishReason: result.finishReason,
        completionOutcome: outcome,
        latencyMs: result.latencyMs,
        status: 'error',
        error: result.error,
      });
    }
    return {
      ok: false,
      response: partial || undefined,
      error: result.error,
      code: isPreviewStale ? 'PREVIEW_STALE' : result.code,
      previewStale: isPreviewStale || undefined,
      completionOutcome: outcome,
      finishReason: result.finishReason,
      effectiveMaxTokens: result.effectiveMaxTokens,
      continuationOfTurnId,
      usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
      containsLocalOnlyContext: prepared.containsLocalOnlyContext,
      queryId,
      sessionId: params.sessionId,
    };
  }

  const finalText = normalizeFenceContinuation(result.content, prepared.continuationOpenFenceLang);
  const completionOutcome: CompletionOutcome = result.completionOutcome || 'completed';
  const contextPreview = prepared.citations
    .map((c) => `[${c.relativePath}:${c.startLine}-${c.endLine}]\n${c.snippet}`)
    .join('\n\n---\n\n');

  if (params.sessionId) {
    runtime.sessionManager.appendTurn(params.sessionId, {
      id: `turn-${queryId}`,
      runId: queryId,
      sessionId: params.sessionId,
      projectPath: turnProjectPath,
      engine: params.engine,
      routingPolicy,
      responseLength: params.responseLength,
      effectiveMaxTokens: result.effectiveMaxTokens,
      continuationOfTurnId,
      usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
      containsLocalOnlyContext: prepared.containsLocalOnlyContext,
      resolvedModelLabel: result.name,
      resolvedProvider: result.provider,
      timestamp: new Date().toISOString(),
      userPrompt: prompt,
      depthMode,
      leadModel: 'chatgpt',
      masterAnswer: finalText,
      consensusScore: result.usedFallback ? 80 : 100,
      quorum: '1/1',
      contributions: [{
        providerId: 'chatgpt',
        name: result.name,
        response: finalText,
        finishReason: result.finishReason,
        completionOutcome,
        latencyMs: result.latencyMs,
      }],
      citations: prepared.citations,
      attachments: params.attachments,
      contextPreview: contextPreview || undefined,
      usage: result.usage,
      estimatedCostUsd: result.estimatedCostUsd || undefined,
      finishReason: result.finishReason,
      completionOutcome,
      latencyMs: result.latencyMs,
      status: 'completed',
    });
  }

  runtime.onEmit?.({
    phase: 'done',
    ok: true,
    text: finalText,
    finishReason: result.finishReason,
    completionOutcome,
  });

  return {
    ok: true,
    response: finalText,
    queryId,
    sessionId: params.sessionId,
    resolvedModelLabel: result.name,
    resolvedProvider: result.provider,
    routingPolicy,
    responseLength: params.responseLength,
    effectiveMaxTokens: result.effectiveMaxTokens,
    finishReason: result.finishReason,
    completionOutcome,
    continuationOfTurnId,
    usedMemories: usedMemories.length > 0 ? usedMemories : undefined,
    containsLocalOnlyContext: prepared.containsLocalOnlyContext,
    latencyMs: result.latencyMs,
    quorum: '1/1',
    consensusScore: result.usedFallback ? 80 : 100,
    contributions: [{
      providerId: 'chatgpt',
      name: result.name,
      response: finalText,
      finishReason: result.finishReason,
      completionOutcome,
      latencyMs: result.latencyMs,
    }],
    citations: prepared.citations,
    contextPreview: contextPreview || undefined,
    usage: result.usage,
    estimatedCostUsd: result.estimatedCostUsd || undefined,
    degraded: Boolean(result.usedFallback),
  };
}

export async function runPreparedReview(
  runtime: QueryRunnerRuntime,
  params: {
    queryId?: string;
    sessionId: string;
    turnId: string;
    routingPolicy?: RoutingPolicy;
    reviewerModel?: string;
    previewFingerprint?: string;
  }
): Promise<OmniQueryResult> {
  const queryId = params.queryId || `review-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const session = runtime.sessionManager.getSession(params.sessionId);
  const targetTurn = session?.turns.find((t) => t.id === params.turnId);
  if (!session || !targetTurn || !targetTurn.masterAnswer) {
    return { ok: false, error: 'Target turn not found or has no answer to review.', code: 'TARGET_NOT_FOUND', queryId, sessionId: params.sessionId };
  }

  const routingPolicy: RoutingPolicy = params.routingPolicy || targetTurn.routingPolicy || runtime.settings.routingPolicy || 'free_cloud';
  const engineForReview: OmniEngine =
    routingPolicy === 'local_only' || isOllamaEngine(params.reviewerModel)
      ? ((params.reviewerModel && isOllamaEngine(params.reviewerModel) ? params.reviewerModel : 'ollama') as OmniEngine)
      : ((params.reviewerModel as OmniEngine) || 'nemotron-ultra');

  const prepared = prepareOutboundRequest(
    {
      sessionManager: runtime.sessionManager,
      projectIndex: runtime.projectIndex,
      memoryStore: runtime.memoryStore,
    },
    {
      query: targetTurn.userPrompt,
      sessionId: params.sessionId,
      engine: engineForReview,
      routingPolicy,
      memoryEnabledSetting: runtime.settings.memoryEnabled,
      reviewTurnId: targetTurn.id,
      ollamaBaseUrl: runtime.settings.ollamaBaseUrl,
      ollamaModel: runtime.settings.ollamaModel,
      customBaseUrl: runtime.settings.customBaseUrl,
      customModelId: runtime.settings.customModelId,
    }
  );

  if (prepared.blockedCode) {
    return {
      ok: false,
      error: prepared.blockedError,
      code: prepared.blockedCode,
      containsLocalOnlyContext: prepared.containsLocalOnlyContext,
      queryId,
      sessionId: params.sessionId,
    };
  }

  if (params.previewFingerprint && params.previewFingerprint !== prepared.previewFingerprint) {
    return {
      ok: false,
      previewStale: true,
      code: 'PREVIEW_STALE',
      error: 'Review context or destination changed since preview. Refresh preview before sending.',
      queryId,
      sessionId: params.sessionId,
    };
  }

  const onBeforeFallback = params.previewFingerprint
    ? (candidate: { key: string; modelId: string; provider: string; name: string }): string | null => {
        const candidateDestKey = `${candidate.provider}:${candidate.modelId}`;
        if (candidateDestKey !== prepared.destination.destinationKey) {
          return `PREVIEW_STALE: Fallback destination "${candidate.name}" was not reviewed in Preview Outbound Context.`;
        }
        return null;
      }
    : undefined;

  const reviewTurn = await runtime.councilEngine.reviewAnswer({
    userPrompt: targetTurn.userPrompt,
    candidateAnswer: targetTurn.masterAnswer,
    contextPreview: targetTurn.contextPreview,
    instructionSystemPrompt: prepared.instructionSystemPrompt || undefined,
    containsLocalOnlyContext: prepared.containsLocalOnlyContext,
    routingPolicy,
    reviewerModel: params.reviewerModel,
    ollamaBaseUrl: runtime.settings.ollamaBaseUrl,
    ollamaModel: runtime.settings.ollamaModel,
    keys: {
      groqKey: runtime.keys.groqKey,
      openrouterKey: runtime.keys.openrouterKey,
    },
    signal: runtime.signal,
    onBeforeFallback,
    onEvent: runtime.onEmit,
  });

  if (reviewTurn.status === 'cancelled' || runtime.signal?.aborted) {
    return { ok: false, cancelled: true, error: 'Review stopped by user.', code: 'ABORTED', queryId, sessionId: params.sessionId };
  }
  if (reviewTurn.status === 'error') {
    const isPreviewStale = /PREVIEW_STALE/.test(reviewTurn.error || '');
    return {
      ok: false,
      error: reviewTurn.error || 'Answer review failed.',
      code: isPreviewStale ? 'PREVIEW_STALE' : undefined,
      previewStale: isPreviewStale || undefined,
      queryId,
      sessionId: params.sessionId,
    };
  }

  const storedTurn: CouncilTurn = {
    ...reviewTurn,
    id: `turn-${queryId}`,
    runId: queryId,
    sessionId: params.sessionId,
    projectPath: normalizeProjectRoot(session.projectPath),
    engine: 'council_pro',
    reviewOfTurnId: targetTurn.id,
    citations: targetTurn.citations,
    attachments: targetTurn.attachments,
    contextPreview: targetTurn.contextPreview,
    usedMemories: prepared.memorySelection.usedMemories.length > 0 ? prepared.memorySelection.usedMemories : undefined,
    containsLocalOnlyContext: Boolean(prepared.containsLocalOnlyContext || reviewTurn.containsLocalOnlyContext),
    userPrompt: `Review: ${targetTurn.userPrompt}`,
  };
  runtime.sessionManager.appendTurn(params.sessionId, storedTurn);

  return {
    ok: true,
    response: storedTurn.masterAnswer,
    queryId,
    sessionId: params.sessionId,
    resolvedModelLabel: storedTurn.resolvedModelLabel,
    resolvedProvider: storedTurn.resolvedProvider,
    routingPolicy,
    finishReason: storedTurn.finishReason,
    completionOutcome: storedTurn.completionOutcome,
    usedMemories: storedTurn.usedMemories,
    containsLocalOnlyContext: storedTurn.containsLocalOnlyContext,
    latencyMs: storedTurn.latencyMs,
    quorum: storedTurn.quorum,
    consensusScore: storedTurn.consensusScore,
    contributions: storedTurn.contributions,
    citations: storedTurn.citations,
    reviewerDiff: storedTurn.reviewerDiff,
    uncertainties: storedTurn.uncertainties,
    usage: storedTurn.usage,
  };
}
