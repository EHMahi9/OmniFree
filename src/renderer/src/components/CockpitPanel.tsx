import React, { useState, useEffect } from 'react';
import type { OrchestratorSessionState, ProviderId, ProviderState } from '../../../shared/types';

interface CockpitPanelProps {
  session: OrchestratorSessionState;
  onOpenLogin?: (id: ProviderId) => void;
  onCheckStatus?: (id: ProviderId) => void;
}

interface FastCastResult {
  ok: boolean;
  response?: string;
  error?: string;
  latencyMs?: number;
}

export const CockpitPanel: React.FC<CockpitPanelProps> = ({
  session,
  onOpenLogin,
  onCheckStatus,
}) => {
  void onCheckStatus;
  const [bridgeStatus, setBridgeStatus] = useState<any>(null);
  const [commandInput, setCommandInput] = useState<string>('');
  const [commandFeedback, setCommandFeedback] = useState<string | null>(null);
  const [fastCastPrompt, setFastCastPrompt] = useState<string>('');
  const [isBroadcasting, setIsBroadcasting] = useState<boolean>(false);
  const [broadcastResults, setBroadcastResults] = useState<Record<ProviderId, FastCastResult> | null>(null);
  const [selectedTargets, setSelectedTargets] = useState<Record<ProviderId, boolean>>({
    chatgpt: true,
    gemini: true,
    deepseek: true,
    claude: true,
  });

  const refreshBridgeStatus = async () => {
    if (typeof window !== 'undefined' && window.electronAPI?.getAntigravityBridgeStatus) {
      try {
        const res = await window.electronAPI.getAntigravityBridgeStatus();
        setBridgeStatus(res);
      } catch (err) {
        console.error('Failed to get bridge status:', err);
      }
    }
  };

  useEffect(() => {
    refreshBridgeStatus();
    const interval = setInterval(refreshBridgeStatus, 3000);
    return () => clearInterval(interval);
  }, []);

  const handleSendCommand = async (cmd?: string) => {
    const textToSend = cmd || commandInput;
    if (!textToSend.trim()) return;

    if (typeof window !== 'undefined' && window.electronAPI?.sendAntigravityCommand) {
      const res = await window.electronAPI.sendAntigravityCommand(textToSend.trim());
      if (res.ok) {
        setCommandFeedback(`Command "${textToSend.slice(0, 30)}..." dispatched to Antigravity.`);
        setCommandInput('');
        refreshBridgeStatus();
        setTimeout(() => setCommandFeedback(null), 4000);
      } else {
        setCommandFeedback(`Error: ${res.error || 'Failed to dispatch command'}`);
      }
    }
  };

  const handleFastCast = async () => {
    if (!fastCastPrompt.trim()) return;
    setIsBroadcasting(true);
    setBroadcastResults(null);

    const targets = (Object.keys(selectedTargets) as ProviderId[]).filter((id) => selectedTargets[id]);

    if (typeof window !== 'undefined' && window.electronAPI?.fastCastCouncil) {
      try {
        const res = await window.electronAPI.fastCastCouncil(fastCastPrompt.trim(), targets);
        if (res.ok && res.results) {
          setBroadcastResults(res.results);
        } else {
          alert(`Fast-Cast failed: ${res.error || 'Unknown error'}`);
        }
      } catch (err: any) {
        alert(`Fast-Cast error: ${err.message}`);
      } finally {
        setIsBroadcasting(false);
      }
    } else {
      setIsBroadcasting(false);
      alert('Fast-Cast IPC channel not available in current window context.');
    }
  };

  const toggleTarget = (id: ProviderId) => {
    setSelectedTargets((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const providersList: { id: ProviderId; title: string; role: string; color: string }[] = [
    { id: 'chatgpt', title: 'ChatGPT', role: 'Lead Architect', color: 'var(--accent-primary, #10a37f)' },
    { id: 'gemini', title: 'Gemini', role: 'Feasibility & Web', color: '#1a73e8' },
    { id: 'deepseek', title: 'DeepSeek', role: 'Code Spec & Rigor', color: '#4d6bfe' },
    { id: 'claude', title: 'Claude', role: 'Auditor & Quota Guard', color: '#d97706' },
  ];

  return (
    <div className="cockpit-container" style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '16px 20px', height: '100%', overflowY: 'auto' }}>
      
      {/* 1. Antigravity Agent Live Status Banner */}
      <div style={{
        background: 'var(--surface-primary, #1e1e24)',
        border: '1px solid var(--border-subtle, #333)',
        borderRadius: '8px',
        padding: '16px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{
              width: '10px',
              height: '10px',
              borderRadius: '50%',
              background: bridgeStatus?.status?.stage === 'antigravity_executing' ? '#22c55e' : '#3b82f6',
              boxShadow: '0 0 8px currentColor',
              display: 'inline-block'
            }} />
            <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>
              Antigravity Autonomous Cockpit
            </h3>
            <span style={{
              fontSize: '11px',
              background: 'var(--surface-secondary, #2a2a32)',
              padding: '2px 8px',
              borderRadius: '4px',
              color: 'var(--text-muted, #aaa)',
              textTransform: 'uppercase',
              letterSpacing: '0.5px'
            }}>
              Bridge v1.0
            </span>
          </div>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary, #888)' }}>
              Stage: <strong style={{ color: 'var(--text-primary, #fff)' }}>{bridgeStatus?.status?.stage || 'idle'}</strong>
            </span>
            <button
              onClick={refreshBridgeStatus}
              style={{
                background: 'transparent',
                border: '1px solid var(--border-subtle, #444)',
                color: 'var(--text-secondary, #ccc)',
                borderRadius: '4px',
                padding: '3px 8px',
                fontSize: '11px',
                cursor: 'pointer'
              }}
            >
              Sync
            </button>
          </div>
        </div>

        {/* Task Details Sub-Row */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', fontSize: '12px' }}>
          <div style={{ background: 'var(--surface-secondary, #25252d)', padding: '10px 14px', borderRadius: '6px' }}>
            <span style={{ color: 'var(--text-muted, #888)', display: 'block', marginBottom: '4px' }}>Active Task</span>
            <span style={{ fontWeight: 500, color: 'var(--text-primary, #eee)' }}>
              {bridgeStatus?.status?.activeTaskTitle || bridgeStatus?.pendingTask?.title || 'No pending task'}
            </span>
          </div>

          <div style={{ background: 'var(--surface-secondary, #25252d)', padding: '10px 14px', borderRadius: '6px' }}>
            <span style={{ color: 'var(--text-muted, #888)', display: 'block', marginBottom: '4px' }}>Review Iteration</span>
            <span style={{ fontWeight: 500, color: 'var(--text-primary, #eee)' }}>
              Iteration #{bridgeStatus?.status?.activeIteration || 0}
            </span>
          </div>

          <div style={{ background: 'var(--surface-secondary, #25252d)', padding: '10px 14px', borderRadius: '6px' }}>
            <span style={{ color: 'var(--text-muted, #888)', display: 'block', marginBottom: '4px' }}>Review Council Verdict</span>
            <span style={{
              fontWeight: 600,
              color: bridgeStatus?.reviewVerdict?.verdict === 'PASS' ? '#22c55e' : (bridgeStatus?.reviewVerdict?.verdict ? '#f59e0b' : 'var(--text-muted, #888)')
            }}>
              {bridgeStatus?.reviewVerdict?.verdict || 'AWAITING VERDICT'}
            </span>
          </div>
        </div>
      </div>

      {/* 2. Direct Antigravity Command Terminal */}
      <div style={{
        background: 'var(--surface-primary, #1e1e24)',
        border: '1px solid var(--border-subtle, #333)',
        borderRadius: '8px',
        padding: '16px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>
            Antigravity Direct Command Terminal
          </h3>
          <span style={{ fontSize: '11px', color: 'var(--text-muted, #888)' }}>
            Issues real-time instructions to Antigravity IDE agent
          </span>
        </div>

        {/* Quick Action Chips */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            onClick={() => handleSendCommand('Run Dual-Corpus Benchmark and report test coverage')}
            style={{
              background: 'var(--surface-secondary, #2a2a34)',
              border: '1px solid var(--border-subtle, #444)',
              borderRadius: '16px',
              color: 'var(--text-primary, #ddd)',
              padding: '4px 12px',
              fontSize: '11px',
              cursor: 'pointer'
            }}
          >
            Run Dual-Corpus Benchmark
          </button>
          <button
            onClick={() => handleSendCommand('Ask 4-AI Council to review latest Section 63 Evidence')}
            style={{
              background: 'var(--surface-secondary, #2a2a34)',
              border: '1px solid var(--border-subtle, #444)',
              borderRadius: '16px',
              color: 'var(--text-primary, #ddd)',
              padding: '4px 12px',
              fontSize: '11px',
              cursor: 'pointer'
            }}
          >
            Council Evidence Review
          </button>
          <button
            onClick={() => handleSendCommand('Verify Render 512MB RAM zero-swap constraints')}
            style={{
              background: 'var(--surface-secondary, #2a2a34)',
              border: '1px solid var(--border-subtle, #444)',
              borderRadius: '16px',
              color: 'var(--text-primary, #ddd)',
              padding: '4px 12px',
              fontSize: '11px',
              cursor: 'pointer'
            }}
          >
            Verify 512MB RAM Guard
          </button>
        </div>

        {/* Custom Command Input */}
        <div style={{ display: 'flex', gap: '10px' }}>
          <input
            type="text"
            placeholder="Type custom command for Antigravity (e.g. Ask Gemini and Claude about Section 63 closing)..."
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSendCommand()}
            style={{
              flex: 1,
              background: 'var(--surface-secondary, #121216)',
              border: '1px solid var(--border-subtle, #3d3d4a)',
              color: 'var(--text-primary, #fff)',
              padding: '10px 14px',
              borderRadius: '6px',
              fontSize: '13px',
              outline: 'none'
            }}
          />
          <button
            onClick={() => handleSendCommand()}
            disabled={!commandInput.trim()}
            style={{
              background: commandInput.trim() ? 'var(--accent-primary, #3b82f6)' : 'var(--surface-secondary, #333)',
              color: '#fff',
              border: 'none',
              padding: '0 20px',
              borderRadius: '6px',
              fontWeight: 600,
              fontSize: '13px',
              cursor: commandInput.trim() ? 'pointer' : 'not-allowed'
            }}
          >
            Dispatch
          </button>
        </div>

        {commandFeedback && (
          <div style={{ fontSize: '12px', color: '#22c55e', background: 'rgba(34, 197, 94, 0.1)', padding: '6px 12px', borderRadius: '4px' }}>
            [OK] {commandFeedback}
          </div>
        )}
      </div>

      {/* 3. 4-AI Unified Council Fast-Cast (Parallel Consensus) */}
      <div style={{
        background: 'var(--surface-primary, #1e1e24)',
        border: '1px solid var(--border-subtle, #333)',
        borderRadius: '8px',
        padding: '16px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>
              4-AI Council Fast-Cast (Simultaneous Parallel Broadcast)
            </h3>
            <span style={{ fontSize: '11px', color: 'var(--text-muted, #888)' }}>
              Broadcasts one prompt simultaneously to ChatGPT, Gemini, DeepSeek, and Claude
            </span>
          </div>

          {/* Model Target Toggles */}
          <div style={{ display: 'flex', gap: '8px' }}>
            {providersList.map((p) => (
              <label
                key={p.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  background: selectedTargets[p.id] ? 'var(--surface-secondary, #2a2a36)' : 'transparent',
                  padding: '3px 8px',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  border: `1px solid ${selectedTargets[p.id] ? p.color : 'var(--border-subtle, #444)'}`
                }}
              >
                <input
                  type="checkbox"
                  checked={selectedTargets[p.id]}
                  onChange={() => toggleTarget(p.id)}
                  style={{ cursor: 'pointer' }}
                />
                <span style={{ color: selectedTargets[p.id] ? '#fff' : 'var(--text-muted, #888)' }}>{p.title}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Prompt Input Area */}
        <div style={{ display: 'flex', gap: '10px' }}>
          <textarea
            rows={2}
            placeholder="Type a question, code review request, or architecture decision for the Council..."
            value={fastCastPrompt}
            onChange={(e) => setFastCastPrompt(e.target.value)}
            style={{
              flex: 1,
              background: 'var(--surface-secondary, #121216)',
              border: '1px solid var(--border-subtle, #3d3d4a)',
              color: 'var(--text-primary, #fff)',
              padding: '10px 14px',
              borderRadius: '6px',
              fontSize: '13px',
              outline: 'none',
              resize: 'vertical'
            }}
          />
          <button
            onClick={handleFastCast}
            disabled={isBroadcasting || !fastCastPrompt.trim()}
            style={{
              background: isBroadcasting ? '#666' : 'var(--accent-primary, #2563eb)',
              color: '#fff',
              border: 'none',
              padding: '0 24px',
              borderRadius: '6px',
              fontWeight: 600,
              fontSize: '13px',
              cursor: isBroadcasting || !fastCastPrompt.trim() ? 'not-allowed' : 'pointer',
              minWidth: '140px'
            }}
          >
            {isBroadcasting ? 'Broadcasting...' : 'Fast-Cast (All 4)'}
          </button>
        </div>

        {/* Results Grid - 4 Columns */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '12px',
          marginTop: '6px'
        }}>
          {providersList.map((p) => {
            const providerState: ProviderState = session.providerStates[p.id] || {
              id: p.id,
              name: p.title,
              enabled: true,
              status: 'not_configured',
              quotaProtected: p.id === 'claude'
            };
            const result = broadcastResults ? broadcastResults[p.id] : null;

            return (
              <div
                key={p.id}
                style={{
                  background: 'var(--surface-secondary, #181820)',
                  border: `1px solid ${result?.ok ? '#22c55e' : (result?.error ? '#ef4444' : 'var(--border-subtle, #333)')}`,
                  borderRadius: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden'
                }}
              >
                {/* Header */}
                <div style={{
                  padding: '10px 14px',
                  background: 'var(--surface-tertiary, #22222c)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  borderBottom: '1px solid var(--border-subtle, #333)'
                }}>
                  <div>
                    <strong style={{ fontSize: '13px', color: p.color }}>{p.title}</strong>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted, #888)', marginLeft: '6px' }}>
                      ({p.role})
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{
                      fontSize: '10px',
                      padding: '2px 6px',
                      borderRadius: '3px',
                      background: providerState.status === 'ready' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                      color: providerState.status === 'ready' ? '#22c55e' : '#f87171'
                    }}>
                      {providerState.status.toUpperCase()}
                    </span>
                    {onOpenLogin && (
                      <button
                        onClick={() => onOpenLogin(p.id)}
                        title="Show / Login Window"
                        style={{
                          background: 'transparent',
                          border: '1px solid #444',
                          color: '#aaa',
                          borderRadius: '3px',
                          padding: '1px 5px',
                          fontSize: '10px',
                          cursor: 'pointer'
                        }}
                      >
                        Login
                      </button>
                    )}
                  </div>
                </div>

                {/* Body / Response */}
                <div style={{ padding: '12px 14px', flex: 1, minHeight: '120px', maxHeight: '220px', overflowY: 'auto', fontSize: '12px', lineHeight: '1.5' }}>
                  {isBroadcasting && selectedTargets[p.id] ? (
                    <div style={{ color: 'var(--text-muted, #aaa)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: p.color, animation: 'pulse 1s infinite' }} />
                      Awaiting response from {p.title}...
                    </div>
                  ) : result ? (
                    result.ok ? (
                      <div>
                        <div style={{ fontSize: '10px', color: '#22c55e', marginBottom: '6px' }}>
                          [OK] Received in {result.latencyMs || 0}ms
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap', color: 'var(--text-primary, #eee)' }}>
                          {result.response}
                        </div>
                      </div>
                    ) : (
                      <div style={{ color: '#f87171' }}>
                        [Error] {result.error || 'Failed to get response'}
                      </div>
                    )
                  ) : (
                    <div style={{ color: 'var(--text-muted, #666)', fontStyle: 'italic' }}>
                      Ready. Click "Fast-Cast" to query {p.title}.
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
