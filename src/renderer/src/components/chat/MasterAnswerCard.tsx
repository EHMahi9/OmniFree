import React, { useMemo, useState } from 'react';
import type { CouncilTurn, WorkspaceCitation } from '../../../../shared/types';
import { getModel, isOllamaEngine, resolveModelKey } from '../../../../shared/models';
import { extractArtifactsFromMarkdown } from '../../../../shared/artifacts';
import { MarkdownRenderer } from './MarkdownRenderer';

interface MasterAnswerCardProps {
  turn: CouncilTurn;
  continuationDisabled?: boolean;
  onInspectCitation?: (citation: WorkspaceCitation) => void;
  onReviewAnswer?: (turn: CouncilTurn) => void;
  onContinueTurn?: (turn: CouncilTurn) => void;
  onContinueLocally?: (turn: CouncilTurn) => void;
  onReviewLocally?: (turn: CouncilTurn) => void;
  onOpenReviewInspector?: (turnId: string) => void;
  onSaveArtifact?: (turn: CouncilTurn, candidateIndex?: number) => void;
  onSaveToMemory?: (draft: {
    title: string;
    content: string;
    sourceType: 'turn';
    sourceSessionId?: string;
    sourceTurnId: string;
    visibility: 'local_only';
  }) => void;
}

