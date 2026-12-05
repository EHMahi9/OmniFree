import React, { useEffect, useRef, useState } from 'react';
import type { OllamaStatus, OmniEngine, RoutingPolicy, UniversalAppSettings } from '../../../../shared/types';

interface OnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  ollamaStatus: OllamaStatus;
  onRefreshOllama: (baseUrl?: string) => Promise<OllamaStatus | null>;
  onUpdateSettings: (updates: Partial<UniversalAppSettings>) => Promise<UniversalAppSettings | void>;
  onSelectLocalModel: (engine: OmniEngine) => void;
  onOpenProject: () => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  isOpen,
  onClose,
  ollamaStatus,
  onRefreshOllama,
  onUpdateSettings,
  onSelectLocalModel,
  onOpenProject,
}) => {
  const [provider, setProvider] = useState<'groq' | 'openrouter'>('groq');
  const [apiKey, setApiKey] = useState('');
  const [ollamaUrl, setOllamaUrl] = useState(ollamaStatus.baseUrl || 'http://127.0.0.1:11434');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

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

  if (!isOpen) return null;

  const handleUseLocal = async () => {
    setBusy(true);
    setNotice('Checking local Ollama server...');
    try {
      await onUpdateSettings({ ollamaBaseUrl: ollamaUrl.trim() || 'http://127.0.0.1:11434' });
      const status = await onRefreshOllama(ollamaUrl.trim() || undefined);
      if (status?.ok && status.models.length > 0) {
        const chosen = status.models[0].id;
        await onUpdateSettings({
          routingPolicy: 'local_only' as RoutingPolicy,
          ollamaModel: chosen,
          onboardingCompleted: true,
        });
        onSelectLocalModel(`ollama:${chosen}`);
        setNotice(`Connected to Ollama (${chosen}). Ready offline.`);
        setTimeout(() => onClose(), 500);
      } else if (status?.ok) {
        setNotice('Ollama is running, but no models are installed yet. Run `ollama pull qwen2.5-coder:7b`.');
      } else {
        setNotice(status?.error || 'Could not reach Ollama at that URL.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCloudKey = async () => {
    if (!apiKey.trim()) {
      setNotice('Paste a Groq or OpenRouter key first.');
      return;
    }
    setBusy(true);
    setNotice(`Verifying ${provider} connection...`);
    try {
      const test = await window.electronAPI?.settingsTestProvider?.(provider, apiKey.trim());
      if (!test?.ok) {
        setNotice(`${provider === 'groq' ? 'Groq' : 'OpenRouter'} check failed: ${test?.error || 'invalid key'}`);
        return;
      }
      await onUpdateSettings({
        ...(provider === 'groq' ? { groqApiKey: apiKey.trim() } : { openrouterApiKey: apiKey.trim() }),
        routingPolicy: 'free_cloud',
        onboardingCompleted: true,
      });
      setNotice(`Connected (${test.models.length} models listed). Ready for your first answer.`);
      setTimeout(() => onClose(), 500);
    } finally {
      setBusy(false);
    }
  };

  const handleSkip = async () => {
    await onUpdateSettings({ onboardingCompleted: true });
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        void handleSkip();
      }}
      aria-modal="true"
      aria-label="Welcome to OmniFree setup"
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
          width: '620px',
          maxWidth: '94vw',
          background: 'var(--omni-surface)',
          border: '1px solid var(--omni-border)',
          borderRadius: '12px',
          padding: '24px',
          color: 'var(--omni-text)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0, color: 'var(--omni-text)' }}>
              Set up your first answer
            </h2>
            <p style={{ fontSize: '14px', color: 'var(--omni-text-muted)', marginTop: '6px', lineHeight: 1.55 }}>
              Choose a local model for private offline work, or connect a free cloud API key.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSkip()}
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
            Skip
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '12px' }}>
          {/* Option 1: Local Ollama */}
          <div
            style={{
              padding: '16px',
              borderRadius: '10px',
              border: '1px solid var(--omni-accent-border)',
              background: 'var(--omni-bg)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--omni-text)' }}>
              1. Run locally (Ollama)
            </div>
            <p style={{ fontSize: '13px', color: 'var(--omni-text-muted)', lineHeight: 1.5 }}>
              Works offline on your machine without any account or monthly subscription.
            </p>
            <input
              type="text"
              aria-label="Ollama URL"
              value={ollamaUrl}
              onChange={(e) => setOllamaUrl(e.target.value)}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                border: '1px solid var(--omni-border)',
                background: 'var(--omni-surface)',
                color: 'var(--omni-text)',
                fontFamily: 'var(--omni-font-mono)',
                fontSize: '13px',
              }}
            />
            <div style={{ fontSize: '12.5px', color: ollamaStatus.ok ? 'var(--omni-success)' : 'var(--omni-text-muted)' }}>
              {ollamaStatus.ok
                ? `Detected ${ollamaStatus.models.length} local model(s)${ollamaStatus.models[0] ? `: ${ollamaStatus.models[0].id}` : ''}`
                : 'No local Ollama daemon detected yet.'}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleUseLocal()}
              style={{
                marginTop: 'auto',
                padding: '8px 12px',
                borderRadius: '6px',
                border: 'none',
                background: 'var(--omni-accent-strong)',
                color: '#FFFFFF',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Connect Ollama
            </button>
          </div>

          {/* Option 2: Free Cloud Key */}
          <div
            style={{
              padding: '16px',
              borderRadius: '10px',
              border: '1px solid var(--omni-border)',
              background: 'var(--omni-bg)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--omni-text)' }}>
              2. Connect a provider
            </div>
            <p style={{ fontSize: '13px', color: 'var(--omni-text-muted)', lineHeight: 1.5 }}>
              Use a free Groq or OpenRouter key stored encrypted via OS keyring. For free DeepSeek-R1 (NVIDIA NIM / GitHub Models), open Models &amp; Settings after setup.
            </p>
            <select
              aria-label="Cloud provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'groq' | 'openrouter')}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                border: '1px solid var(--omni-border)',
                background: 'var(--omni-surface)',
                color: 'var(--omni-text)',
                fontSize: '13px',
              }}
            >
              <option value="groq">Groq (Fast Free Tier)</option>
              <option value="openrouter">OpenRouter (Free &amp; Catalog Models)</option>
            </select>
            <input
              type="password"
              aria-label="Provider API key"
              placeholder={provider === 'groq' ? 'gsk_...' : 'sk-or-v1-...'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              style={{
                padding: '8px 10px',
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
              disabled={busy || !apiKey.trim()}
              onClick={() => void handleSaveCloudKey()}
              style={{
                marginTop: 'auto',
                padding: '8px 12px',
                borderRadius: '6px',
                border: '1px solid var(--omni-border)',
                background: 'var(--omni-surface)',
                color: 'var(--omni-text)',
                fontSize: '14px',
                fontWeight: 600,
                cursor: busy || !apiKey.trim() ? 'not-allowed' : 'pointer',
              }}
            >
              Test &amp; Save Key
            </button>
          </div>
        </div>

        {notice && (
          <div
            style={{
              padding: '9px 12px',
              borderRadius: '6px',
              border: '1px solid var(--omni-border)',
              background: 'var(--omni-bg)',
              fontSize: '13px',
              color: 'var(--omni-text)',
            }}
          >
            {notice}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--omni-border-subtle)', paddingTop: '12px' }}>
          <button
            type="button"
            onClick={() => {
              onOpenProject();
              void handleSkip();
            }}
            style={{
              background: 'transparent',
              border: '1px solid var(--omni-border)',
              color: 'var(--omni-accent)',
              padding: '6px 12px',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Open a Project Folder Instead...
          </button>
          <span style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>
            You can change routes or add keys anytime in Models &amp; Settings.
          </span>
        </div>
      </div>
    </dialog>
  );
};
