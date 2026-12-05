import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_COUNCIL_MEMBERS,
  MODEL_CATALOG,
  MODEL_KEYS,
  isCustomEngine,
  isFree,
  isLoopbackOllamaUrl,
  isOllamaEngine,
  isPolicyAllowed,
  resolveModelKey,
  supportsLongOutput,
} from '../../../../shared/models';
import type {
  BillingStatus,
  ConsensusDepthMode,
  OllamaStatus,
  OmniEngine,
  ProviderId,
  ResponseLengthMode,
  RoutingPolicy,
  WorkspaceContextPreviewResult,
  WorkspaceProjectSummary,
} from '../../../../shared/types';

interface PickerEntry {
  id: OmniEngine;
  label: string;
  subtitle: string;
  badge: string;
  locked: boolean;
  allowedByPolicy: boolean;
}

interface ModernComposerProps {
  onSend: (
    prompt: string,
    depthMode: ConsensusDepthMode,
    leadModel: ProviderId | string,
    selectedModels: Array<ProviderId | string>,
    chosenEngine: OmniEngine,
    routingPolicy: RoutingPolicy,
    attachments: string[],
    options?: {
      useReviewedFingerprint?: boolean;
      allowUnreviewedFallback?: boolean;
    }
  ) => Promise<boolean> | boolean;
  disabled?: boolean;
  billingStatus?: BillingStatus;
  developerMode?: boolean;
  selectedEngine?: OmniEngine;
  onEngineChange?: (engine: OmniEngine) => void;
  routingPolicy?: RoutingPolicy;
  onRoutingPolicyChange?: (policy: RoutingPolicy) => void;
  responseLength?: ResponseLengthMode;
  onResponseLengthChange?: (mode: ResponseLengthMode) => void;
  ollamaStatus?: OllamaStatus;
  projectSummary?: WorkspaceProjectSummary | null;
  activeSessionProjectPath?: string;
  onLinkSessionToActiveProject?: () => void;
  includeProjectSearch?: boolean;
  onToggleIncludeProjectSearch?: (enabled: boolean) => void;
  useMemory?: boolean;
  onToggleUseMemory?: (enabled: boolean) => void;
  outboundPreview?: WorkspaceContextPreviewResult | null;
  previewStaleNotice?: string;
  onPreviewContext?: (queryText: string) => Promise<unknown> | void;
  attachedPaths?: string[];
  onSelectAttachments?: () => void;
  onRemoveAttachment?: (filePath: string) => void;
  destinationLabel?: string;
  customEndpoint?: {
    baseUrl?: string;
    modelId?: string;
    isPaid?: boolean;
    apiKeyConfigured?: boolean;
  };
  draftPrompt?: string;
  onDraftPromptConsumed?: () => void;
  onRequestCouncilPaywall?: () => void;
  onAbort?: () => void;
}