export const MasterAnswerCard: React.FC<MasterAnswerCardProps> = ({
  turn,
  continuationDisabled = false,
  onInspectCitation,
  onReviewAnswer,
  onContinueTurn,
  onContinueLocally,
  onReviewLocally,
  onOpenReviewInspector,
  onSaveArtifact,
  onSaveToMemory,
}) => {
  const [detailsOpen, setDetailsOpen] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.location.search.includes('open=true');
    } catch {
      return false;
    }
  });
  const [copied, setCopied] = useState<boolean>(false);

  const isSingleModel = turn.engine
    ? turn.engine !== 'council_pro'
    : turn.quorum === '1/1' && (turn.contributions?.length ?? 0) <= 1 && turn.contributions?.[0]?.score === undefined;

  const modelKey = resolveModelKey(turn.engine);
  const singleModelName =
    turn.resolvedModelLabel ||
    turn.contributions?.[0]?.name ||
    (isOllamaEngine(turn.engine)
      ? `Ollama Local (${turn.engine?.replace(/^ollama:/, '') || 'auto'})`
      : modelKey
        ? getModel(modelKey).name
        : turn.leadModel.toUpperCase());

  const isStreaming =
    turn.status === 'generating' ||
    turn.status === 'critiquing' ||
    turn.status === 'synthesizing';
  const isStopped = turn.status === 'stopped' || turn.status === 'cancelled' || turn.completionOutcome === 'stopped';
  const isOutputLimit = !isStreaming && turn.completionOutcome === 'output_limit';
  const isInterrupted = !isStreaming && turn.completionOutcome === 'interrupted';
  const isTimedOut = !isStreaming && turn.completionOutcome === 'timeout';

  const artifactCandidates = useMemo(
    () => (turn.masterAnswer ? extractArtifactsFromMarkdown(turn.masterAnswer, turn.userPrompt.slice(0, 48)) : []),
    [turn.masterAnswer, turn.userPrompt]
  );

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(turn.masterAnswer || '').then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }).catch(console.error);
    }
  };

  const handleSaveMemoryClick = () => {
    if (!onSaveToMemory || !turn.masterAnswer) return;
    let selected = '';
    if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
      const sel = window.getSelection()?.toString().trim() || '';
      if (sel.length >= 6 && turn.masterAnswer.includes(sel)) {
        selected = sel;
      }
    }
    const content = (selected || turn.masterAnswer).slice(0, 1200);
    onSaveToMemory({
      title: (turn.userPrompt || 'Saved response note').slice(0, 80),
      content,
      sourceType: 'turn',
      sourceSessionId: turn.sessionId,
      sourceTurnId: turn.id,
      visibility: 'local_only',
    });
  };

  const liveStatusText =
    turn.status === 'generating'
      ? isSingleModel
        ? 'Streaming response...'
        : 'Broadcasting to council members...'
      : turn.status === 'critiquing'
        ? 'Running peer review...'
        : 'Synthesizing final answer...';

  return (
    <article
      className="omni-reading-column"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        margin: '16px 0 32px 0',
      }}
    >
      {/* 1. User Prompt Bubble */}
      <div
        style={{
          alignSelf: 'flex-end',
          maxWidth: '85%',
          background: 'var(--omni-surface)',
          color: 'var(--omni-text)',
          padding: '12px 16px',
          borderRadius: '14px 14px 4px 14px',
          fontSize: '15px',
          lineHeight: 1.6,
          border: '1px solid var(--omni-border)',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          fontFamily: 'var(--omni-font-sans)',
        }}
      >
        {turn.userPrompt}
        {Array.isArray(turn.attachments) && turn.attachments.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
            {turn.attachments.map((att) => (
              <span
                key={att}
                style={{
                  fontSize: '12px',
                  fontFamily: 'var(--omni-font-mono)',
                  padding: '2px 7px',
                  borderRadius: '4px',
                  border: '1px solid var(--omni-border)',
                  background: 'var(--omni-bg)',
                  color: 'var(--omni-text-muted)',
                }}
              >
                {att.split(/[\\/]/).pop()}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 2. Answer Canvas Column */}
      <div
        style={{
          alignSelf: 'flex-start',
          width: '100%',
          borderTop: '1px solid var(--omni-border-subtle)',
          borderBottom: '1px solid var(--omni-border-subtle)',
          padding: '12px 2px 14px 2px',
        }}
      >
        {/* Compact Toolbar */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
            marginBottom: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--omni-text)' }}>
              {isSingleModel ? singleModelName : (turn.reviewOfTurnId ? 'Council Peer Review' : 'Council Synthesis')}
            </span>

            {!isSingleModel && (
              <span
                title="Number of Council members that responded"
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: turn.quorum.includes('degraded') ? 'var(--omni-warning)' : 'var(--omni-accent)',
                  background: turn.quorum.includes('degraded') ? 'var(--omni-warning-bg)' : 'var(--omni-accent-bg)',
                  border: `1px solid ${turn.quorum.includes('degraded') ? 'var(--omni-warning-border)' : 'var(--omni-accent-border)'}`,
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                Quorum: {turn.quorum}
              </span>
            )}

            {turn.routingPolicy && (
              <span
                style={{
                  fontSize: '12px',
                  color: 'var(--omni-text-muted)',
                  padding: '2px 7px',
                  borderRadius: '4px',
                  border: '1px solid var(--omni-border)',
                }}
              >
                {turn.routingPolicy === 'local_only'
                  ? 'Local only'
                  : turn.routingPolicy === 'free_cloud'
                    ? 'Free cloud'
                    : 'Paid cloud'}
              </span>
            )}

            {turn.latencyMs ? (
              <span style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>
                {(turn.latencyMs / 1000).toFixed(1)}s
              </span>
            ) : null}

            {turn.continuationOfTurnId && (
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 500,
                  color: 'var(--omni-accent)',
                  background: 'var(--omni-accent-bg)',
                  border: '1px solid var(--omni-accent-border)',
                  padding: '2px 7px',
                  borderRadius: '999px',
                }}
              >
                Continuation
              </span>
            )}

            {turn.containsLocalOnlyContext && (
              <span
                title="Contains local-only context; excluded from external cloud routes"
                style={{
                  fontSize: '11.5px',
                  fontWeight: 500,
                  color: 'var(--omni-warning)',
                  background: 'var(--omni-warning-bg)',
                  border: '1px solid var(--omni-warning-border)',
                  padding: '2px 7px',
                  borderRadius: '999px',
                }}
              >
                Local-only context
              </span>
            )}

            {Array.isArray(turn.usedMemories) && turn.usedMemories.length > 0 && (
              <span
                title={turn.usedMemories.map((m) => `${m.title} (${m.scope})`).join(', ')}
                style={{
                  fontSize: '11.5px',
                  fontWeight: 500,
                  color: 'var(--omni-text-secondary)',
                  background: 'var(--omni-surface)',
                  border: '1px solid var(--omni-border)',
                  padding: '2px 7px',
                  borderRadius: '999px',
                }}
              >
                Memories used ({turn.usedMemories.length})
              </span>
            )}

            {isStopped && (
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--omni-warning)',
                  background: 'var(--omni-warning-bg)',
                  border: '1px solid var(--omni-warning-border)',
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                Stopped
              </span>
            )}

            {isOutputLimit && (
              <span
                title={turn.finishReason ? `Provider finish_reason: ${turn.finishReason}` : 'Provider reached max output tokens'}
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--omni-warning)',
                  background: 'var(--omni-warning-bg)',
                  border: '1px solid var(--omni-warning-border)',
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                Output limit reached
              </span>
            )}

            {isInterrupted && (
              <span
                title={turn.finishReason ? `Stream reason: ${turn.finishReason}` : 'Stream ended unexpectedly'}
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--omni-danger)',
                  background: 'var(--omni-danger-bg)',
                  border: '1px solid var(--omni-danger-border)',
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                Stream interrupted
              </span>
            )}

            {isTimedOut && (
              <span
                style={{
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--omni-danger)',
                  background: 'var(--omni-danger-bg)',
                  border: '1px solid var(--omni-danger-border)',
                  padding: '2px 8px',
                  borderRadius: '999px',
                }}
              >
                Timed out
              </span>
            )}

            {isStreaming && (
              <span style={{ fontSize: '12.5px', color: 'var(--omni-accent)', fontWeight: 500 }}>
                {liveStatusText}
              </span>
            )}
          </div>

          {/* Whole-Answer Action Bar */}
          {turn.masterAnswer && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handleCopy}
                style={{
                  background: 'var(--omni-surface)',
                  border: '1px solid var(--omni-border)',
                  color: copied ? 'var(--omni-success)' : 'var(--omni-text-secondary)',
                  borderRadius: '6px',
                  padding: '5px 10px',
                  fontSize: '12.5px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                {copied ? 'Copied' : 'Copy answer'}
              </button>

              {onSaveArtifact && artifactCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSaveArtifact(turn, 0)}
                  style={{
                    background: 'var(--omni-surface)',
                    border: '1px solid var(--omni-border)',
                    color: 'var(--omni-text-secondary)',
                    borderRadius: '6px',
                    padding: '5px 10px',
                    fontSize: '12.5px',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Save Artifact
                </button>
              )}

              {onSaveToMemory && (
                <button
                  type="button"
                  onClick={handleSaveMemoryClick}
                  title="Save selected text or answer to Saved Memory (opens editable confirmation)"
                  style={{
                    background: 'var(--omni-surface)',
                    border: '1px solid var(--omni-border)',
                    color: 'var(--omni-text-secondary)',
                    borderRadius: '6px',
                    padding: '5px 10px',
                    fontSize: '12.5px',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Save to Memory
                </button>
              )}

              {isSingleModel && !isStreaming && turn.status === 'completed' && onReviewAnswer && (
                <button
                  type="button"
                  onClick={() => onReviewAnswer(turn)}
                  style={{
                    background: 'var(--omni-accent-bg)',
                    border: '1px solid var(--omni-accent-border)',
                    color: 'var(--omni-accent)',
                    borderRadius: '6px',
                    padding: '5px 10px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Review this answer
                </button>
              )}

              {!isSingleModel && onOpenReviewInspector && (
                <button
                  type="button"
                  onClick={() => onOpenReviewInspector(turn.id)}
                  style={{
                    background: 'var(--omni-surface)',
                    border: '1px solid var(--omni-border)',
                    color: 'var(--omni-accent)',
                    borderRadius: '6px',
                    padding: '5px 10px',
                    fontSize: '12.5px',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Inspect Review
                </button>
              )}
            </div>
          )}
        </div>

        {/* Citations Strip */}
        {Array.isArray(turn.citations) && turn.citations.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--omni-text-muted)' }}>Sources:</span>
            {turn.citations.map((cit) => (
              <button
                key={cit.id}
                type="button"
                onClick={() => onInspectCitation?.(cit)}
                style={{
                  background: 'var(--omni-surface)',
                  border: '1px solid var(--omni-border)',
                  color: 'var(--omni-accent)',
                  borderRadius: '6px',
                  padding: '3px 8px',
                  fontSize: '12px',
                  fontFamily: 'var(--omni-font-mono)',
                  cursor: 'pointer',
                }}
              >
                {cit.relativePath}:{cit.startLine}-{cit.endLine}
              </button>
            ))}
          </div>
        )}

        {/* Answer Body */}
        <div className="omni-answer-prose">
          {turn.status === 'error' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div
                style={{
                  color: 'var(--omni-danger)',
                  background: 'var(--omni-danger-bg)',
                  border: '1px solid var(--omni-danger-border)',
                  borderRadius: '8px',
                  padding: '10px 14px',
                  fontSize: '14px',
                  lineHeight: 1.55,
                }}
              >
                {turn.error || 'Model request failed.'}
                {/local-only context|LOCAL_CONTEXT_REQUIRED/i.test(turn.error || '') && (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                    {onContinueLocally && /continu/i.test(turn.error || '') && (
                      <button
                        type="button"
                        onClick={() => onContinueLocally(turn)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          border: 'none',
                          background: 'var(--omni-accent-strong)',
                          color: '#FFFFFF',
                          fontSize: '12.5px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Continue locally (Ollama)
                      </button>
                    )}
                    {onReviewLocally && /review/i.test(turn.error || '') && (
                      <button
                        type="button"
                        onClick={() => onReviewLocally(turn)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          border: 'none',
                          background: 'var(--omni-accent-strong)',
                          color: '#FFFFFF',
                          fontSize: '12.5px',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Review locally (Ollama)
                      </button>
                    )}
                  </div>
                )}
              </div>
              {turn.masterAnswer && <MarkdownRenderer content={turn.masterAnswer} isStreaming={false} />}
            </div>
          ) : turn.masterAnswer ? (
            <>
              <MarkdownRenderer content={turn.masterAnswer} isStreaming={isStreaming} />
              {isOutputLimit && (
                <div
                  style={{
                    marginTop: '12px',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    border: '1px solid var(--omni-warning-border)',
                    background: 'var(--omni-warning-bg)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: '13px', color: 'var(--omni-warning)', fontWeight: 500 }}>
                    Response truncated at the{' '}
                    {turn.effectiveMaxTokens ? `${turn.effectiveMaxTokens.toLocaleString()}-token` : 'model'} output limit.
                  </span>
                  {onContinueTurn && (
                    <button
                      type="button"
                      disabled={continuationDisabled}
                      onClick={() => onContinueTurn(turn)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        background: continuationDisabled ? 'var(--omni-border)' : 'var(--omni-accent-strong)',
                        color: '#FFFFFF',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: continuationDisabled ? 'not-allowed' : 'pointer',
                        opacity: continuationDisabled ? 0.65 : 1,
                      }}
                    >
                      Continue generating
                    </button>
                  )}
                </div>
              )}
            </>
          ) : isStopped ? (
            <div style={{ color: 'var(--omni-text-muted)', fontSize: '14px', fontStyle: 'italic' }}>
              Stopped before output arrived.
            </div>
          ) : (
            <div style={{ color: 'var(--omni-text-muted)', fontSize: '14px' }}>
              {liveStatusText}
            </div>
          )}
        </div>

        {/* Reviewer Diff Summary (for Peer Review / Council runs) */}
        {(Array.isArray(turn.reviewerDiff) && turn.reviewerDiff.length > 0) || (Array.isArray(turn.uncertainties) && turn.uncertainties.length > 0) ? (
          <div
            style={{
              marginTop: '14px',
              padding: '10px 12px',
              borderRadius: '8px',
              border: '1px solid var(--omni-border)',
              background: 'var(--omni-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              fontSize: '13px',
            }}
          >
            {turn.reviewerDiff && turn.reviewerDiff.length > 0 && (
              <div>
                <strong style={{ color: 'var(--omni-accent)' }}>Reviewer changes: </strong>
                <span style={{ color: 'var(--omni-text-secondary)' }}>{turn.reviewerDiff.join(' · ')}</span>
              </div>
            )}
            {turn.uncertainties && turn.uncertainties.length > 0 && (
              <div>
                <strong style={{ color: 'var(--omni-warning)' }}>Open uncertainties: </strong>
                <span style={{ color: 'var(--omni-text-secondary)' }}>{turn.uncertainties.join(' · ')}</span>
              </div>
            )}
          </div>
        ) : null}

        {/* Inline Fallback Council Details Toggle */}
        {!isSingleModel && (
          <div style={{ marginTop: '10px' }}>
            <button
              type="button"
              onClick={() => setDetailsOpen((prev) => !prev)}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--omni-text-muted)',
                fontSize: '12.5px',
                cursor: 'pointer',
                padding: '4px 0',
                fontWeight: 500,
              }}
            >
              {detailsOpen ? 'v Hide Member Drafts' : `> Member Drafts (${turn.contributions.length}) · Heuristic Score ${turn.consensusScore}%`}
            </button>

            {detailsOpen && (
              <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {turn.contributions.map((contrib, idx) => (
                  <div
                    key={idx}
                    style={{
                      background: 'var(--omni-surface)',
                      border: '1px solid var(--omni-border)',
                      borderRadius: '8px',
                      padding: '10px 12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '12.5px' }}>
                      <strong style={{ color: 'var(--omni-text)' }}>{contrib.name}</strong>
                      <span style={{ color: 'var(--omni-text-muted)' }}>
                        {contrib.latencyMs} ms{contrib.score ? ` · Score ${contrib.score}/10` : ''}
                      </span>
                    </div>
                    <MarkdownRenderer content={contrib.response} compact />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </article>
  );
};
