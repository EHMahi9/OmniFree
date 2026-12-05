import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_COUNCIL_MEMBERS,
  MODEL_CATALOG,
  isCustomEngine,
  isFree,
  isLoopbackOllamaUrl,
  isOllamaEngine,
  resolveModelKey,
} from '../../../shared/models';
import { extractArtifactsFromMarkdown } from '../../../shared/artifacts';
import type {
  ArtifactKind,
  BillingStatus,
  ConsensusDepthMode,
  CouncilTurn,
  CustomInstructions,
  MemoryScope,
  MemorySourceType,
  MemoryStateSnapshot,
  MemoryVisibility,
  OllamaStatus,
  OmniEngine,
  ProviderId,
  ResponseLengthMode,
  RoutingPolicy,
  UniversalAppSettings,
  UniversalChatSession,
  WorkspaceArtifact,
  WorkspaceCitation,
  WorkspaceContextPreviewResult,
  WorkspaceProjectSummary,
  WorkspaceTreeEntry,
} from '../../../shared/types';
import type { MemorySaveDraft } from '../components/modals/SaveToMemoryModal';

export type InspectorTab = 'sources' | 'memory' | 'artifact' | 'review' | 'activity';

export interface ActiveRunState {
  queryId: string;
  runId: string;
  sessionId: string;
  turnId: string;
  phaseLabel: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  projectPath?: string;
  createdAt: string;
  updatedAt: string;
  turnCount: number;
}

