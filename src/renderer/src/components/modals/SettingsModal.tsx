import React, { useEffect, useRef, useState } from 'react';
import { CUSTOM_ENDPOINT_PRESETS } from '../../../../shared/models';
import type {
  BillingStatus,
  CustomInstructions,
  CustomProviderPresetId,
  MemoryVisibility,
  ModelAvailabilityInfo,
  OllamaStatus,
  ProviderId,
  RoutingPolicy,
  RuntimeProvider,
  UniversalAppSettings,
} from '../../../../shared/types';

export type SettingsTab = 'models' | 'memory' | 'appearance' | 'general' | 'labs';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  settings: UniversalAppSettings;
  customInstructions?: CustomInstructions;
  onSaveCustomInstructions?: (instructions: CustomInstructions) => Promise<{ ok: boolean; error?: string; instructions?: CustomInstructions }>;
  onOpenMemoryInspector?: () => void;
  ollamaStatus?: OllamaStatus;
  onRefreshOllama?: (baseUrl?: string) => Promise<OllamaStatus | null>;
  onUpdateSettings: (updates: Partial<UniversalAppSettings>) => Promise<UniversalAppSettings | void> | void;
  onOpenLogin: (id: ProviderId) => void;
  onClearSession: (id: ProviderId) => void;
  onBillingUpdated?: (status: BillingStatus) => void;
  onOpenOnboarding?: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  initialTab = 'models',
  onClose,
  settings,
  customInstructions,
  onSaveCustomInstructions,
  onOpenMemoryInspector,
  ollamaStatus,
  onRefreshOllama,
  onUpdateSettings,
  onOpenLogin,
  onClearSession,
  onBillingUpdated,
  onOpenOnboarding,
}) => {
  void onOpenLogin;
  void onClearSession;

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [groqKey, setGroqKey] = useState('');
  const [openrouterKey, setOpenrouterKey] = useState('');
  const [customKey, setCustomKey] = useState('');
  const [customPreset, setCustomPreset] = useState<CustomProviderPresetId>(settings.customProviderPreset || 'nvidia_nim');
  const [customBaseUrl, setCustomBaseUrl] = useState(settings.customBaseUrl ?? 'https://integrate.api.nvidia.com/v1');
  const [customModelId, setCustomModelId] = useState(settings.customModelId ?? 'deepseek-ai/deepseek-r1');
  const [customIsPaid, setCustomIsPaid] = useState(Boolean(settings.customIsPaid));
  const [pullingModel, setPullingModel] = useState<string | null>(null);
  const [ollamaUrl, setOllamaUrl] = useState(settings.ollamaBaseUrl || 'http://127.0.0.1:11434');
  const [capInput, setCapInput] = useState(String(settings.monthlyCloudCapUsd ?? 5));
  const [licenseInput, setLicenseInput] = useState('');
  const resolvedCI = customInstructions || settings.customInstructions || {
    enabled: false,
    aboutUser: '',
    responseStyle: '',
    visibility: 'local_only' as MemoryVisibility,
  };
  const [ciEnabled, setCiEnabled] = useState<boolean>(Boolean(resolvedCI.enabled));
  const [ciAboutUser, setCiAboutUser] = useState<string>(resolvedCI.aboutUser || '');
  const [ciResponseStyle, setCiResponseStyle] = useState<string>(resolvedCI.responseStyle || '');
  const [ciVisibility, setCiVisibility] = useState<MemoryVisibility>(resolvedCI.visibility === 'all_routes' ? 'all_routes' : 'local_only');
  const [billingStatus, setBillingStatus] = useState<BillingStatus>({
    isSubscribed: false,
    tier: 'free',
    planName: 'OmniFree Demo Standard (Free Tier)',
    creditsRemaining: 0,
  });
  const [statusNotice, setStatusNotice] = useState('');
  const [testing, setTesting] = useState<RuntimeProvider | null>(null);
  const [availability, setAvailability] = useState<ModelAvailabilityInfo[]>([]);
  const [legacyBridgeEnabled, setLegacyBridgeEnabled] = useState<boolean>(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, isOpen]);

  useEffect(() => {
    setOllamaUrl(settings.ollamaBaseUrl || 'http://127.0.0.1:11434');
    setCapInput(String(settings.monthlyCloudCapUsd ?? 5));
    setCustomPreset(settings.customProviderPreset || 'nvidia_nim');
    setCustomBaseUrl(settings.customBaseUrl ?? 'https://integrate.api.nvidia.com/v1');
    setCustomModelId(settings.customModelId ?? 'deepseek-ai/deepseek-r1');
    setCustomIsPaid(Boolean(settings.customIsPaid));
  }, [
    settings.ollamaBaseUrl,
    settings.monthlyCloudCapUsd,
    settings.customProviderPreset,
    settings.customBaseUrl,
    settings.customModelId,
    settings.customIsPaid,
  ]);

  useEffect(() => {
    const src = customInstructions || settings.customInstructions;
    if (src) {
      setCiEnabled(Boolean(src.enabled));
      setCiAboutUser(src.aboutUser || '');
      setCiResponseStyle(src.responseStyle || '');
      setCiVisibility(src.visibility === 'all_routes' ? 'all_routes' : 'local_only');
    }
  }, [isOpen, customInstructions, settings.customInstructions]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    window.electronAPI?.billingGetStatus?.().then((st) => st && setBillingStatus(st)).catch(() => {});
    window.electronAPI?.modelsGetAvailability?.().then((rows) => Array.isArray(rows) && setAvailability(rows)).catch(() => {});
    window.electronAPI?.getAntigravityBridgeStatus?.().then((st) => setLegacyBridgeEnabled(Boolean(st?.status?.legacyDomEnabled))).catch(() => {});
  }, [isOpen, settings.groqApiKeyConfigured, settings.openrouterApiKeyConfigured, settings.customApiKeyConfigured]);

  if (!isOpen) return null;

  const handleSaveCloudKeys = async () => {
    const payload: Partial<UniversalAppSettings> = {};
    if (groqKey.trim()) payload.groqApiKey = groqKey.trim();
    if (openrouterKey.trim()) payload.openrouterApiKey = openrouterKey.trim();
    if (customKey.trim()) payload.customApiKey = customKey.trim();
    if (!payload.groqApiKey && !payload.openrouterApiKey && !payload.customApiKey) {
      setStatusNotice('Enter a key above or click Clear next to a configured provider.');
      return;
    }
    const saved = await onUpdateSettings(payload);
    setGroqKey('');
    setOpenrouterKey('');
    setCustomKey('');
    const st = (saved && typeof saved === 'object' ? saved.secretStorageStatus : undefined) ?? settings.secretStorageStatus;
    setStatusNotice(
      st?.warning ?? (st?.persistent ? 'API key(s) encrypted and saved via OS keyring.' : 'API key(s) held in memory for this session only.')
    );
    const rows = await window.electronAPI?.modelsGetAvailability?.();
    if (Array.isArray(rows)) setAvailability(rows);
  };

  const handleClearKey = async (provider: 'groq' | 'openrouter' | 'custom') => {
    await onUpdateSettings(
      provider === 'groq'
        ? { groqApiKey: '' }
        : provider === 'openrouter'
          ? { openrouterApiKey: '' }
          : { customApiKey: '' }
    );
    if (provider === 'groq') setGroqKey('');
    else if (provider === 'openrouter') setOpenrouterKey('');
    else setCustomKey('');
    const label = provider === 'groq' ? 'Groq' : provider === 'openrouter' ? 'OpenRouter' : 'Custom endpoint';
    setStatusNotice(`${label} API key cleared.`);
    const rows = await window.electronAPI?.modelsGetAvailability?.();
    if (Array.isArray(rows)) setAvailability(rows);
  };

  const handleSaveCustomEndpoint = async () => {
    const payload: Partial<UniversalAppSettings> = {
      customProviderPreset: customPreset,
      customBaseUrl: customBaseUrl.trim(),
      customModelId: customModelId.trim(),
      customIsPaid,
    };
    if (customKey.trim()) payload.customApiKey = customKey.trim();
    await onUpdateSettings(payload);
    setCustomKey('');
    setStatusNotice(`Saved custom endpoint (${customModelId.trim() || 'no model ID set'}).`);
    const rows = await window.electronAPI?.modelsGetAvailability?.();
    if (Array.isArray(rows)) setAvailability(rows);
  };

  const handlePullOllamaModel = async (modelTag: string) => {
    setPullingModel(modelTag);
    setStatusNotice(`Pulling ${modelTag} via local Ollama daemon (first download can take a few minutes)...`);
    try {
      const res = await window.electronAPI?.ollamaPullModel?.(modelTag, ollamaUrl.trim());
      if (res?.ok) {
        await onRefreshOllama?.(ollamaUrl.trim());
        setStatusNotice(`Ollama pulled ${modelTag} and selected it as your preferred local model.`);
      } else {
        setStatusNotice(`Ollama pull failed: ${res?.error || 'Ensure Ollama is running locally (ollama serve).'}`);
      }
    } finally {
      setPullingModel(null);
    }
  };

  const handleTestProvider = async (provider: RuntimeProvider) => {
    setTesting(provider);
    setStatusNotice(`Checking ${provider}...`);
    try {
      const key =
        provider === 'groq'
          ? groqKey.trim()
          : provider === 'openrouter'
            ? openrouterKey.trim()
            : provider === 'custom'
              ? customKey.trim()
              : undefined;
      const base =
        provider === 'ollama'
          ? ollamaUrl.trim()
          : provider === 'custom'
            ? customBaseUrl.trim()
            : undefined;
      const modelId = provider === 'custom' ? customModelId.trim() : undefined;
      if (provider === 'ollama') {
        await onUpdateSettings({ ollamaBaseUrl: base });
        await onRefreshOllama?.(base);
      }
      const res = await window.electronAPI?.settingsTestProvider?.(provider, key || undefined, base, modelId);
      if (res?.ok) {
        setStatusNotice(`${provider} connected (${res.models.length} model(s) listed).`);
      } else {
        setStatusNotice(`${provider} failed: ${res?.error || 'unreachable'}`);
      }
      const rows = await window.electronAPI?.modelsGetAvailability?.({
        groqKey: groqKey.trim() || undefined,
        openrouterKey: openrouterKey.trim() || undefined,
        ollamaBaseUrl: ollamaUrl.trim() || undefined,
        customApiKey: customKey.trim() || undefined,
        customBaseUrl: customBaseUrl.trim() || undefined,
        customModelId: customModelId.trim() || undefined,
      });
      if (Array.isArray(rows)) setAvailability(rows);
    } finally {
      setTesting(null);
    }
  };

  const handleSaveCap = async () => {
    const num = Number(capInput);
    const sanitized = Number.isFinite(num) && num >= 0 ? num : 5;
    await onUpdateSettings({ monthlyCloudCapUsd: sanitized });
    setStatusNotice(`Monthly paid-cloud cap set to $${sanitized.toFixed(2)}.`);
  };

  const handleSaveInstructions = async () => {
    const next: CustomInstructions = {
      enabled: ciEnabled,
      aboutUser: ciAboutUser,
      responseStyle: ciResponseStyle,
      visibility: ciVisibility,
    };
    if (onSaveCustomInstructions) {
      const res = await onSaveCustomInstructions(next);
      if (res.ok) {
        setStatusNotice('Saved Custom Instructions.');
      } else {
        setStatusNotice(res.error || 'Failed to save Custom Instructions.');
      }
      return;
    }
    try {
      await onUpdateSettings({ customInstructions: next });
      setStatusNotice('Saved Custom Instructions.');
    } catch (err: any) {
      setStatusNotice(String(err?.message || err));
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'models', label: 'Models & Health' },
    { id: 'memory', label: 'Memory & Instructions' },
    { id: 'appearance', label: 'Appearance & Fonts' },
    { id: 'general', label: 'Routing & General' },
    { id: 'labs', label: 'Developer & Labs' },
  ];

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-modal="true"
      aria-label="Workstation Settings and Model Health"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        maxWidth: 'none',
        maxHeight: 'none',
        margin: 0,
        padding: 0,
        border: 0,
        color: 'inherit',
        background: 'var(--omni-modal-backdrop)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1100,
      }}
    >
      <div
        style={{
          width: '720px',
          maxWidth: '94vw',
          height: '600px',
          maxHeight: '90vh',
          background: 'var(--omni-surface)',
          border: '1px solid var(--omni-border)',
          borderRadius: '12px',
          color: 'var(--omni-text)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--omni-border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ fontSize: '18px', fontWeight: 600, margin: 0 }}>Models &amp; Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            style={{
              background: 'transparent',
              border: '1px solid var(--omni-border)',
              color: 'var(--omni-text-muted)',
              borderRadius: '6px',
              padding: '4px 10px',
              cursor: 'pointer',
              fontSize: '13px',
            }}
          >
            Close
          </button>
        </div>

        {/* Navigation */}
        <div style={{ display: 'flex', gap: '6px', padding: '10px 20px', borderBottom: '1px solid var(--omni-border-subtle)', flexWrap: 'wrap' }}>
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  border: active ? '1px solid var(--omni-accent-border)' : '1px solid var(--omni-border)',
                  background: active ? 'var(--omni-accent-bg)' : 'transparent',
                  color: active ? 'var(--omni-accent)' : 'var(--omni-text-muted)',
                  fontSize: '13.5px',
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {activeTab === 'models' && (
            <>
              {/* Local Ollama Section */}
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '14px' }}>
                    {ollamaStatus?.isRemote ? 'Remote Ollama Endpoint' : 'Local Inference (Ollama)'}
                  </strong>
                  <span style={{ fontSize: '12px', color: ollamaStatus?.ok ? (ollamaStatus.isRemote ? 'var(--omni-warning)' : 'var(--omni-success)') : 'var(--omni-text-muted)' }}>
                    {ollamaStatus?.ok
                      ? ollamaStatus.isRemote
                        ? `Remote (${ollamaStatus.models.length} model(s) - blocked in Local only)`
                        : `Running locally · ${ollamaStatus.models.length} model(s)`
                      : 'Offline / Not detected'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    aria-label="Ollama base URL"
                    value={ollamaUrl}
                    onChange={(e) => setOllamaUrl(e.target.value)}
                    style={{
                      flex: 1,
                      minWidth: '220px',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontFamily: 'var(--omni-font-mono)',
                      fontSize: '13px',
                    }}
                  />
                  <button
                    type="button"
                    disabled={testing === 'ollama'}
                    onClick={() => void handleTestProvider('ollama')}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'var(--omni-accent-strong)',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {testing === 'ollama' ? 'Checking...' : 'Check Ollama'}
                  </button>
                </div>
                {ollamaStatus?.models && ollamaStatus.models.length > 0 && (
                  <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12.5px', color: 'var(--omni-text-muted)' }}>
                    Preferred Local Model
                    <select
                      value={settings.ollamaModel || ollamaStatus.models[0].id}
                      onChange={(e) => void onUpdateSettings({ ollamaModel: e.target.value })}
                      style={{
                        padding: '7px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-surface)',
                        color: 'var(--omni-text)',
                        fontSize: '13px',
                      }}
                    >
                      {ollamaStatus.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}{m.parameterSize ? ` (${m.parameterSize})` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>Quick DeepSeek-R1 local pull:</span>
                  {(['deepseek-r1:1.5b', 'deepseek-r1:7b'] as const).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      disabled={Boolean(pullingModel)}
                      onClick={() => void handlePullOllamaModel(tag)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-surface)',
                        color: 'var(--omni-text)',
                        fontSize: '12px',
                        fontFamily: 'var(--omni-font-mono)',
                        cursor: pullingModel ? 'wait' : 'pointer',
                      }}
                    >
                      {pullingModel === tag ? `Pulling ${tag}...` : `Pull ${tag}`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Cloud Keys */}
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '14px' }}>Cloud Provider Keys (OS Keyring)</strong>
                  <span style={{ fontSize: '12px', color: settings.secretStorageStatus?.persistent ? 'var(--omni-success)' : 'var(--omni-warning)' }}>
                    {settings.secretStorageStatus?.persistent ? `Encrypted (${settings.secretStorageStatus.backend})` : 'Memory-only fallback'}
                  </span>
                </div>

                {/* Groq */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                    <span>Groq API Key {settings.groqApiKeyConfigured ? `(${settings.groqApiKeyMask || 'Configured'})` : '(Not set)'}</span>
                    {settings.groqApiKeyConfigured && (
                      <button type="button" onClick={() => void handleClearKey('groq')} style={{ background: 'transparent', border: 'none', color: 'var(--omni-danger)', cursor: 'pointer', fontSize: '12px' }}>
                        Clear
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="password"
                      placeholder={settings.groqApiKeyConfigured ? 'Enter new Groq key to replace...' : 'gsk_...'}
                      value={groqKey}
                      onChange={(e) => setGroqKey(e.target.value)}
                      style={{
                        flex: 1,
                        padding: '7px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-surface)',
                        color: 'var(--omni-text)',
                        fontFamily: 'var(--omni-font-mono)',
                        fontSize: '13px',
                      }}
                    />
                    <button
                      type="button"
                      disabled={testing === 'groq'}
                      onClick={() => void handleTestProvider('groq')}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-surface)',
                        color: 'var(--omni-text)',
                        fontSize: '13px',
                        cursor: 'pointer',
                      }}
                    >
                      {testing === 'groq' ? 'Testing...' : 'Test'}
                    </button>
                  </div>
                </div>

                {/* OpenRouter */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                    <span>OpenRouter API Key {settings.openrouterApiKeyConfigured ? `(${settings.openrouterApiKeyMask || 'Configured'})` : '(Not set)'}</span>
                    {settings.openrouterApiKeyConfigured && (
                      <button type="button" onClick={() => void handleClearKey('openrouter')} style={{ background: 'transparent', border: 'none', color: 'var(--omni-danger)', cursor: 'pointer', fontSize: '12px' }}>
                        Clear
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="password"
                      placeholder={settings.openrouterApiKeyConfigured ? 'Enter new OpenRouter key to replace...' : 'sk-or-v1-...'}
                      value={openrouterKey}
                      onChange={(e) => setOpenrouterKey(e.target.value)}
                      style={{
                        flex: 1,
                        padding: '7px 10px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-surface)',
                        color: 'var(--omni-text)',
                        fontFamily: 'var(--omni-font-mono)',
                        fontSize: '13px',
                      }}
                    />
                    <button
                      type="button"
                      disabled={testing === 'openrouter'}
                      onClick={() => void handleTestProvider('openrouter')}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-surface)',
                        color: 'var(--omni-text)',
                        fontSize: '13px',
                        cursor: 'pointer',
                      }}
                    >
                      {testing === 'openrouter' ? 'Testing...' : 'Test'}
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => void handleSaveCloudKeys()}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'var(--omni-accent-strong)',
                      color: '#FFFFFF',
                      fontSize: '13.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Save Keys
                  </button>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', color: 'var(--omni-text-muted)' }}>
                    <span>Est. Monthly Cap ($):</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={capInput}
                      onChange={(e) => setCapInput(e.target.value)}
                      style={{ width: '64px', padding: '4px 6px', borderRadius: '6px', border: '1px solid var(--omni-border)', background: 'var(--omni-surface)', color: 'var(--omni-text)', fontSize: '13px' }}
                    />
                    <button type="button" onClick={() => void handleSaveCap()} style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--omni-border)', background: 'var(--omni-surface)', color: 'var(--omni-text)', fontSize: '12px', cursor: 'pointer' }}>
                      Set
                    </button>
                    <span>Est. spent: ${(settings.monthlyCloudSpendUsd ?? 0).toFixed(3)}</span>
                  </div>
                </div>
              </div>

              {/* DeepSeek & Custom OpenAI-Compatible Endpoint */}
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '14px' }}>DeepSeek &amp; Custom OpenAI Endpoint</strong>
                  <span style={{ fontSize: '12px', color: settings.customApiKeyConfigured ? 'var(--omni-success)' : 'var(--omni-text-muted)' }}>
                    {settings.customApiKeyConfigured ? `Key set (${settings.customApiKeyMask || 'Configured'})` : 'Optional free key'}
                  </span>
                </div>
                <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12.5px', color: 'var(--omni-text-muted)' }}>
                  Endpoint Preset
                  <select
                    aria-label="Custom endpoint preset"
                    value={customPreset}
                    onChange={(e) => {
                      const nextId = e.target.value as CustomProviderPresetId;
                      const preset = CUSTOM_ENDPOINT_PRESETS[nextId];
                      setCustomPreset(nextId);
                      setCustomBaseUrl(preset.baseUrl);
                      setCustomModelId(preset.defaultModelId);
                      setCustomIsPaid(preset.isPaid);
                    }}
                    style={{
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                    }}
                  >
                    {Object.values(CUSTOM_ENDPOINT_PRESETS).map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>
                  {CUSTOM_ENDPOINT_PRESETS[customPreset]?.notes}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <input
                    type="text"
                    aria-label="Custom Base URL"
                    placeholder="https://integrate.api.nvidia.com/v1"
                    value={customBaseUrl}
                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                    style={{
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontFamily: 'var(--omni-font-mono)',
                      fontSize: '12.5px',
                    }}
                  />
                  <input
                    type="text"
                    aria-label="Custom Model ID"
                    placeholder="deepseek-ai/deepseek-r1"
                    value={customModelId}
                    onChange={(e) => setCustomModelId(e.target.value)}
                    style={{
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontFamily: 'var(--omni-font-mono)',
                      fontSize: '12.5px',
                    }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px' }}>
                  <span>Endpoint API Key {settings.customApiKeyConfigured ? `(${settings.customApiKeyMask || 'Configured'})` : '(None)'}</span>
                  {settings.customApiKeyConfigured && (
                    <button type="button" onClick={() => void handleClearKey('custom')} style={{ background: 'transparent', border: 'none', color: 'var(--omni-danger)', cursor: 'pointer', fontSize: '12px' }}>
                      Clear
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="password"
                    aria-label="Custom endpoint API key"
                    placeholder={settings.customApiKeyConfigured ? 'Enter new key to replace...' : 'nvapi-... or github_pat_...'}
                    value={customKey}
                    onChange={(e) => setCustomKey(e.target.value)}
                    style={{
                      flex: 1,
                      minWidth: '200px',
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontFamily: 'var(--omni-font-mono)',
                      fontSize: '13px',
                    }}
                  />
                  <button
                    type="button"
                    disabled={testing === 'custom'}
                    onClick={() => void handleTestProvider('custom')}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                      cursor: 'pointer',
                    }}
                  >
                    {testing === 'custom' ? 'Testing...' : 'Test'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveCustomEndpoint()}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'var(--omni-accent-strong)',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Save Endpoint
                  </button>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--omni-text-muted)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={customIsPaid}
                    onChange={(e) => setCustomIsPaid(e.target.checked)}
                  />
                  Paid metered endpoint (blocked when Routing Policy is Free cloud allowed or Local only)
                </label>
              </div>

              {/* Health & Available Models */}
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <strong style={{ fontSize: '14px' }}>Available Models ({availability.length})</strong>
                <div style={{ maxHeight: '190px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  {availability.map((row) => (
                    <div
                      key={row.key}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '6px 8px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border-subtle)',
                        fontSize: '13px',
                      }}
                    >
                      <div>
                        <span style={{ fontWeight: 500 }}>{row.name}</span>
                        <span style={{ marginLeft: '8px', fontFamily: 'var(--omni-font-mono)', fontSize: '12px', color: 'var(--omni-text-muted)' }}>
                          {row.modelId}
                        </span>
                      </div>
                      <span
                        style={{
                          fontSize: '12px',
                          fontWeight: 600,
                          color: row.available === true ? 'var(--omni-success)' : row.available === false ? 'var(--omni-danger)' : 'var(--omni-text-muted)',
                        }}
                      >
                        {row.available === true ? 'Ready' : row.available === false ? 'Unavailable' : 'Unchecked'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTab === 'appearance' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '14px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontWeight: 600 }}>Theme</span>
                <select
                  value={settings.theme || 'system'}
                  onChange={(e) => void onUpdateSettings({ theme: e.target.value as UniversalAppSettings['theme'] })}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    color: 'var(--omni-text)',
                    fontSize: '14px',
                  }}
                >
                  <option value="system">System (Default)</option>
                  <option value="dark">Slate Dark</option>
                  <option value="light">Slate Light</option>
                  <option value="midnight">Midnight</option>
                  <option value="matrix">Matrix (Optional)</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontWeight: 600 }}>Language Preference</span>
                <select
                  value={settings.language || 'bilingual'}
                  onChange={(e) => void onUpdateSettings({ language: e.target.value as UniversalAppSettings['language'] })}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    color: 'var(--omni-text)',
                    fontSize: '14px',
                  }}
                >
                  <option value="bilingual">English + Bangla</option>
                  <option value="en">English</option>
                  <option value="bn">Bangla (বাংলা)</option>
                </select>
              </label>
            </div>
          )}

          {activeTab === 'memory' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13.5px' }}>
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>Saved Memory &amp; Project Context</div>
                    <div style={{ fontSize: '12px', color: 'var(--omni-text-muted)', marginTop: '2px' }}>
                      Explicitly saved facts and project conventions. New items default to Local only.
                    </div>
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      aria-label="Enable Saved Memory"
                      checked={settings.memoryEnabled !== false}
                      onChange={(e) => void onUpdateSettings({ memoryEnabled: e.target.checked })}
                    />
                    <span>{settings.memoryEnabled !== false ? 'Enabled' : 'Disabled'}</span>
                  </label>
                </div>
                {onOpenMemoryInspector && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenMemoryInspector();
                    }}
                    style={{
                      alignSelf: 'flex-start',
                      padding: '6px 12px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-accent)',
                      fontSize: '12.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Manage Memories in Inspector
                  </button>
                )}
              </div>

              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>Custom Instructions (Separate Switch)</div>
                    <div style={{ fontSize: '12px', color: 'var(--omni-text-muted)', marginTop: '2px' }}>
                      Applies independently even when Saved Memory is off. Sent in system instructions.
                    </div>
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      aria-label="Enable Custom Instructions"
                      checked={ciEnabled}
                      onChange={(e) => setCiEnabled(e.target.checked)}
                    />
                    <span>{ciEnabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <span style={{ fontWeight: 600, fontSize: '12.5px' }}>What should OmniFree know about you?</span>
                  <textarea
                    rows={3}
                    maxLength={800}
                    value={ciAboutUser}
                    onChange={(e) => setCiAboutUser(e.target.value)}
                    placeholder="Role, languages (e.g. English + Bangla), preferred stack, domain..."
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                      resize: 'vertical',
                    }}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <span style={{ fontWeight: 600, fontSize: '12.5px' }}>How should OmniFree respond?</span>
                  <textarea
                    rows={3}
                    maxLength={800}
                    value={ciResponseStyle}
                    onChange={(e) => setCiResponseStyle(e.target.value)}
                    placeholder="Concise structure, code block style, verification habits..."
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                      resize: 'vertical',
                    }}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                  <span style={{ fontWeight: 600, fontSize: '12.5px' }}>Custom Instructions Route Visibility</span>
                  <select
                    value={ciVisibility}
                    onChange={(e) => setCiVisibility(e.target.value as MemoryVisibility)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                    }}
                  >
                    <option value="local_only">Local only (default, Ollama / local loopback)</option>
                    <option value="all_routes">Allow external routes (explicit opt-in)</option>
                  </select>
                </label>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={() => void handleSaveInstructions()}
                    style={{
                      padding: '8px 16px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'var(--omni-accent-strong)',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Save Custom Instructions
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'general' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '14px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontWeight: 600 }}>Default Routing Policy</span>
                <select
                  value={settings.routingPolicy || 'free_cloud'}
                  onChange={(e) => void onUpdateSettings({ routingPolicy: e.target.value as RoutingPolicy })}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    color: 'var(--omni-text)',
                    fontSize: '14px',
                  }}
                >
                  <option value="local_only">Local only (Ollama only; blocks cloud retrieval/synthesis)</option>
                  <option value="free_cloud">Free cloud allowed (Ollama + Free Groq/OpenRouter; blocks paid escalation)</option>
                  <option value="paid_cloud">Paid cloud allowed (Allows Pro catalog up to monthly cap)</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <span style={{ fontWeight: 600 }}>Default Council Review Depth</span>
                <select
                  value={settings.defaultDepthMode}
                  onChange={(e) => void onUpdateSettings({ defaultDepthMode: e.target.value as UniversalAppSettings['defaultDepthMode'] })}
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    color: 'var(--omni-text)',
                    fontSize: '14px',
                  }}
                >
                  <option value="fast">Fast Synthesis</option>
                  <option value="deep">Deep Debate (Critique Pass)</option>
                </select>
              </label>

              {onOpenOnboarding && (
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenOnboarding();
                    }}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-bg)',
                      color: 'var(--omni-accent)',
                      fontSize: '13.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Re-open First-Run Setup Wizard
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'labs' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', fontSize: '13.5px' }}>
              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ fontWeight: 600 }}>Access &amp; Plan Mode</div>
                <div style={{ color: 'var(--omni-text-muted)' }}>
                  Active Access:{' '}
                  <strong style={{ color: settings.developerMode ? 'var(--omni-success)' : 'var(--omni-text)' }}>
                    {settings.developerMode ? 'Owner Access (Developer Mode unlocked)' : billingStatus.planName}
                  </strong>
                </div>
              </div>

              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ fontWeight: 600, color: 'var(--omni-warning)' }}>Demo Billing Prototype</div>
                <div style={{ color: 'var(--omni-text-muted)' }}>
                  Plan: {billingStatus.planName} · Credits remaining: {billingStatus.creditsRemaining ?? 0}
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    placeholder="Demo license key (OMNIFREE-PRO-...)"
                    value={licenseInput}
                    onChange={(e) => setLicenseInput(e.target.value)}
                    style={{
                      flex: 1,
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontFamily: 'var(--omni-font-mono)',
                      fontSize: '13px',
                    }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!licenseInput.trim()) return;
                      const res = await window.electronAPI?.billingVerifyLicense?.(licenseInput.trim());
                      if (res?.ok && res.status) {
                        setBillingStatus(res.status);
                        onBillingUpdated?.(res.status);
                        setStatusNotice(`Activated ${res.status.planName}.`);
                      } else {
                        setStatusNotice(res?.error || 'Demo license activation failed.');
                      }
                    }}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'var(--omni-accent-strong)',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Activate
                  </button>
                </div>
              </div>

              <div style={{ padding: '14px', borderRadius: '8px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ fontWeight: 600 }}>Legacy Browser DOM Bridge</div>
                <div style={{ color: 'var(--omni-text-muted)' }}>
                  Status: {legacyBridgeEnabled ? 'Enabled via OMNIFREE_ENABLE_LEGACY_DOM=1' : 'Disabled by default (recommended)'}
                </div>
              </div>
            </div>
          )}

          {statusNotice && (
            <div style={{ padding: '8px 12px', borderRadius: '6px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', fontSize: '13px', color: 'var(--omni-text)' }}>
              {statusNotice}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
};
