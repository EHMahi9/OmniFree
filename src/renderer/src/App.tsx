import React, { useState, useEffect } from 'react';
import { ModernAppLayout } from './components/layout/ModernAppLayout';
import type { OrchestratorSessionState, ProviderId } from '../../shared/types';

const defaultSession: OrchestratorSessionState = {
  stage: 'idle',
  running: false,
  paused: false,
  idea: '',
  workspace: '',
  startingProvider: 'gemini',
  selectedProviders: {
    chatgpt: true,
    gemini: true,
    deepseek: true,
    claude: false,
  },
  providerStates: {
    chatgpt: { id: 'chatgpt', name: 'ChatGPT (Architect)', enabled: true, status: 'ready', quotaProtected: false },
    gemini: { id: 'gemini', name: 'Gemini (Feasibility)', enabled: true, status: 'ready', quotaProtected: false },
    deepseek: { id: 'deepseek', name: 'DeepSeek (Code Spec)', enabled: true, status: 'ready', quotaProtected: false },
    claude: { id: 'claude', name: 'Claude (Auditor)', enabled: false, status: 'ready', quotaProtected: true },
  },
  decisionPacket: null,
  consensusTurns: [],
  evidence: null,
  reviewVerdict: null,
  reviewIteration: 0,
  maxRetries: 3,
  cliTool: {
    name: 'detecting...',
    version: '',
    available: false,
  },
  runId: null,
  collectedEvidence: null,
  reviewConsensus: null,
  correctionProposal: null,
  iterationHistory: [],
  finalReportPath: null,
};

export const App: React.FC = () => {
  const [session, setSession] = useState<OrchestratorSessionState>(defaultSession);
  const [developerMode, setDeveloperMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('developerMode') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI) return;

    window.electronAPI.getSessionState()
      .then((st) => { if (st) setSession(st); })
      .catch(console.error);

    window.electronAPI.checkCliStatus()
      .then((cli) => setSession((prev) => ({ ...prev, cliTool: cli })))
      .catch(console.error);

    if (window.electronAPI.settingsGet) {
      window.electronAPI.settingsGet()
        .then((st) => {
          if (st && typeof st.developerMode === 'boolean') setDeveloperMode(st.developerMode);
        })
        .catch(console.error);
    }

    const unbindState = window.electronAPI.onStateChange((newState) => setSession(newState));
    const unbindLog = window.electronAPI.onLogChunk(() => {});
    const unbindProvider = window.electronAPI.onProviderStatusChanged((providerState) => {
      setSession((prev) => ({
        ...prev,
        providerStates: { ...prev.providerStates, [providerState.id]: providerState },
      }));
    });

    return () => {
      unbindState();
      unbindLog();
      unbindProvider();
    };
  }, []);

  const handleOpenLogin = async (id: ProviderId) => {
    if (typeof window !== 'undefined' && window.electronAPI) {
      await window.electronAPI.openProviderLogin(id);
    }
  };

  const handleClearSession = async (id: ProviderId) => {
    if (typeof window !== 'undefined' && window.electronAPI) {
      await window.electronAPI.clearProviderSession(id);
    }
  };

  const handleToggleDeveloperMode = async () => {
    const next = !developerMode;
    setDeveloperMode(next);
    try {
      localStorage.setItem('developerMode', String(next));
    } catch {}
    if (typeof window !== 'undefined' && window.electronAPI?.settingsSet) {
      window.electronAPI.settingsSet({ developerMode: next }).catch(console.error);
    }
  };

  // Private owner shortcut. There is no visible normal-user toggle.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.altKey && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        handleToggleDeveloperMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [developerMode]);

  return (
    <ModernAppLayout
      sessionState={session}
      onOpenLogin={handleOpenLogin}
      onClearSession={handleClearSession}
      developerMode={developerMode}
      onToggleDeveloperMode={handleToggleDeveloperMode}
    />
  );
};

export default App;