/** Resolves effective theme attribute when theme === 'system'. */
export function resolveEffectiveTheme(theme?: UniversalAppSettings['theme']): 'dark' | 'light' | 'midnight' | 'matrix' {
  if (theme === 'dark' || theme === 'light' || theme === 'midnight' || theme === 'matrix') {
    return theme;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function useWorkspaceStore(options: {
  developerMode: boolean;
  onToggleDeveloperMode: () => void;
}) {
  const { developerMode, onToggleDeveloperMode } = options;

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSession, setActiveSession] = useState<UniversalChatSession | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const [sessionCache, setSessionCache] = useState<Record<string, UniversalChatSession>>({});

  const [settings, setSettings] = useState<UniversalAppSettings>({
    developerMode,
    theme: 'system',
    defaultDepthMode: 'fast',
    defaultLeadModel: 'chatgpt',
    language: 'bilingual',
    routingPolicy: 'free_cloud',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    ollamaModel: '',
    monthlyCloudCapUsd: 5,
    monthlyCloudSpendUsd: 0,
    onboardingCompleted: false,
  });

  const [billingStatus, setBillingStatus] = useState<BillingStatus>({
    isSubscribed: false,
    tier: 'free',
    planName: 'OmniFree Demo Standard (Free Tier)',
    creditsRemaining: 0,
  });

  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus>({
    ok: false,
    baseUrl: 'http://127.0.0.1:11434',
    models: [],
  });

  const [projectSummary, setProjectSummary] = useState<WorkspaceProjectSummary | null>(null);
  const [projectFiles, setProjectFiles] = useState<WorkspaceTreeEntry[]>([]);
  const [attachedPaths, setAttachedPaths] = useState<string[]>([]);
  const [includeProjectSearch, setIncludeProjectSearch] = useState<boolean>(true);
  const [useMemory, setUseMemory] = useState<boolean>(true);
  const [outboundPreview, setOutboundPreview] = useState<WorkspaceContextPreviewResult | null>(null);
  const [previewStaleNotice, setPreviewStaleNotice] = useState<string>('');
  const [memorySnapshot, setMemorySnapshot] = useState<MemoryStateSnapshot>({
    schemaVersion: 1,
    customInstructions: {
      enabled: false,
      aboutUser: '',
      responseStyle: '',
      visibility: 'local_only',
    },
    memories: [],
  });
  const [saveMemoryDraft, setSaveMemoryDraft] = useState<MemorySaveDraft | null>(null);
  const [saveMemoryModalOpen, setSaveMemoryModalOpen] = useState<boolean>(false);

  const [selectedEngine, setSelectedEngine] = useState<OmniEngine>('gpt-oss-120b');
  const [routingPolicy, setRoutingPolicy] = useState<RoutingPolicy>('free_cloud');
  const [responseLength, setResponseLength] = useState<ResponseLengthMode>('standard');

  const [activeRuns, setActiveRuns] = useState<Record<string, ActiveRunState>>({});
  const activeRunsRef = useRef<Record<string, ActiveRunState>>({});
  const abortedQueryIdsRef = useRef<Set<string>>(new Set());
  const inFlightSubmitRef = useRef<boolean>(false);

  const [artifacts, setArtifacts] = useState<WorkspaceArtifact[]>([]);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [inspectedCitation, setInspectedCitation] = useState<WorkspaceCitation | null>(null);
  const [selectedReviewTurnId, setSelectedReviewTurnId] = useState<string | null>(null);

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('sources');
  const [activityLogs, setActivityLogs] = useState<string[]>([]);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'models' | 'memory' | 'appearance' | 'general' | 'labs'>('models');
  const [paywallOpen, setPaywallOpen] = useState<boolean>(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(false);
  const [draftPrompt, setDraftPrompt] = useState<string>('');

  // Keep activeSessionIdRef synced cleanly.
  useEffect(() => {
    activeSessionIdRef.current = activeSession?.id ?? null;
    if (activeSession?.id && typeof window !== 'undefined' && window.electronAPI?.artifactList) {
      window.electronAPI.artifactList(activeSession.id).then((list) => {
        if (Array.isArray(list)) setArtifacts(list);
      }).catch(() => {});
    } else if (!activeSession?.id) {
      setArtifacts([]);
    }
  }, [activeSession?.id]);

  // Apply system/dark/light theme and respond live to OS color-scheme changes.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const apply = () => {
      document.documentElement.setAttribute('data-theme', resolveEffectiveTheme(settings.theme));
    };
    apply();
    if (settings.theme === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const media = window.matchMedia('(prefers-color-scheme: light)');
      media.addEventListener?.('change', apply);
      return () => media.removeEventListener?.('change', apply);
    }
    return undefined;
  }, [settings.theme]);

  useEffect(() => {
    setSettings((prev) => ({ ...prev, developerMode }));
  }, [developerMode]);

  const setRunsState = (updater: (prev: Record<string, ActiveRunState>) => Record<string, ActiveRunState>) => {
    setActiveRuns((prev) => {
      const next = updater(prev);
      activeRunsRef.current = next;
      return next;
    });
  };

  const patchTurnAcrossState = (sessionId: string | undefined, turnId: string, updater: (turn: CouncilTurn) => CouncilTurn) => {
    setSessionCache((prev) => {
      const targetId = sessionId || activeSessionIdRef.current;
      if (!targetId || !prev[targetId]) return prev;
      return {
        ...prev,
        [targetId]: {
          ...prev[targetId],
          turns: prev[targetId].turns.map((t) => (t.id === turnId ? updater(t) : t)),
        },
      };
    });
    setActiveSession((prev) => {
      if (!prev) return prev;
      if (sessionId && prev.id !== sessionId) return prev;
      return {
        ...prev,
        turns: prev.turns.map((t) => (t.id === turnId ? updater(t) : t)),
      };
    });
  };

  const loadSessions = async () => {
    if (typeof window === 'undefined' || !window.electronAPI?.sessionList) return;
    const list = await window.electronAPI.sessionList();
    setSessions(list);
    if (activeSessionIdRef.current) {
      const updated = list.find((item) => item.id === activeSessionIdRef.current);
      if (updated) {
        setActiveSession((prev) => (prev && prev.id === updated.id && prev.title !== updated.title ? { ...prev, title: updated.title } : prev));
        setSessionCache((prev) => {
          const cached = prev[updated.id];
          if (!cached || cached.title === updated.title) return prev;
          return { ...prev, [updated.id]: { ...cached, title: updated.title } };
        });
      }
    }
    if (list.length > 0 && !activeSessionIdRef.current) {
      await selectSession(list[0].id);
    } else if (list.length === 0 && !activeSessionIdRef.current) {
      await handleNewSession();
    }
  };

  const selectSession = async (id: string) => {
    setOutboundPreview(null);
    setPreviewStaleNotice('');
    if (sessionCache[id]) {
      setActiveSession(sessionCache[id]);
    }
    if (typeof window !== 'undefined' && window.electronAPI?.sessionGet) {
      const session = await window.electronAPI.sessionGet(id);
      if (session) {
        setSessionCache((prev) => ({ ...prev, [id]: session }));
        setActiveSession(session);
      }
    }
  };

  const handleNewSession = async () => {
    if (typeof window !== 'undefined' && window.electronAPI?.sessionCreate) {
      const activeProject = projectSummary?.rootPath || undefined;
      const newSession = await window.electronAPI.sessionCreate(undefined, activeProject);
      setSessionCache((prev) => ({ ...prev, [newSession.id]: newSession }));
      setActiveSession(newSession);
      setOutboundPreview(null);
      setPreviewStaleNotice('');
      setSessions((prev) => [
        {
          id: newSession.id,
          title: newSession.title,
          projectPath: newSession.projectPath,
          createdAt: newSession.createdAt,
          updatedAt: newSession.updatedAt,
          turnCount: 0,
        },
        ...prev,
      ]);
    }
  };

  const loadMemorySnapshot = async () => {
    if (typeof window === 'undefined' || !window.electronAPI?.memoryList) return;
    const snap = await window.electronAPI.memoryList();
    if (snap) {
      setMemorySnapshot(snap);
    }
  };

  const handleLinkSessionToActiveProject = async () => {
    if (!activeSession || typeof window === 'undefined' || !window.electronAPI?.sessionLinkProject) return;
    const targetProject = projectSummary?.rootPath || null;
    const updated = await window.electronAPI.sessionLinkProject(activeSession.id, targetProject);
    if (updated) {
      setActiveSession(updated);
      setSessionCache((prev) => ({ ...prev, [updated.id]: updated }));
      setSessions((prev) => prev.map((s) => (s.id === updated.id ? { ...s, projectPath: updated.projectPath } : s)));
      setOutboundPreview(null);
      setPreviewStaleNotice('');
    }
  };

  const openSaveToMemoryModal = (draft: MemorySaveDraft) => {
    setSaveMemoryDraft({
      ...draft,
      visibility: draft.visibility === 'all_routes' ? 'all_routes' : 'local_only',
    });
    setSaveMemoryModalOpen(true);
  };

  const handleSaveMemoryItem = async (input: {
    id?: string;
    title: string;
    content: string;
    scope: MemoryScope;
    projectPath?: string;
    visibility: MemoryVisibility;
    enabled: boolean;
    pinned: boolean;
    tags?: string[];
    sourceType?: MemorySourceType;
    sourceSessionId?: string;
    sourceTurnId?: string;
    sourcePath?: string;
    sourceStartLine?: number;
    sourceEndLine?: number;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (typeof window === 'undefined' || !window.electronAPI?.memorySave) {
      return { ok: false, error: 'Memory store unavailable.' };
    }
    const res = await window.electronAPI.memorySave(input);
    if (res?.ok) {
      await loadMemorySnapshot();
      setOutboundPreview(null);
    }
    return res || { ok: false, error: 'Failed to save memory.' };
  };

  const handleToggleMemoryItem = async (params: {
    id: string;
    enabled?: boolean;
    pinned?: boolean;
    visibility?: MemoryVisibility;
  }) => {
    if (typeof window === 'undefined' || !window.electronAPI?.memoryToggle) return;
    const res = await window.electronAPI.memoryToggle(params);
    if (res?.ok) {
      await loadMemorySnapshot();
      setOutboundPreview(null);
    }
  };

  const handleDeleteMemoryItem = async (id: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.memoryDelete) return;
    const res = await window.electronAPI.memoryDelete(id);
    if (res?.ok) {
      await loadMemorySnapshot();
      setOutboundPreview(null);
    }
  };

  const handleSaveCustomInstructions = async (instructions: CustomInstructions) => {
    if (typeof window === 'undefined' || !window.electronAPI?.memorySaveInstructions) {
      return { ok: false, error: 'Memory store unavailable.' };
    }
    try {
      const saved = await window.electronAPI.memorySaveInstructions(instructions);
      setMemorySnapshot((prev) => ({ ...prev, customInstructions: saved }));
      setSettings((prev) => ({ ...prev, customInstructions: saved }));
      setOutboundPreview(null);
      return { ok: true, instructions: saved };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err) };
    }
  };

  const handleRelinkMemoryProject = async (oldProjectPath: string, newProjectPath: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.memoryRelinkProject) return;
    const res = await window.electronAPI.memoryRelinkProject(oldProjectPath, newProjectPath);
    if (res?.ok) {
      await loadMemorySnapshot();
      setOutboundPreview(null);
    }
  };

  const handleExportMemoryPack = async () => {
    if (typeof window === 'undefined' || !window.electronAPI?.memoryExportPack) return undefined;
    return window.electronAPI.memoryExportPack();
  };

  const handleImportMemoryPack = async (visibilityMode: 'preserve' | 'force_local_only' = 'force_local_only') => {
    if (typeof window === 'undefined' || !window.electronAPI?.memoryImportPack) return undefined;
    const res = await window.electronAPI.memoryImportPack({ visibilityMode });
    if (res?.ok && !res.canceled) {
      await loadMemorySnapshot();
      const refreshedSettings = await window.electronAPI.settingsGet?.();
      if (refreshedSettings) setSettings(refreshedSettings);
      setOutboundPreview(null);
    }
    return res;
  };

  const handleDeleteSession = async (id: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.sessionDelete) return;
    if (!await window.electronAPI.sessionDelete(id)) return;
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      if (activeSessionIdRef.current === id) {
        setActiveSession(null);
        if (remaining.length > 0) {
          void selectSession(remaining[0].id);
        } else {
          void handleNewSession();
        }
      }
      return remaining;
    });
    setSessionCache((prev) => {
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  };

  const refreshOllama = async (baseUrl?: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.ollamaCheckStatus) return null;
    try {
      const st = await window.electronAPI.ollamaCheckStatus(baseUrl);
      setOllamaStatus(st);
      if (st.ok && st.models.length > 0) {
        setSelectedEngine((current) => {
          if (current === 'gpt-oss-120b' && !settings.groqApiKeyConfigured && !settings.openrouterApiKeyConfigured) {
            return `ollama:${st.models[0].id}`;
          }
          return current;
        });
      }
      return st;
    } catch {
      return null;
    }
  };

  const refreshWorkspaceSummary = async () => {
    if (typeof window === 'undefined' || !window.electronAPI?.workspaceGetProject) return;
    const summary = await window.electronAPI.workspaceGetProject();
    setProjectSummary(summary);
    if (summary && window.electronAPI.workspaceListFiles) {
      const files = await window.electronAPI.workspaceListFiles();
      setProjectFiles(files);
    } else {
      setProjectFiles([]);
    }
  };

  useEffect(() => {
    const unbinders: Array<() => void> = [];
    if (typeof window === 'undefined' || !window.electronAPI) return;

    const api = window.electronAPI;
    Promise.all([
      api.settingsGet?.(),
      api.billingGetStatus?.(),
      api.ollamaCheckStatus?.(),
      api.workspaceGetProject?.(),
    ]).then(([st, bst, oll, ws]) => {
      if (st) {
        setSettings(st);
        if (st.routingPolicy) setRoutingPolicy(st.routingPolicy);
        if (st.routingPolicy === 'local_only' && st.ollamaModel) {
          setSelectedEngine(`ollama:${st.ollamaModel}`);
        } else if (oll?.ok && oll.models.length > 0 && !st.groqApiKeyConfigured && !st.openrouterApiKeyConfigured) {
          setSelectedEngine(`ollama:${oll.models[0].id}`);
        }
        const hasAnyEngine = Boolean(st.groqApiKeyConfigured || st.openrouterApiKeyConfigured || (oll?.ok && oll.models.length > 0));
        if (!st.onboardingCompleted && !hasAnyEngine) {
          setOnboardingOpen(true);
        }
      }
      if (bst) setBillingStatus(bst);
      if (oll) setOllamaStatus(oll);
      if (ws) {
        setProjectSummary(ws);
        api.workspaceListFiles?.().then((files) => setProjectFiles(files || [])).catch(() => {});
      }
    }).catch(console.error);

    loadSessions();
    loadMemorySnapshot();

    if (api.onQueryEvent) {
      unbinders.push(api.onQueryEvent((event) => {
        const run = activeRunsRef.current[event.queryId];
        if (!run) return;

        const labels: Record<string, string> = {
          citations: 'Reading project sources...',
          fanout: 'Generating responses...',
          critique: 'Reviewing drafts...',
          synthesis: 'Synthesizing final answer...',
          delta: 'Streaming response...',
          done: 'Complete',
          error: 'Stopped',
        };

        setRunsState((prev) => {
          const existing = prev[event.queryId];
          if (!existing) return prev;
          return {
            ...prev,
            [event.queryId]: {
              ...existing,
              phaseLabel: labels[event.phase] || existing.phaseLabel,
            },
          };
        });

        if (event.phase === 'citations' && event.citations) {
          patchTurnAcrossState(run.sessionId, run.turnId, (turn) => ({
            ...turn,
            citations: event.citations,
          }));
        }

        if (event.phase === 'delta' && event.text) {
          patchTurnAcrossState(run.sessionId, run.turnId, (turn) => ({
            ...turn,
            masterAnswer: `${turn.masterAnswer || ''}${event.text}`,
          }));
        }
      }));
    }

    if (api.onLogChunk) {
      unbinders.push(api.onLogChunk((chunk) => {
        setActivityLogs((prev) => [...prev.slice(-240), chunk]);
      }));
    }

    return () => unbinders.forEach((fn) => fn());
  }, []);

  const handleUpdateSettings = async (updates: Partial<UniversalAppSettings>): Promise<UniversalAppSettings | undefined> => {
    const next = { ...settings, ...updates };
    setSettings(next);
    if (updates.routingPolicy) setRoutingPolicy(updates.routingPolicy);
    if (updates.developerMode !== undefined && updates.developerMode !== developerMode) {
      onToggleDeveloperMode();
    }
    if (typeof window !== 'undefined' && window.electronAPI?.settingsSet) {
      const saved = await window.electronAPI.settingsSet(updates);
      if (saved) {
        setSettings(saved);
        if (updates.ollamaBaseUrl !== undefined) {
          void refreshOllama(saved.ollamaBaseUrl);
        }
        return saved;
      }
    }
    return next;
  };

  const hasCouncilAccess =
    developerMode ||
    routingPolicy === 'local_only' ||
    billingStatus.isSubscribed ||
    (billingStatus.creditsRemaining ?? 0) > 0;

  const activeSessionRun = (() => {
    const sid = activeSession?.id;
    if (!sid) return undefined;
    return Object.values(activeRuns).find((r) => r.sessionId === sid);
  })();

  const getLocalOllamaEngine = (): OmniEngine => {
    if (settings.ollamaModel?.trim()) return `ollama:${settings.ollamaModel.trim()}`;
    if (ollamaStatus.models?.[0]?.id) return `ollama:${ollamaStatus.models[0].id}`;
    return 'ollama';
  };

  const executeQueryRun = async (params: {
    prompt: string;
    displayPrompt?: string;
    depthMode: ConsensusDepthMode;
    leadModel: ProviderId | string;
    selectedModels: Array<ProviderId | string>;
    chosenEngine: OmniEngine;
    explicitPolicy: RoutingPolicy;
    explicitAttachments: string[];
    continueFromTurnId?: string;
    previewFingerprint?: string;
    allowUnreviewedFallback?: boolean;
  }): Promise<boolean> => {
    const {
      prompt,
      displayPrompt = prompt,
      depthMode,
      leadModel,
      selectedModels,
      chosenEngine,
      explicitPolicy,
      explicitAttachments,
      continueFromTurnId,
      previewFingerprint,
      allowUnreviewedFallback,
    } = params;
    if (!prompt.trim() || !activeSession || inFlightSubmitRef.current) return false;
    const sessionId = activeSession.id;
    if (Object.values(activeRunsRef.current).some((r) => r.sessionId === sessionId)) return false;

    const resolvedEngine = resolveModelKey(chosenEngine);
    const requiresPro =
      (chosenEngine === 'council_pro' && explicitPolicy !== 'local_only') ||
      Boolean(resolvedEngine && !isFree(resolvedEngine));
    if (requiresPro && !hasCouncilAccess) {
      setPaywallOpen(true);
      return false;
    }

    inFlightSubmitRef.current = true;
    setPreviewStaleNotice('');
    const queryId = `query-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const placeholderId = `turn-${queryId}`;

    setRunsState((prev) => ({
      ...prev,
      [queryId]: {
        queryId,
        runId: queryId,
        sessionId,
        turnId: placeholderId,
        phaseLabel: continueFromTurnId
          ? 'Continuing answer...'
          : chosenEngine === 'council_pro'
            ? 'Starting Council...'
            : 'Starting model...',
      },
    }));

    const optimisticTurn: CouncilTurn = {
      id: placeholderId,
      runId: queryId,
      sessionId,
      engine: chosenEngine,
      routingPolicy: explicitPolicy,
      responseLength,
      continuationOfTurnId: continueFromTurnId,
      timestamp: new Date().toISOString(),
      userPrompt: displayPrompt,
      depthMode,
      leadModel: leadModel as ProviderId,
      masterAnswer: '',
      consensusScore: 0,
      quorum: 'pending',
      contributions: [],
      attachments: explicitAttachments,
      status: 'generating',
    };

    setActiveSession((prev) => (prev && prev.id === sessionId ? { ...prev, turns: [...prev.turns, optimisticTurn] } : prev));
    setSessionCache((prev) =>
      prev[sessionId] ? { ...prev, [sessionId]: { ...prev[sessionId], turns: [...prev[sessionId].turns, optimisticTurn] } } : prev
    );

    try {
      const res = await window.electronAPI?.omniRunQuery?.({
        queryId,
        sessionId,
        engine: chosenEngine,
        prompt: displayPrompt,
        routingPolicy: explicitPolicy,
        responseLength,
        continueFromTurnId,
        disableMemory: !useMemory,
        previewFingerprint,
        allowUnreviewedFallback,
        attachments: explicitAttachments,
        includeProjectSearch,
        depthMode,
        leadModel,
        selectedModels,
      });

      if (!res) {
        patchTurnAcrossState(sessionId, placeholderId, (t) => ({
          ...t,
          status: 'error',
          completionOutcome: 'error',
          error: 'Query handler unavailable.',
        }));
        return false;
      }

      if (res.ok) {
        patchTurnAcrossState(sessionId, placeholderId, (t) => ({
          ...t,
          masterAnswer: res.response || '',
          consensusScore: res.consensusScore ?? 0,
          quorum: res.quorum || '1/1',
          contributions: res.contributions || [],
          citations: res.citations,
          contextPreview: res.contextPreview,
          resolvedModelLabel: res.resolvedModelLabel,
          resolvedProvider: res.resolvedProvider,
          responseLength: res.responseLength ?? responseLength,
          effectiveMaxTokens: res.effectiveMaxTokens,
          finishReason: res.finishReason,
          completionOutcome: res.completionOutcome || 'completed',
          continuationOfTurnId: res.continuationOfTurnId ?? continueFromTurnId,
          usedMemories: res.usedMemories,
          containsLocalOnlyContext: res.containsLocalOnlyContext,
          usage: res.usage,
          estimatedCostUsd: res.estimatedCostUsd,
          latencyMs: res.latencyMs,
          status: 'completed',
        }));
        if (!continueFromTurnId) setAttachedPaths([]);
        setOutboundPreview(null);
        await loadSessions();
        window.electronAPI?.billingGetStatus?.().then((bst) => bst && setBillingStatus(bst)).catch(() => {});
        window.electronAPI?.settingsGet?.().then((st) => st && setSettings(st)).catch(() => {});
        return true;
      }

      if (res.cancelled || abortedQueryIdsRef.current.has(queryId)) {
        abortedQueryIdsRef.current.delete(queryId);
        patchTurnAcrossState(sessionId, placeholderId, (t) => ({
          ...t,
          masterAnswer: res.response || t.masterAnswer || '',
          finishReason: res.finishReason,
          completionOutcome: 'stopped',
          usedMemories: res.usedMemories,
          containsLocalOnlyContext: res.containsLocalOnlyContext,
          status: 'stopped',
          error: undefined,
        }));
        return false;
      }

      if (res.previewStale || res.code === 'PREVIEW_STALE') {
        setActiveSession((prev) =>
          prev && prev.id === sessionId ? { ...prev, turns: prev.turns.filter((t) => t.id !== placeholderId) } : prev
        );
        setSessionCache((prev) =>
          prev[sessionId]
            ? { ...prev, [sessionId]: { ...prev[sessionId], turns: prev[sessionId].turns.filter((t) => t.id !== placeholderId) } }
            : prev
        );
        setPreviewStaleNotice(res.error || 'Destination, context, or memories changed since preview. Refresh preview before sending.');
        return false;
      }

      patchTurnAcrossState(sessionId, placeholderId, (t) => ({
        ...t,
        masterAnswer: res.response || t.masterAnswer || '',
        finishReason: res.finishReason,
        completionOutcome: res.completionOutcome || (res.code === 'TIMEOUT' ? 'timeout' : 'error'),
        effectiveMaxTokens: res.effectiveMaxTokens,
        usedMemories: res.usedMemories,
        containsLocalOnlyContext: res.containsLocalOnlyContext,
        status: 'error',
        error: res.error || (res as any).message || 'Query failed.',
      }));
      if (res.error === 'COUNCIL_PRO_REQUIRED') {
        setPaywallOpen(true);
      }
      return false;
    } catch (err: any) {
      if (abortedQueryIdsRef.current.has(queryId)) {
        abortedQueryIdsRef.current.delete(queryId);
        patchTurnAcrossState(sessionId, placeholderId, (t) => ({
          ...t,
          completionOutcome: 'stopped',
          status: 'stopped',
          error: undefined,
        }));
        return false;
      }
      patchTurnAcrossState(sessionId, placeholderId, (t) => ({
        ...t,
        completionOutcome: 'error',
        status: 'error',
        error: err?.message || 'Unexpected error querying model.',
      }));
      return false;
    } finally {
      inFlightSubmitRef.current = false;
      setRunsState((prev) => {
        const copy = { ...prev };
        delete copy[queryId];
        return copy;
      });
    }
  };

  const handleSendPrompt = async (
    prompt: string,
    depthMode: ConsensusDepthMode,
    leadModel: ProviderId | string,
    selectedModels: Array<ProviderId | string>,
    chosenEngine: OmniEngine = selectedEngine,
    explicitPolicy: RoutingPolicy = routingPolicy,
    explicitAttachments: string[] = attachedPaths,
    sendOptions?: {
      useReviewedFingerprint?: boolean;
      allowUnreviewedFallback?: boolean;
    }
  ): Promise<boolean> =>
    executeQueryRun({
      prompt,
      depthMode,
      leadModel,
      selectedModels,
      chosenEngine,
      explicitPolicy,
      explicitAttachments,
      previewFingerprint: sendOptions?.useReviewedFingerprint ? outboundPreview?.previewFingerprint : undefined,
      allowUnreviewedFallback: sendOptions?.allowUnreviewedFallback,
    });

  const handleContinueTurn = async (targetTurn: CouncilTurn): Promise<boolean> => {
    const targetEngine = targetTurn.engine || selectedEngine;
    const targetPolicy = targetTurn.routingPolicy || routingPolicy;
    return executeQueryRun({
      prompt: `Continue generating from previous cutoff (${targetTurn.id})`,
      displayPrompt: 'Continue generating from previous response',
      depthMode: targetTurn.depthMode || settings.defaultDepthMode || 'fast',
      leadModel: targetTurn.leadModel || settings.defaultLeadModel || 'chatgpt',
      selectedModels: [...DEFAULT_COUNCIL_MEMBERS],
      chosenEngine: targetEngine,
      explicitPolicy: targetPolicy,
      explicitAttachments: [],
      continueFromTurnId: targetTurn.id,
    });
  };

  const handleContinueLocally = async (targetTurn: CouncilTurn): Promise<boolean> => {
    const localEngine = getLocalOllamaEngine();
    setRoutingPolicy('local_only');
    setSelectedEngine(localEngine);
    return executeQueryRun({
      prompt: `Continue generating from previous cutoff (${targetTurn.id})`,
      displayPrompt: 'Continue generating from previous response (Local Ollama)',
      depthMode: targetTurn.depthMode || settings.defaultDepthMode || 'fast',
      leadModel: targetTurn.leadModel || settings.defaultLeadModel || 'chatgpt',
      selectedModels: [...DEFAULT_COUNCIL_MEMBERS],
      chosenEngine: localEngine,
      explicitPolicy: 'local_only',
      explicitAttachments: [],
      continueFromTurnId: targetTurn.id,
    });
  };

  const handleAbortActiveRun = async () => {
    const run = activeSessionRun;
    if (!run) return;
    abortedQueryIdsRef.current.add(run.queryId);
    patchTurnAcrossState(run.sessionId, run.turnId, (t) => ({
      ...t,
      status: 'stopped',
    }));
    setRunsState((prev) => {
      const copy = { ...prev };
      delete copy[run.queryId];
      return copy;
    });
    if (window.electronAPI?.abortQuery) {
      await window.electronAPI.abortQuery(run.queryId).catch(console.error);
    }
  };

  const handleReviewTurn = async (turn: CouncilTurn, overrideLocalOnly = false) => {
    if (!activeSession || !turn.masterAnswer) return;
    const sessionId = activeSession.id;
    if (Object.values(activeRunsRef.current).some((r) => r.sessionId === sessionId)) return;

    const effectivePolicy: RoutingPolicy = overrideLocalOnly ? 'local_only' : routingPolicy;
    const effectiveReviewer = overrideLocalOnly ? getLocalOllamaEngine() : undefined;

    const queryId = `review-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const placeholderId = `turn-${queryId}`;

    setRunsState((prev) => ({
      ...prev,
      [queryId]: {
        queryId,
        runId: queryId,
        sessionId,
        turnId: placeholderId,
        phaseLabel: overrideLocalOnly ? 'Running local peer review (Ollama)...' : 'Running Council peer review...',
      },
    }));

    const optimistic: CouncilTurn = {
      id: placeholderId,
      runId: queryId,
      sessionId,
      engine: 'council_pro',
      routingPolicy: effectivePolicy,
      timestamp: new Date().toISOString(),
      userPrompt: `Review: ${turn.userPrompt}`,
      depthMode: 'deep',
      leadModel: 'deepseek',
      masterAnswer: '',
      consensusScore: 0,
      quorum: 'pending',
      contributions: [],
      reviewOfTurnId: turn.id,
      citations: turn.citations,
      status: 'critiquing',
    };

    setActiveSession((prev) => (prev && prev.id === sessionId ? { ...prev, turns: [...prev.turns, optimistic] } : prev));
    setSelectedReviewTurnId(placeholderId);
    setInspectorTab('review');
    setInspectorOpen(true);

    try {
      const res = await window.electronAPI?.councilReviewAnswer?.({
        queryId,
        sessionId,
        turnId: turn.id,
        routingPolicy: effectivePolicy,
        reviewerModel: effectiveReviewer,
      });

      if (res?.ok) {
        patchTurnAcrossState(sessionId, placeholderId, (t) => ({
          ...t,
          masterAnswer: res.response || '',
          consensusScore: res.consensusScore ?? 90,
          quorum: res.quorum || '1/1 Review',
          contributions: res.contributions || [],
          reviewerDiff: res.reviewerDiff,
          uncertainties: res.uncertainties,
          usedMemories: res.usedMemories,
          containsLocalOnlyContext: res.containsLocalOnlyContext,
          resolvedModelLabel: res.resolvedModelLabel,
          resolvedProvider: res.resolvedProvider,
          usage: res.usage,
          latencyMs: res.latencyMs,
          status: 'completed',
        }));
      } else {
        patchTurnAcrossState(sessionId, placeholderId, (t) => ({
          ...t,
          containsLocalOnlyContext: res?.containsLocalOnlyContext,
          status: res?.cancelled ? 'stopped' : 'error',
          error: res?.cancelled ? undefined : res?.error || 'Review failed.',
        }));
      }
    } finally {
      setRunsState((prev) => {
        const copy = { ...prev };
        delete copy[queryId];
        return copy;
      });
    }
  };

  const handleReviewLocally = async (turn: CouncilTurn) => {
    const targetId = turn.reviewOfTurnId
      ? activeSession?.turns.find((t) => t.id === turn.reviewOfTurnId) || turn
      : turn;
    await handleReviewTurn(targetId, true);
  };

  const handleOpenProject = async () => {
    const summary = await window.electronAPI?.workspaceOpenProject?.();
    if (summary) {
      setProjectSummary(summary);
      const files = await window.electronAPI?.workspaceListFiles?.();
      setProjectFiles(files || []);
      setInspectorTab('sources');
      setInspectorOpen(true);
    }
  };

  const handleCloseProject = async () => {
    await window.electronAPI?.workspaceSetProject?.(null);
    setProjectSummary(null);
    setProjectFiles([]);
  };

  const handleSelectAttachments = async () => {
    const files = await window.electronAPI?.workspaceSelectAttachments?.();
    if (Array.isArray(files) && files.length > 0) {
      setAttachedPaths((prev) => Array.from(new Set([...prev, ...files])));
    }
  };

  const handleSaveArtifactFromTurn = async (turn: CouncilTurn, candidateIndex = 0) => {
    if (!activeSession) return;
    const candidates = extractArtifactsFromMarkdown(
      turn.masterAnswer,
      turn.userPrompt.slice(0, 48) || 'Answer Artifact'
    );
    const chosen = candidates[candidateIndex] || candidates[0];
    if (!chosen) return;
    const saved = await window.electronAPI?.artifactSave?.({
      sessionId: activeSession.id,
      turnId: turn.id,
      title: chosen.title,
      kind: chosen.kind,
      language: chosen.language,
      content: chosen.content,
      note: 'Captured from conversation answer',
    });
    if (saved) {
      setArtifacts((prev) => [saved, ...prev.filter((a) => a.id !== saved.id)]);
      setSelectedArtifactId(saved.id);
      setInspectorTab('artifact');
      setInspectorOpen(true);
    }
  };

  const handleSaveArtifactEdit = async (input: {
    id?: string;
    title: string;
    kind: ArtifactKind;
    language?: string;
    content: string;
    note?: string;
  }) => {
    if (!activeSession) return;
    const saved = await window.electronAPI?.artifactSave?.({
      sessionId: activeSession.id,
      ...input,
    });
    if (saved) {
      setArtifacts((prev) => [saved, ...prev.filter((a) => a.id !== saved.id)]);
      setSelectedArtifactId(saved.id);
    }
  };

  const handleExportArtifact = async (artifactId: string) => {
    if (!activeSession) return;
    return window.electronAPI?.artifactExport?.(activeSession.id, artifactId);
  };

  const openCitationInInspector = (citation: WorkspaceCitation) => {
    setInspectedCitation(citation);
    setInspectorTab('sources');
    setInspectorOpen(true);
  };

  const openReviewInInspector = (turnId: string) => {
    setSelectedReviewTurnId(turnId);
    setInspectorTab('review');
    setInspectorOpen(true);
  };

  const refreshOutboundPreview = async (queryText: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.workspacePreviewContext) return null;
    const preview = await window.electronAPI.workspacePreviewContext({
      query: queryText,
      sessionId: activeSession?.id,
      engine: selectedEngine,
      routingPolicy,
      responseLength,
      disableMemory: !useMemory,
      attachments: attachedPaths,
      includeProjectSearch,
    });
    setOutboundPreview(preview);
    setPreviewStaleNotice('');
    return preview;
  };

  const ollamaIsLoopback = isLoopbackOllamaUrl(settings.ollamaBaseUrl);
  const customIsLoopback = isLoopbackOllamaUrl(settings.customBaseUrl);

  const destinationLabel = (() => {
    if (isOllamaEngine(selectedEngine)) {
      const tag = selectedEngine.startsWith('ollama:') ? selectedEngine.slice('ollama:'.length) : (settings.ollamaModel || ollamaStatus.models[0]?.id || 'local');
      return ollamaIsLoopback ? `Local · Ollama ${tag}` : `Remote Ollama · ${tag}`;
    }
    if (isCustomEngine(selectedEngine)) {
      const modelId = (settings.customModelId || '').trim() || 'custom-model';
      if (customIsLoopback) {
        return `Local Custom · ${modelId}`;
      }
      return `${settings.customIsPaid ? 'Custom Paid' : 'Custom Free'} · ${modelId}`;
    }
    if (selectedEngine === 'council_pro') {
      if (routingPolicy === 'local_only') {
        return ollamaIsLoopback ? 'Local Review · Ollama' : 'Blocked Remote Ollama (Local only)';
      }
      return `Council · ${DEFAULT_COUNCIL_MEMBERS.map((k) => MODEL_CATALOG[k].shortName).join(' + ')}`;
    }
    const key = resolveModelKey(selectedEngine);
    if (!key) return String(selectedEngine);
    const model = MODEL_CATALOG[key];
    return `${model.provider === 'groq' ? 'Groq' : 'OpenRouter'} ${model.tier === 'free' ? 'Free' : 'Pro'} · ${model.shortName}`;
  })();

  return {
    sessions,
    activeSession,
    settings,
    billingStatus,
    ollamaStatus,
    ollamaIsLoopback,
    projectSummary,
    projectFiles,
    attachedPaths,
    setAttachedPaths,
    includeProjectSearch,
    setIncludeProjectSearch,
    outboundPreview,
    previewStaleNotice,
    refreshOutboundPreview,
    useMemory,
    setUseMemory,
    memorySnapshot,
    saveMemoryDraft,
    saveMemoryModalOpen,
    setSaveMemoryModalOpen,
    openSaveToMemoryModal,
    handleLinkSessionToActiveProject,
    handleSaveMemoryItem,
    handleToggleMemoryItem,
    handleDeleteMemoryItem,
    handleSaveCustomInstructions,
    handleRelinkMemoryProject,
    handleExportMemoryPack,
    handleImportMemoryPack,
    selectedEngine,
    setSelectedEngine,
    routingPolicy,
    setRoutingPolicy: (next: RoutingPolicy) => {
      setRoutingPolicy(next);
      void handleUpdateSettings({ routingPolicy: next });
    },
    responseLength,
    setResponseLength,
    activeSessionRun,
    artifacts,
    selectedArtifactId,
    setSelectedArtifactId,
    inspectedCitation,
    setInspectedCitation,
    selectedReviewTurnId,
    isSidebarCollapsed,
    setIsSidebarCollapsed,
    inspectorOpen,
    setInspectorOpen,
    inspectorTab,
    setInspectorTab,
    activityLogs,
    settingsOpen,
    setSettingsOpen,
    settingsInitialTab,
    setSettingsInitialTab,
    paywallOpen,
    setPaywallOpen,
    onboardingOpen,
    setOnboardingOpen,
    draftPrompt,
    setDraftPrompt,
    hasCouncilAccess,
    destinationLabel,
    selectSession,
    handleNewSession,
    handleDeleteSession,
    handleUpdateSettings,
    handleSendPrompt,
    handleContinueTurn,
    handleContinueLocally,
    handleAbortActiveRun,
    handleReviewTurn,
    handleReviewLocally,
    handleOpenProject,
    handleCloseProject,
    handleSelectAttachments,
    handleSaveArtifactFromTurn,
    handleSaveArtifactEdit,
    handleExportArtifact,
    openCitationInInspector,
    openReviewInInspector,
    refreshOllama,
    refreshWorkspaceSummary,
    setBillingStatus,
  };
}
