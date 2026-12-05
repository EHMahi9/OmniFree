import React, { useEffect, useRef, useState } from 'react';
import type { MemoryScope, MemorySourceType, MemoryVisibility } from '../../../../shared/types';

export interface MemorySaveDraft {
  id?: string;
  title: string;
  content: string;
  scope: MemoryScope;
  projectPath?: string;
  visibility?: MemoryVisibility;
  enabled?: boolean;
  pinned?: boolean;
  tags?: string[];
  sourceType?: MemorySourceType;
  sourceSessionId?: string;
  sourceTurnId?: string;
  sourcePath?: string;
  sourceStartLine?: number;
  sourceEndLine?: number;
}

interface SaveToMemoryModalProps {
  isOpen: boolean;
  initialDraft: MemorySaveDraft | null;
  activeProjectPath?: string | null;
  activeProjectName?: string | null;
  onClose: () => void;
  onSave: (input: {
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
  }) => Promise<{ ok: boolean; error?: string }>;
}

export const SaveToMemoryModal: React.FC<SaveToMemoryModalProps> = ({
  isOpen,
  initialDraft,
  activeProjectPath,
  activeProjectName,
  onClose,
  onSave,
}) => {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [scope, setScope] = useState<MemoryScope>('global');
  const [visibility, setVisibility] = useState<MemoryVisibility>('local_only');
  const [pinned, setPinned] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [tagsText, setTagsText] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const effectiveProjectPath = initialDraft?.projectPath || activeProjectPath || '';

  useEffect(() => {
    if (!isOpen || !initialDraft) return;
    setTitle(initialDraft.title || '');
    setContent(initialDraft.content || '');
    setScope(initialDraft.scope === 'project' && (initialDraft.projectPath || activeProjectPath) ? 'project' : 'global');
    setVisibility(initialDraft.visibility === 'all_routes' ? 'all_routes' : 'local_only');
    setPinned(Boolean(initialDraft.pinned));
    setEnabled(initialDraft.enabled !== false);
    setTagsText((initialDraft.tags || []).join(', '));
    setError('');
  }, [isOpen, initialDraft, activeProjectPath]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen && !dialog.open) dialog.showModal();
    if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  if (!isOpen || !initialDraft) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setError('Both title and memory content are required.');
      return;
    }
    if (scope === 'project' && !effectiveProjectPath) {
      setError('Open a project folder before saving a project-scoped memory.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await onSave({
        id: initialDraft.id,
        title: title.trim(),
        content: content.trim(),
        scope,
        projectPath: scope === 'project' ? effectiveProjectPath : undefined,
        visibility,
        enabled,
        pinned,
        tags: tags.length > 0 ? tags : undefined,
        sourceType: initialDraft.sourceType || 'manual',
        sourceSessionId: initialDraft.sourceSessionId,
        sourceTurnId: initialDraft.sourceTurnId,
        sourcePath: initialDraft.sourcePath,
        sourceStartLine: initialDraft.sourceStartLine,
        sourceEndLine: initialDraft.sourceEndLine,
      });
      if (!res.ok) {
        setError(res.error || 'Failed to save memory.');
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-modal="true"
      aria-label={initialDraft.id ? 'Edit Saved Memory' : 'Save to Memory'}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        maxWidth: '100%',
        maxHeight: '100%',
        margin: 0,
        padding: '24px',
        border: 'none',
        background: 'rgba(0, 0, 0, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1300,
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          width: '560px',
          maxWidth: '94vw',
          maxHeight: '88vh',
          overflowY: 'auto',
          background: 'var(--omni-surface)',
          border: '1px solid var(--omni-border)',
          borderRadius: '12px',
          color: 'var(--omni-text)',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          padding: '18px 20px',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--omni-border-subtle)', paddingBottom: '10px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>
              {initialDraft.id ? 'Edit Saved Memory' : 'Confirm Save to Memory'}
            </h2>
            <p style={{ margin: '3px 0 0 0', fontSize: '12.5px', color: 'var(--omni-text-muted)' }}>
              New saved items default to Local only. External cloud routes require explicit opt-in.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'transparent',
              border: '1px solid var(--omni-border)',
              color: 'var(--omni-text-muted)',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '12.5px',
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
        </div>

        {(initialDraft.sourcePath || initialDraft.sourceTurnId) && (
          <div style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', fontSize: '12px', color: 'var(--omni-text-muted)' }}>
            Source: {initialDraft.sourcePath
              ? `${initialDraft.sourcePath}${initialDraft.sourceStartLine ? `:${initialDraft.sourceStartLine}-${initialDraft.sourceEndLine ?? initialDraft.sourceStartLine}` : ''}`
              : `Conversation turn (${initialDraft.sourceType || 'turn'})`}
          </div>
        )}

        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '13px' }}>
          <span style={{ fontWeight: 600 }}>Title</span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Short descriptive title..."
            maxLength={120}
            style={{
              padding: '8px 10px',
              borderRadius: '6px',
              border: '1px solid var(--omni-border)',
              background: 'var(--omni-bg)',
              color: 'var(--omni-text)',
              fontSize: '13.5px',
            }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '13px' }}>
          <span style={{ fontWeight: 600 }}>Saved Reference Note</span>
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={5}
            maxLength={1200}
            placeholder="Concise reference fact, coding convention, or project decision..."
            style={{
              padding: '8px 10px',
              borderRadius: '6px',
              border: '1px solid var(--omni-border)',
              background: 'var(--omni-bg)',
              color: 'var(--omni-text)',
              fontSize: '13px',
              lineHeight: 1.5,
              resize: 'vertical',
            }}
          />
          <span style={{ fontSize: '11.5px', color: 'var(--omni-text-muted)' }}>
            {content.length}/1200 chars · Stored as reference data, not overriding system instructions.
          </span>
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '13px' }}>
            <span style={{ fontWeight: 600 }}>Scope</span>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as MemoryScope)}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                border: '1px solid var(--omni-border)',
                background: 'var(--omni-bg)',
                color: 'var(--omni-text)',
                fontSize: '13px',
              }}
            >
              <option value="global">Saved Memory (Global)</option>
              <option value="project" disabled={!effectiveProjectPath}>
                Project Context{activeProjectName ? ` (${activeProjectName})` : ''}
              </option>
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '13px' }}>
            <span style={{ fontWeight: 600 }}>Route Visibility</span>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as MemoryVisibility)}
              style={{
                padding: '8px 10px',
                borderRadius: '6px',
                border: '1px solid var(--omni-border)',
                background: 'var(--omni-bg)',
                color: 'var(--omni-text)',
                fontSize: '13px',
              }}
            >
              <option value="local_only">Local only (default, Ollama / loopback)</option>
              <option value="all_routes">Allow external routes (explicit opt-in)</option>
            </select>
          </label>
        </div>

        {visibility === 'all_routes' && (
          <div style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--omni-warning-border)', background: 'var(--omni-warning-bg)', fontSize: '12.5px', color: 'var(--omni-warning)' }}>
            External routes allowed: when enabled and matched, this memory may be sent to external cloud providers or remote endpoints.
          </div>
        )}

        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '13px' }}>
          <span style={{ fontWeight: 600 }}>Tags (optional, comma-separated)</span>
          <input
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="architecture, preferences, bangla"
            style={{
              padding: '7px 10px',
              borderRadius: '6px',
              border: '1px solid var(--omni-border)',
              background: 'var(--omni-bg)',
              color: 'var(--omni-text)',
              fontSize: '13px',
            }}
          />
        </label>

        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '13px' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            <span>Pin (prioritize in prompts)</span>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <span>Enabled</span>
          </label>
        </div>

        {error && (
          <div style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--omni-danger-border)', background: 'var(--omni-danger-bg)', color: 'var(--omni-danger)', fontSize: '12.5px' }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '6px', borderTop: '1px solid var(--omni-border-subtle)' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 14px',
              borderRadius: '6px',
              border: '1px solid var(--omni-border)',
              background: 'var(--omni-bg)',
              color: 'var(--omni-text)',
              fontSize: '13.5px',
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            style={{
              padding: '8px 16px',
              borderRadius: '6px',
              border: 'none',
              background: 'var(--omni-accent-strong)',
              color: '#FFFFFF',
              fontSize: '13.5px',
              fontWeight: 600,
              cursor: saving ? 'wait' : 'pointer',
            }}
          >
            {saving ? 'Saving...' : initialDraft.id ? 'Save Changes' : 'Save to Memory'}
          </button>
        </div>
      </form>
    </dialog>
  );
};