export const ModernComposer: React.FC<ModernComposerProps> = ({
  onSend,
  disabled = false,
  billingStatus,
  developerMode = false,
  selectedEngine,
  onEngineChange,
  routingPolicy = 'free_cloud',
  onRoutingPolicyChange,
  responseLength = 'standard',
  onResponseLengthChange,
  ollamaStatus,
  projectSummary,
  activeSessionProjectPath,
  onLinkSessionToActiveProject,
  includeProjectSearch = true,
  onToggleIncludeProjectSearch,
  useMemory = true,
  onToggleUseMemory,
  outboundPreview,
  previewStaleNotice,
  onPreviewContext,
  attachedPaths = [],
  onSelectAttachments,
  onRemoveAttachment,
  destinationLabel,
  customEndpoint,
  draftPrompt,
  onDraftPromptConsumed,
  onRequestCouncilPaywall,
  onAbort,
}) => {
  const [prompt, setPrompt] = useState<string>('');
  const [depthMode, setDepthMode] = useState<ConsensusDepthMode>('fast');
  const [leadModel, setLeadModel] = useState<string>(DEFAULT_COUNCIL_MEMBERS[0]);
  const [internalEngine, setInternalEngine] = useState<OmniEngine>('gpt-oss-120b');
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [contextPreviewOpen, setContextPreviewOpen] = useState<boolean>(false);
  const [pickerSearch, setPickerSearch] = useState<string>('');
  const [highlightedIdx, setHighlightedIdx] = useState<number>(0);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const chosenEngine = selectedEngine ?? internalEngine;
  const setChosenEngine = (engine: OmniEngine) => {
    setInternalEngine(engine);
    onEngineChange?.(engine);
  };

  useEffect(() => {
    if (draftPrompt) {
      setPrompt(draftPrompt);
      onDraftPromptConsumed?.();
      setTimeout(() => textareaRef.current?.focus(), 20);
    }
  }, [draftPrompt]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  }, [prompt]);

  useEffect(() => {
    const onGlobalKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPickerOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  useEffect(() => {
    if (pickerOpen) {
      setHighlightedIdx(0);
      setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [pickerOpen]);

  const hasCouncilAccess =
    developerMode ||
    routingPolicy === 'local_only' ||
    Boolean(billingStatus?.isSubscribed) ||
    (billingStatus?.creditsRemaining ?? 0) > 0;

  const isEngineLocked = (engine: OmniEngine): boolean => {
    if (hasCouncilAccess || isOllamaEngine(engine) || isCustomEngine(engine)) return false;
    if (engine === 'council_pro') return true;
    const resolved = resolveModelKey(engine);
    return Boolean(resolved && !isFree(resolved));
  };

  const pickerEntries = useMemo<PickerEntry[]>(() => {
    const entries: PickerEntry[] = [];

    // Ollama models first (explicitly marking Remote vs Local)
    const remoteOllama = Boolean(ollamaStatus?.isRemote);
    const ollamaAllowed = !remoteOllama || routingPolicy !== 'local_only';
    if (ollamaStatus?.models && ollamaStatus.models.length > 0) {
      for (const m of ollamaStatus.models) {
        entries.push({
          id: `ollama:${m.id}`,
          label: `${m.name}`,
          subtitle: `${remoteOllama ? 'Remote Ollama' : 'Local Ollama'}${m.parameterSize ? ` · ${m.parameterSize}` : ''}${m.quantization ? ` · ${m.quantization}` : ''}`,
          badge: remoteOllama ? 'REMOTE' : 'LOCAL',
          locked: false,
          allowedByPolicy: ollamaAllowed,
        });
      }
    } else {
      entries.push({
        id: 'ollama',
        label: remoteOllama ? 'Ollama Remote (Auto)' : 'Ollama Local (Auto)',
        subtitle: remoteOllama
          ? `Remote host ${ollamaStatus?.baseUrl}`
          : ollamaStatus?.ok
            ? 'Connected (pull a model via `ollama pull ...`)'
            : 'Offline endpoint at 127.0.0.1:11434',
        badge: remoteOllama ? 'REMOTE' : 'LOCAL',
        locked: false,
        allowedByPolicy: ollamaAllowed,
      });
    }

    // Custom OpenAI-Compatible Endpoint (DeepSeek-R1 via NVIDIA NIM / GitHub Models / Official DeepSeek / LM Studio)
    const customModel = (customEndpoint?.modelId || '').trim() || 'deepseek-ai/deepseek-r1';
    const customLoopback = isLoopbackOllamaUrl(customEndpoint?.baseUrl);
    const customPaid = Boolean(customEndpoint?.isPaid);
    const customAllowed =
      (customLoopback || routingPolicy !== 'local_only') &&
      (!customPaid || routingPolicy !== 'free_cloud');
    entries.push({
      id: 'custom',
      label: `Custom: ${customModel}`,
      subtitle: customEndpoint?.apiKeyConfigured
        ? `${customLoopback ? 'Local custom host' : 'OpenAI-compatible endpoint'} (${customEndpoint.baseUrl || 'configured'})`
        : 'Set free NVIDIA NIM / GitHub Models DeepSeek-R1 key in Models & Settings',
      badge: `${customLoopback ? 'LOCAL' : customPaid ? 'PAID BYOK' : 'FREE BYOK'} · Custom`,
      locked: false,
      allowedByPolicy: customAllowed,
    });

    // Cloud models
    for (const key of MODEL_KEYS) {
      const m = MODEL_CATALOG[key];
      const allowed = isPolicyAllowed(routingPolicy, m.provider, m.tier);
      const locked = !hasCouncilAccess && m.tier === 'pro';
      entries.push({
        id: key,
        label: m.shortName,
        subtitle: m.strengths,
        badge: `${m.tier === 'free' ? 'FREE' : locked ? 'LOCKED' : 'PRO'} · ${m.provider === 'groq' ? 'Groq' : 'OpenRouter'}`,
        locked,
        allowedByPolicy: allowed,
      });
    }

    // Council entry (Review / Multi-Model)
    entries.push({
      id: 'council_pro',
      label: routingPolicy === 'local_only' ? 'Local Council Review (Ollama)' : 'OmniFree Council (MoA)',
      subtitle:
        routingPolicy === 'local_only'
          ? 'Draft + offline review on local Ollama'
          : DEFAULT_COUNCIL_MEMBERS.map((k) => MODEL_CATALOG[k].shortName).join(' + '),
      badge: routingPolicy === 'local_only' ? 'LOCAL' : hasCouncilAccess ? 'COUNCIL' : 'LOCKED',
      locked: routingPolicy !== 'local_only' && !hasCouncilAccess,
      allowedByPolicy: true,
    });

    const q = pickerSearch.trim().toLowerCase();
    return entries.filter(
      (item) =>
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.badge.toLowerCase().includes(q)
    );
  }, [ollamaStatus, customEndpoint?.baseUrl, customEndpoint?.modelId, customEndpoint?.isPaid, customEndpoint?.apiKeyConfigured, routingPolicy, hasCouncilAccess, pickerSearch]);

  const handleSelectEntry = (entry: PickerEntry) => {
    if (!entry.allowedByPolicy) return;
    if (entry.locked) {
      onRequestCouncilPaywall?.();
      setPickerOpen(false);
      return;
    }
    setChosenEngine(entry.id);
    setPickerOpen(false);
    textareaRef.current?.focus();
  };

  const handleSend = async () => {
    const submitted = prompt.trim();
    if (!submitted || disabled) return;

    if (isEngineLocked(chosenEngine)) {
      onRequestCouncilPaywall?.();
      return;
    }

    setPrompt('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    const ok = await onSend(
      submitted,
      depthMode,
      leadModel,
      [...DEFAULT_COUNCIL_MEMBERS],
      chosenEngine,
      routingPolicy,
      attachedPaths,
      { useReviewedFingerprint: contextPreviewOpen }
    );

    // Keep user's draft if send fails or the provider is unavailable.
    if (ok === false) {
      setPrompt((current) => (current.trim().length === 0 ? submitted : current));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Protect multilingual / Bangla IME composition from premature Enter submission.
    if (e.nativeEvent.isComposing || (e as any).keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handlePickerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setPickerOpen(false);
      textareaRef.current?.focus();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => Math.min(pickerEntries.length - 1, prev + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => Math.max(0, prev - 1));
      return;
    }
    if (e.key === 'Enter' && pickerEntries[highlightedIdx]) {
      e.preventDefault();
      handleSelectEntry(pickerEntries[highlightedIdx]);
    }
  };

  const policyOptions: Array<{ value: RoutingPolicy; label: string }> = [
    { value: 'local_only', label: 'Local only' },
    { value: 'free_cloud', label: 'Free cloud allowed' },
    { value: 'paid_cloud', label: 'Paid cloud allowed' },
  ];

  const activeEntryLabel = (() => {
    const found = pickerEntries.find((e) => e.id === chosenEngine);
    if (found) return found.label;
    if (isOllamaEngine(chosenEngine)) return `Ollama: ${chosenEngine.replace(/^ollama:/, '') || 'auto'}`;
    return chosenEngine;
  })();

  const isUnassignedWithOpenProject = Boolean(projectSummary && !activeSessionProjectPath);
  const isMismatchedProject = Boolean(outboundPreview?.projectMismatch);

  return (
    <div style={{ padding: '10px 18px 18px 18px', display: 'flex', justifyContent: 'center' }}>
      <div
        className="omni-reading-column"
        style={{
          background: 'var(--omni-surface)',
          border: '1px solid var(--omni-border)',
          borderRadius: '12px',
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          position: 'relative',
        }}
      >
        {/* Workspace & Outbound Context Guard Bar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            paddingBottom: '6px',
            borderBottom: '1px solid var(--omni-border-subtle)',
            fontSize: '12px',
            color: 'var(--omni-text-muted)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {projectSummary && !isUnassignedWithOpenProject && !isMismatchedProject && onToggleIncludeProjectSearch && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeProjectSearch}
                  onChange={(e) => onToggleIncludeProjectSearch(e.target.checked)}
                />
                <span>Include project search ({projectSummary.name})</span>
              </label>
            )}
            {isUnassignedWithOpenProject && projectSummary && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--omni-text-muted)' }}>
                <span>Unlinked chat ({projectSummary.name} omitted)</span>
                {onLinkSessionToActiveProject && (
                  <button
                    type="button"
                    onClick={onLinkSessionToActiveProject}
                    style={{
                      background: 'var(--omni-bg)',
                      border: '1px solid var(--omni-border)',
                      color: 'var(--omni-accent)',
                      borderRadius: '5px',
                      padding: '1px 7px',
                      fontSize: '11.5px',
                      cursor: 'pointer',
                    }}
                  >
                    Link to {projectSummary.name}
                  </button>
                )}
              </span>
            )}
            {isMismatchedProject && outboundPreview?.sessionProjectPath && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--omni-warning)' }}>
                <span>
                  Chat linked to {outboundPreview.sessionProjectPath.split(/[\\/]/).pop()} (open folder omitted)
                </span>
                {projectSummary && onLinkSessionToActiveProject && (
                  <button
                    type="button"
                    onClick={onLinkSessionToActiveProject}
                    style={{
                      background: 'var(--omni-bg)',
                      border: '1px solid var(--omni-border)',
                      color: 'var(--omni-accent)',
                      borderRadius: '5px',
                      padding: '1px 7px',
                      fontSize: '11.5px',
                      cursor: 'pointer',
                    }}
                  >
                    Switch link to {projectSummary.name}
                  </button>
                )}
              </span>
            )}
            {routingPolicy !== 'local_only' && ((projectSummary && includeProjectSearch && !isUnassignedWithOpenProject && !isMismatchedProject) || attachedPaths.length > 0) && (
              <span style={{ color: 'var(--omni-warning)' }}>
                Excerpts will be sent to cloud route
              </span>
            )}
          </div>

          {onPreviewContext && (
            <button
              type="button"
              onClick={() => {
                const next = !contextPreviewOpen;
                setContextPreviewOpen(next);
                if (next) void onPreviewContext(prompt);
              }}
              style={{
                background: 'transparent',
                border: '1px solid var(--omni-border)',
                color: 'var(--omni-accent)',
                borderRadius: '6px',
                padding: '2px 8px',
                fontSize: '12px',
                cursor: 'pointer',
              }}
            >
              {contextPreviewOpen ? 'Hide Context Preview' : 'Preview Outbound Context'}
            </button>
          )}
        </div>

        {previewStaleNotice && (
          <div
            style={{
              padding: '8px 10px',
              borderRadius: '8px',
              border: '1px solid var(--omni-warning-border)',
              background: 'var(--omni-warning-bg)',
              color: 'var(--omni-warning)',
              fontSize: '12px',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <span>{previewStaleNotice}</span>
            <div style={{ display: 'flex', gap: '6px' }}>
              {onPreviewContext && (
                <button
                  type="button"
                  onClick={() => {
                    setContextPreviewOpen(true);
                    void onPreviewContext(prompt);
                  }}
                  style={{
                    padding: '3px 8px',
                    borderRadius: '5px',
                    border: 'none',
                    background: 'var(--omni-accent-strong)',
                    color: '#FFFFFF',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Refresh Preview
                </button>
              )}
              {prompt.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const text = prompt.trim();
                    setPrompt('');
                    void onSend(
                      text,
                      depthMode,
                      leadModel,
                      [...DEFAULT_COUNCIL_MEMBERS],
                      chosenEngine,
                      routingPolicy,
                      attachedPaths,
                      { useReviewedFingerprint: contextPreviewOpen, allowUnreviewedFallback: true }
                    );
                  }}
                  style={{
                    padding: '3px 8px',
                    borderRadius: '5px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    color: 'var(--omni-text)',
                    fontSize: '11.5px',
                    cursor: 'pointer',
                  }}
                >
                  Allow fallback send
                </button>
              )}
            </div>
          </div>
        )}

        {contextPreviewOpen && outboundPreview && (
          <div
            style={{
              background: 'var(--omni-bg)',
              border: '1px solid var(--omni-border)',
              borderRadius: '8px',
              padding: '8px 10px',
              fontSize: '12px',
              maxHeight: '190px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '5px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <strong style={{ color: 'var(--omni-text)' }}>
                Destination: {outboundPreview.destinationSummary}
              </strong>
              <span style={{ color: outboundPreview.isExternalDestination ? 'var(--omni-warning)' : 'var(--omni-accent)', fontSize: '11.5px' }}>
                {outboundPreview.isExternalDestination ? 'External route' : 'Loopback local'}
              </span>
            </div>

            {Array.isArray(outboundPreview.fallbackDestinations) && outboundPreview.fallbackDestinations.length > 0 && (
              <div style={{ color: 'var(--omni-text-muted)', fontSize: '11.5px' }}>
                Fallback destinations: {outboundPreview.fallbackDestinations.join(', ')}
              </div>
            )}

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', color: 'var(--omni-text-muted)', fontSize: '11.5px' }}>
              <span>History turns: {outboundPreview.historyTurnsIncluded ?? 0}</span>
              <span>
                Custom Instructions: {outboundPreview.customInstructionsActive ? `On (${outboundPreview.customInstructionsVisibility})` : 'Off / excluded for route'}
              </span>
              <span>Saved Memory: {outboundPreview.memoryEnabled ? `${(outboundPreview.usedMemories || []).length} matched` : 'Off'}</span>
            </div>

            {outboundPreview.containsLocalOnlyContext && (
              <div style={{ color: 'var(--omni-warning)', fontSize: '11.5px' }}>
                Local-only context active in this outbound request.
              </div>
            )}

            {Array.isArray(outboundPreview.usedMemories) && outboundPreview.usedMemories.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div style={{ fontWeight: 600, color: 'var(--omni-text)' }}>
                  Saved Memories included ({outboundPreview.usedMemories.length}):
                </div>
                {outboundPreview.usedMemories.map((mem) => (
                  <div key={mem.id} style={{ color: 'var(--omni-accent)', fontSize: '11.5px' }}>
                    [{mem.scope} · {mem.visibility}] {mem.title}
                  </div>
                ))}
              </div>
            )}

            <div style={{ fontWeight: 600, color: 'var(--omni-text)' }}>
              Workspace excerpts ({outboundPreview.citations.length}):
            </div>
            {outboundPreview.citations.length === 0 ? (
              <span style={{ color: 'var(--omni-text-muted)' }}>No workspace files matched or attached for this prompt.</span>
            ) : (
              outboundPreview.citations.map((cit) => (
                <div key={cit.id} style={{ fontFamily: 'var(--omni-font-mono)', color: 'var(--omni-accent)' }}>
                  [{cit.sourceType}] {cit.relativePath}:{cit.startLine}-{cit.endLine}
                </div>
              ))
            )}
          </div>
        )}

        {/* Attached files strip */}
        {attachedPaths.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', paddingBottom: '4px', borderBottom: '1px solid var(--omni-border-subtle)' }}>
            {attachedPaths.map((p) => (
              <span
                key={p}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  fontFamily: 'var(--omni-font-mono)',
                  padding: '2px 8px',
                  borderRadius: '6px',
                  background: 'var(--omni-bg)',
                  border: '1px solid var(--omni-border)',
                  color: 'var(--omni-accent)',
                }}
              >
                <span>{p.split(/[\\/]/).pop()}</span>
                {onRemoveAttachment && (
                  <button
                    type="button"
                    aria-label={`Remove attachment ${p}`}
                    onClick={() => onRemoveAttachment(p)}
                    style={{ background: 'transparent', border: 'none', color: 'var(--omni-text-muted)', cursor: 'pointer', fontSize: '12px' }}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        {/* Expandable Input */}
        <textarea
          ref={textareaRef}
          rows={1}
          aria-label="Prompt input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder="Ask about your project or paste code/notes (Shift+Enter for newline)..."
          style={{
            width: '100%',
            background: 'transparent',
            border: 'none',
            color: 'var(--omni-text)',
            fontSize: '15px',
            lineHeight: 1.6,
            resize: 'none',
            outline: 'none',
            fontFamily: 'var(--omni-font-sans)',
            maxHeight: '180px',
            overflowY: 'auto',
          }}
        />

        {/* Toolbar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', position: 'relative' }}>
            {onSelectAttachments && (
              <button
                type="button"
                onClick={onSelectAttachments}
                style={{
                  background: 'var(--omni-bg)',
                  border: '1px solid var(--omni-border)',
                  color: 'var(--omni-text-secondary)',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '13px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                + Attach
              </button>
            )}

            <select
              aria-label="Routing policy"
              value={routingPolicy}
              onChange={(e) => onRoutingPolicyChange?.(e.target.value as RoutingPolicy)}
              style={{
                background: 'var(--omni-bg)',
                border: '1px solid var(--omni-border)',
                color: 'var(--omni-text)',
                borderRadius: '6px',
                padding: '5px 8px',
                fontSize: '13px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {policyOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                setPickerOpen((prev) => !prev);
                setAdvancedOpen(false);
              }}
              aria-expanded={pickerOpen}
              style={{
                background: 'var(--omni-bg)',
                border: '1px solid var(--omni-border)',
                color: 'var(--omni-text)',
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '13px',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              {activeEntryLabel} ▼
            </button>

            <button
              type="button"
              onClick={() => {
                setAdvancedOpen((prev) => !prev);
                setPickerOpen(false);
              }}
              aria-expanded={advancedOpen}
              style={{
                background: advancedOpen ? 'var(--omni-accent-bg)' : 'transparent',
                border: '1px solid var(--omni-border)',
                color: advancedOpen ? 'var(--omni-accent)' : 'var(--omni-text-muted)',
                borderRadius: '6px',
                padding: '5px 9px',
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              Advanced
            </button>

            {/* Searchable Keyboard Model Picker */}
            {pickerOpen && (
              <div
                role="dialog"
                aria-label="Model picker"
                style={{
                  position: 'absolute',
                  bottom: '40px',
                  left: 0,
                  width: '340px',
                  maxWidth: '88vw',
                  background: 'var(--omni-surface)',
                  border: '1px solid var(--omni-border)',
                  borderRadius: '10px',
                  padding: '8px',
                  boxShadow: '0 14px 32px rgba(0, 0, 0, 0.45)',
                  zIndex: 200,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <input
                  ref={searchInputRef}
                  type="text"
                  aria-label="Search models"
                  placeholder="Search models (Esc to close)..."
                  value={pickerSearch}
                  onChange={(e) => {
                    setPickerSearch(e.target.value);
                    setHighlightedIdx(0);
                  }}
                  onKeyDown={handlePickerKeyDown}
                  style={{
                    width: '100%',
                    background: 'var(--omni-bg)',
                    border: '1px solid var(--omni-border)',
                    borderRadius: '6px',
                    padding: '7px 10px',
                    color: 'var(--omni-text)',
                    fontSize: '13px',
                  }}
                />
                <div role="listbox" style={{ maxHeight: '280px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  {pickerEntries.map((entry, idx) => {
                    const isHighlighted = idx === highlightedIdx;
                    const isSelected = chosenEngine === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={!entry.allowedByPolicy}
                        onClick={() => handleSelectEntry(entry)}
                        style={{
                          textAlign: 'left',
                          padding: '7px 9px',
                          borderRadius: '6px',
                          border: isSelected || isHighlighted ? '1px solid var(--omni-accent-border)' : '1px solid transparent',
                          background: isHighlighted ? 'var(--omni-elevated)' : isSelected ? 'var(--omni-accent-bg)' : 'transparent',
                          color: entry.allowedByPolicy ? 'var(--omni-text)' : 'var(--omni-text-faint)',
                          cursor: entry.allowedByPolicy ? 'pointer' : 'not-allowed',
                          opacity: entry.allowedByPolicy ? 1 : 0.55,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600 }}>
                          <span>{entry.label}</span>
                          <span style={{ fontSize: '11px', color: entry.locked ? 'var(--omni-warning)' : 'var(--omni-accent)' }}>
                            {entry.badge}
                          </span>
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>
                          {entry.allowedByPolicy ? entry.subtitle : `Blocked by ${routingPolicy.replace('_', ' ')} policy`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Advanced Popover */}
            {advancedOpen && (
              <div
                style={{
                  position: 'absolute',
                  bottom: '40px',
                  left: '140px',
                  width: '280px',
                  background: 'var(--omni-surface)',
                  border: '1px solid var(--omni-border)',
                  borderRadius: '10px',
                  padding: '10px',
                  boxShadow: '0 14px 32px rgba(0, 0, 0, 0.45)',
                  zIndex: 200,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '13px',
                }}
              >
                <div style={{ fontWeight: 600, color: 'var(--omni-text)' }}>Advanced Options</div>
                {onToggleUseMemory && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--omni-text-secondary)', fontSize: '12px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={useMemory}
                      onChange={(e) => onToggleUseMemory(e.target.checked)}
                    />
                    <span>Include Saved Memory in this request</span>
                  </label>
                )}
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', color: 'var(--omni-text-muted)', fontSize: '12px' }}>
                  Response Length
                  <select
                    aria-label="Response length"
                    value={responseLength}
                    onChange={(e) => onResponseLengthChange?.(e.target.value as ResponseLengthMode)}
                    style={{
                      padding: '6px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-bg)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                    }}
                  >
                    <option value="standard">Standard (4,096 tokens)</option>
                    <option value="long">Long (8,192 tokens · GPT-OSS 120B)</option>
                  </select>
                  <span style={{ fontSize: '11.5px', color: 'var(--omni-text-faint)', lineHeight: 1.4 }}>
                    {responseLength === 'long'
                      ? supportsLongOutput(chosenEngine)
                        ? '8,192 output tokens active for GPT-OSS 120B.'
                        : 'Standard model budget applies on this route; 8,192 Long applies on GPT-OSS 120B.'
                      : 'Standard 4,096 output budget active.'}
                  </span>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', color: 'var(--omni-text-muted)', fontSize: '12px' }}>
                  Council Depth
                  <select
                    value={depthMode}
                    onChange={(e) => setDepthMode(e.target.value as ConsensusDepthMode)}
                    style={{
                      padding: '6px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-bg)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                    }}
                  >
                    <option value="fast">Fast Synthesis</option>
                    <option value="deep">Deep Debate (Critique Pass)</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', color: 'var(--omni-text-muted)', fontSize: '12px' }}>
                  Council Synthesizer
                  <select
                    value={leadModel}
                    onChange={(e) => setLeadModel(e.target.value)}
                    style={{
                      padding: '6px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-bg)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                    }}
                  >
                    {DEFAULT_COUNCIL_MEMBERS.map((k) => (
                      <option key={k} value={k}>
                        {MODEL_CATALOG[k].shortName}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>

          {/* Right Destination + Send / Stop */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {destinationLabel && (
              <span style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>
                -&gt; {destinationLabel}
              </span>
            )}

            {disabled && onAbort ? (
              <button
                type="button"
                onClick={onAbort}
                style={{
                  padding: '7px 16px',
                  borderRadius: '6px',
                  background: 'var(--omni-danger-strong)',
                  color: '#FFFFFF',
                  border: 'none',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: '14px',
                }}
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={!prompt.trim() || disabled}
                style={{
                  padding: '7px 16px',
                  borderRadius: '6px',
                  background: prompt.trim() && !disabled ? 'var(--omni-accent-strong)' : 'var(--omni-control)',
                  color: prompt.trim() && !disabled ? '#FFFFFF' : 'var(--omni-text-muted)',
                  border: 'none',
                  cursor: prompt.trim() && !disabled ? 'pointer' : 'not-allowed',
                  fontWeight: 600,
                  fontSize: '14px',
                }}
              >
                Send
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
