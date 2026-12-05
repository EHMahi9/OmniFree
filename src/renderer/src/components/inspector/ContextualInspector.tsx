import React, { useEffect, useState } from 'react';
import type {
  ArtifactKind,
  CouncilTurn,
  MemoryVisibility,
  SavedMemoryItem,
  WorkspaceArtifact,
  WorkspaceCitation,
  WorkspaceProjectSummary,
  WorkspaceTreeEntry,
} from '../../../../shared/types';
import type { InspectorTab } from '../../state/useWorkspaceStore';
import type { MemorySaveDraft } from '../modals/SaveToMemoryModal';
import { MarkdownRenderer } from '../chat/MarkdownRenderer';

interface ContextualInspectorProps {
  isOpen: boolean;
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onClose: () => void;
  projectSummary: WorkspaceProjectSummary | null;
  projectFiles: WorkspaceTreeEntry[];
  inspectedCitation: WorkspaceCitation | null;
  onSelectCitation: (citation: WorkspaceCitation | null) => void;
  onOpenProject: () => void;
  onAttachPath: (filePath: string) => void;
  artifacts: WorkspaceArtifact[];
  selectedArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  onSaveArtifact: (input: {
    id?: string;
    title: string;
    kind: ArtifactKind;
    language?: string;
    content: string;
    note?: string;
  }) => Promise<void> | void;
  onExportArtifact: (artifactId: string) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean; error?: string } | undefined>;
  reviewTurn: CouncilTurn | null;
  activityLogs: string[];
  memories?: SavedMemoryItem[];
  memoryEnabled?: boolean;
  onToggleMemoryEnabled?: (enabled: boolean) => void;
  onOpenMemoryModal?: (draft: MemorySaveDraft) => void;
  onToggleMemoryItem?: (params: { id: string; enabled?: boolean; pinned?: boolean; visibility?: MemoryVisibility }) => Promise<void> | void;
  onDeleteMemoryItem?: (id: string) => Promise<void> | void;
  onRelinkProject?: (oldProjectPath: string, newProjectPath: string) => Promise<void> | void;
  onExportMemoryPack?: () => Promise<{ ok: boolean; filePath?: string; canceled?: boolean; error?: string } | undefined>;
  onImportMemoryPack?: () => Promise<{ ok: boolean; importedCount?: number; skippedCount?: number; canceled?: boolean; error?: string } | undefined>;
}

export const ContextualInspector: React.FC<ContextualInspectorProps> = ({
  isOpen,
  activeTab,
  onTabChange,
  onClose,
  projectSummary,
  projectFiles,
  inspectedCitation,
  onSelectCitation,
  onOpenProject,
  onAttachPath,
  artifacts,
  selectedArtifactId,
  onSelectArtifact,
  onSaveArtifact,
  onExportArtifact,
  reviewTurn,
  activityLogs,
  memories = [],
  memoryEnabled = true,
  onToggleMemoryEnabled,
  onOpenMemoryModal,
  onToggleMemoryItem,
  onDeleteMemoryItem,
  onRelinkProject,
  onExportMemoryPack,
  onImportMemoryPack,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [memoryScopeFilter, setMemoryScopeFilter] = useState<'all' | 'global' | 'project'>('all');
  const [memoryNotice, setMemoryNotice] = useState('');
  const [searchResults, setSearchResults] = useState<WorkspaceCitation[]>([]);
  const [filePreview, setFilePreview] = useState<{
    relativePath: string;
    startLine: number;
    endLine: number;
    content: string;
  } | null>(null);

  const activeArtifact = artifacts.find((a) => a.id === selectedArtifactId) || artifacts[0] || null;
  const [editingTitle, setEditingTitle] = useState('');
  const [editingContent, setEditingContent] = useState('');
  const [selectedVersionIdx, setSelectedVersionIdx] = useState<number>(-1);
  const [artifactNotice, setArtifactNotice] = useState('');

  useEffect(() => {
    if (inspectedCitation) {
      setFilePreview({
        relativePath: inspectedCitation.relativePath,
        startLine: inspectedCitation.startLine,
        endLine: inspectedCitation.endLine,
        content: inspectedCitation.snippet,
      });
    }
  }, [inspectedCitation]);

  useEffect(() => {
    if (activeArtifact) {
      setEditingTitle(activeArtifact.title);
      setEditingContent(activeArtifact.content);
      setSelectedVersionIdx(-1);
    } else {
      setEditingTitle('');
      setEditingContent('');
    }
  }, [activeArtifact?.id, activeArtifact?.updatedAt]);

  if (!isOpen) return null;

  const handleWorkspaceSearch = async () => {
    if (!searchQuery.trim() || typeof window === 'undefined' || !window.electronAPI?.workspaceSearch) return;
    const res = await window.electronAPI.workspaceSearch(searchQuery.trim(), 8);
    setSearchResults(res?.citations || []);
  };

  const handleOpenFileSnippet = async (relPath: string) => {
    if (typeof window === 'undefined' || !window.electronAPI?.workspaceReadFileSnippet) return;
    const res = await window.electronAPI.workspaceReadFileSnippet(relPath, 1, 120);
    if (res?.ok && res.content !== undefined) {
      setFilePreview({
        relativePath: res.relativePath || relPath,
        startLine: res.startLine || 1,
        endLine: res.endLine || 1,
        content: res.content,
      });
      onSelectCitation(null);
    }
  };

  const handleVersionSelect = (idx: number) => {
    setSelectedVersionIdx(idx);
    if (!activeArtifact) return;
    if (idx === -1) {
      setEditingContent(activeArtifact.content);
    } else if (activeArtifact.versions[idx]) {
      setEditingContent(activeArtifact.versions[idx].content);
    }
  };

  const handleSave = async () => {
    if (!editingContent.trim()) return;
    await onSaveArtifact({
      id: activeArtifact?.id,
      title: editingTitle.trim() || 'Untitled Artifact',
      kind: activeArtifact?.kind || 'markdown',
      language: activeArtifact?.language,
      content: editingContent,
      note: activeArtifact ? 'Edited in Inspector' : 'Created in Inspector',
    });
    setArtifactNotice('Saved version snapshot.');
    setTimeout(() => setArtifactNotice(''), 2500);
  };

  const handleExport = async () => {
    if (!activeArtifact) return;
    const res = await onExportArtifact(activeArtifact.id);
    if (res?.ok && res.filePath) {
      setArtifactNotice(`Exported to ${res.filePath}`);
      setTimeout(() => setArtifactNotice(''), 3000);
    } else if (res?.error) {
      setArtifactNotice(res.error);
    }
  };

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'sources', label: 'Sources' },
    { id: 'memory', label: `Memory${memories.length > 0 ? ` (${memories.length})` : ''}` },
    { id: 'artifact', label: `Artifact${artifacts.length > 0 ? ` (${artifacts.length})` : ''}` },
    { id: 'review', label: 'Review' },
    { id: 'activity', label: 'Activity' },
  ];

  return (
    <aside className="omni-inspector-panel" aria-label="Contextual Inspector">
      {/* Header */}
      <div
        style={{
          padding: '10px 14px',
          borderBottom: '1px solid var(--omni-border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          background: 'var(--omni-surface)',
        }}
      >
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }} role="tablist" aria-label="Inspector sections">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                style={{
                  padding: '5px 9px',
                  borderRadius: '6px',
                  border: active ? '1px solid var(--omni-accent-border)' : '1px solid transparent',
                  background: active ? 'var(--omni-accent-bg)' : 'transparent',
                  color: active ? 'var(--omni-accent)' : 'var(--omni-text-muted)',
                  fontSize: '13px',
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          style={{
            background: 'transparent',
            border: '1px solid var(--omni-border)',
            color: 'var(--omni-text-muted)',
            borderRadius: '6px',
            padding: '3px 8px',
            cursor: 'pointer',
            fontSize: '13px',
          }}
        >
          Close
        </button>
      </div>

      {/* Body */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {activeTab === 'sources' && (
          <>
            {!projectSummary ? (
              <div
                style={{
                  padding: '16px',
                  borderRadius: '8px',
                  border: '1px dashed var(--omni-border)',
                  background: 'var(--omni-bg)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--omni-text)' }}>
                  No project folder opened
                </div>
                <p style={{ fontSize: '13px', color: 'var(--omni-text-muted)', lineHeight: 1.55 }}>
                  Open a folder of code, Markdown, or research notes to search locally and attach verified line citations to answers.
                </p>
                <button
                  type="button"
                  onClick={onOpenProject}
                  style={{
                    alignSelf: 'flex-start',
                    padding: '7px 12px',
                    borderRadius: '6px',
                    border: 'none',
                    background: 'var(--omni-accent-strong)',
                    color: '#FFFFFF',
                    fontSize: '13.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Open Project Folder
                </button>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    aria-label="Search indexed project files"
                    placeholder={`Search ${projectSummary.indexedFiles} files...`}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleWorkspaceSearch();
                    }}
                    style={{
                      flex: 1,
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-bg)',
                      color: 'var(--omni-text)',
                      fontSize: '13px',
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleWorkspaceSearch}
                    style={{
                      padding: '7px 10px',
                      borderRadius: '6px',
                      border: 'none',
                      background: 'var(--omni-accent-strong)',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Find
                  </button>
                </div>

                {filePreview && (
                  <div
                    style={{
                      borderRadius: '8px',
                      border: '1px solid var(--omni-accent-border)',
                      background: 'var(--omni-bg)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        padding: '8px 10px',
                        borderBottom: '1px solid var(--omni-border-subtle)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '12px',
                      }}
                    >
                      <span style={{ fontFamily: 'var(--omni-font-mono)', color: 'var(--omni-accent)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {filePreview.relativePath}:{filePreview.startLine}-{filePreview.endLine}
                      </span>
                      <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                        {onOpenMemoryModal && (
                          <button
                            type="button"
                            onClick={() => {
                              const absPath = projectSummary
                                ? `${projectSummary.rootPath.replace(/\/+$/, '')}/${filePreview.relativePath}`
                                : filePreview.relativePath;
                              onOpenMemoryModal({
                                title: `Source: ${filePreview.relativePath}:${filePreview.startLine}-${filePreview.endLine}`,
                                content: filePreview.content.slice(0, 1200),
                                scope: projectSummary ? 'project' : 'global',
                                projectPath: projectSummary?.rootPath,
                                visibility: 'local_only',
                                sourceType: 'citation',
                                sourcePath: absPath,
                                sourceStartLine: filePreview.startLine,
                                sourceEndLine: filePreview.endLine,
                              });
                            }}
                            style={{
                              padding: '2px 7px',
                              borderRadius: '4px',
                              border: '1px solid var(--omni-border)',
                              background: 'var(--omni-surface)',
                              color: 'var(--omni-accent)',
                              fontSize: '12px',
                              cursor: 'pointer',
                            }}
                          >
                            Save to Memory
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onAttachPath(filePreview.relativePath)}
                          style={{
                            padding: '2px 7px',
                            borderRadius: '4px',
                            border: '1px solid var(--omni-border)',
                            background: 'var(--omni-surface)',
                            color: 'var(--omni-text)',
                            fontSize: '12px',
                            cursor: 'pointer',
                          }}
                        >
                          + Attach
                        </button>
                      </div>
                    </div>
                    <pre
                      style={{
                        margin: 0,
                        padding: '10px',
                        fontSize: '12px',
                        lineHeight: 1.5,
                        fontFamily: 'var(--omni-font-mono)',
                        overflowX: 'auto',
                        maxHeight: '240px',
                        color: 'var(--omni-text)',
                      }}
                    >
                      {filePreview.content}
                    </pre>
                  </div>
                )}

                {searchResults.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--omni-text-muted)' }}>
                      Search Matches ({searchResults.length})
                    </div>
                    {searchResults.map((cit) => (
                      <button
                        key={cit.id}
                        type="button"
                        onClick={() => onSelectCitation(cit)}
                        style={{
                          textAlign: 'left',
                          padding: '8px 10px',
                          borderRadius: '6px',
                          border: '1px solid var(--omni-border)',
                          background: 'var(--omni-bg)',
                          color: 'var(--omni-text)',
                          cursor: 'pointer',
                          fontSize: '12.5px',
                        }}
                      >
                        <div style={{ fontFamily: 'var(--omni-font-mono)', color: 'var(--omni-accent)' }}>
                          {cit.relativePath}:{cit.startLine}-{cit.endLine}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--omni-text-muted)' }}>
                    Indexed Files ({projectFiles.length})
                  </div>
                  <div style={{ maxHeight: '240px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    {projectFiles.slice(0, 120).map((f) => (
                      <div
                        key={f.relativePath}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '6px',
                          padding: '4px 6px',
                          borderRadius: '4px',
                          fontSize: '12px',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenFileSnippet(f.relativePath)}
                          style={{
                            background: 'transparent',
                            border: 'none',
                            padding: 0,
                            textAlign: 'left',
                            color: 'var(--omni-text-secondary)',
                            fontFamily: 'var(--omni-font-mono)',
                            cursor: 'pointer',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            flex: 1,
                          }}
                        >
                          {f.relativePath}
                        </button>
                        <button
                          type="button"
                          onClick={() => onAttachPath(f.relativePath)}
                          aria-label={`Attach ${f.relativePath}`}
                          style={{
                            background: 'transparent',
                            border: '1px solid var(--omni-border)',
                            color: 'var(--omni-text-muted)',
                            borderRadius: '4px',
                            padding: '1px 6px',
                            fontSize: '11px',
                            cursor: 'pointer',
                          }}
                        >
                          +
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {activeTab === 'artifact' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--omni-text)' }}>
                Editable Inspector Artifact
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditingTitle('New Working Note');
                  setEditingContent('# Working Note\n\n');
                }}
                style={{
                  padding: '4px 8px',
                  borderRadius: '6px',
                  border: '1px solid var(--omni-border)',
                  background: 'var(--omni-bg)',
                  color: 'var(--omni-text)',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                + New Note
              </button>
            </div>

            {artifacts.length > 0 && (
              <select
                aria-label="Select saved artifact"
                value={activeArtifact?.id || ''}
                onChange={(e) => onSelectArtifact(e.target.value)}
                style={{
                  padding: '7px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--omni-border)',
                  background: 'var(--omni-bg)',
                  color: 'var(--omni-text)',
                  fontSize: '13px',
                }}
              >
                {artifacts.map((art) => (
                  <option key={art.id} value={art.id}>
                    [{art.kind}] {art.title} (v{art.versions.length})
                  </option>
                ))}
              </select>
            )}

            {activeArtifact && activeArtifact.versions.length > 1 && (
              <select
                aria-label="Artifact version history"
                value={selectedVersionIdx}
                onChange={(e) => handleVersionSelect(Number(e.target.value))}
                style={{
                  padding: '6px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--omni-border)',
                  background: 'var(--omni-bg)',
                  color: 'var(--omni-text-muted)',
                  fontSize: '12px',
                }}
              >
                <option value={-1}>Latest Version ({activeArtifact.versions.length})</option>
                {activeArtifact.versions.map((ver, idx) => (
                  <option key={ver.versionId} value={idx}>
                    v{idx + 1} · {new Date(ver.timestamp).toLocaleTimeString()} ({ver.note || 'Snapshot'})
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              aria-label="Artifact title"
              placeholder="Artifact title..."
              value={editingTitle}
              onChange={(e) => setEditingTitle(e.target.value)}
              style={{
                padding: '7px 10px',
                borderRadius: '6px',
                border: '1px solid var(--omni-border)',
                background: 'var(--omni-bg)',
                color: 'var(--omni-text)',
                fontSize: '13.5px',
                fontWeight: 600,
              }}
            />

            <textarea
              aria-label="Artifact content editor"
              value={editingContent}
              onChange={(e) => setEditingContent(e.target.value)}
              rows={13}
              placeholder="Save any answer, table, or diff into this workspace to edit, version, and export..."
              style={{
                padding: '10px',
                borderRadius: '6px',
                border: '1px solid var(--omni-border)',
                background: 'var(--omni-bg)',
                color: 'var(--omni-text)',
                fontFamily: 'var(--omni-font-mono)',
                fontSize: '12.5px',
                lineHeight: 1.55,
                resize: 'vertical',
              }}
            />

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={handleSave}
                disabled={!editingContent.trim()}
                style={{
                  padding: '7px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  background: 'var(--omni-accent-strong)',
                  color: '#FFFFFF',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: editingContent.trim() ? 'pointer' : 'not-allowed',
                }}
              >
                Save Version
              </button>
              {activeArtifact && (
                <button
                  type="button"
                  onClick={handleExport}
                  style={{
                    padding: '7px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    color: 'var(--omni-text)',
                    fontSize: '13px',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Export File...
                </button>
              )}
              {onOpenMemoryModal && editingContent.trim() && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenMemoryModal({
                      title: editingTitle.trim() || activeArtifact?.title || 'Artifact Note',
                      content: editingContent.trim().slice(0, 1200),
                      scope: projectSummary ? 'project' : 'global',
                      projectPath: projectSummary?.rootPath,
                      visibility: 'local_only',
                      sourceType: 'artifact',
                      sourceTurnId: activeArtifact?.turnId,
                    })
                  }
                  style={{
                    padding: '7px 12px',
                    borderRadius: '6px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    color: 'var(--omni-accent)',
                    fontSize: '13px',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  Save to Memory
                </button>
              )}
            </div>

            {artifactNotice && (
              <div style={{ fontSize: '12.5px', color: 'var(--omni-success)' }}>{artifactNotice}</div>
            )}
          </>
        )}

        {activeTab === 'memory' && (() => {
          const activeRoot = projectSummary?.rootPath || '';
          const filtered = memories.filter((m) => {
            if (memoryScopeFilter === 'global') return m.scope === 'global';
            if (memoryScopeFilter === 'project') {
              if (m.scope !== 'project') return false;
              return activeRoot ? m.projectPath === activeRoot : true;
            }
            return true;
          });
          const relinkCandidates = Array.from(
            new Set(
              memories
                .filter((m) => m.scope === 'project' && m.projectPath && (!activeRoot || m.projectPath !== activeRoot))
                .map((m) => m.projectPath as string)
            )
          );

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={memoryEnabled}
                    onChange={(e) => onToggleMemoryEnabled?.(e.target.checked)}
                  />
                  <span>Saved Memory {memoryEnabled ? 'On' : 'Off'}</span>
                </label>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {onImportMemoryPack && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onImportMemoryPack();
                        if (res?.canceled) return;
                        if (res?.ok) {
                          setMemoryNotice(`Imported ${res.importedCount ?? 0} memory item(s) as Local only.`);
                        } else {
                          setMemoryNotice(res?.error || 'Import failed.');
                        }
                      }}
                      style={{
                        padding: '5px 9px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-bg)',
                        color: 'var(--omni-text-secondary)',
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                    >
                      Import Pack
                    </button>
                  )}
                  {onExportMemoryPack && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onExportMemoryPack();
                        if (res?.canceled) return;
                        if (res?.ok && res.filePath) {
                          setMemoryNotice(`Exported pack to ${res.filePath}`);
                        } else {
                          setMemoryNotice(res?.error || 'Export failed.');
                        }
                      }}
                      style={{
                        padding: '5px 9px',
                        borderRadius: '6px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-bg)',
                        color: 'var(--omni-text-secondary)',
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                    >
                      Export Pack
                    </button>
                  )}
                  {onOpenMemoryModal && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenMemoryModal({
                          title: '',
                          content: '',
                          scope: projectSummary ? 'project' : 'global',
                          projectPath: projectSummary?.rootPath,
                          visibility: 'local_only',
                          sourceType: 'manual',
                        })
                      }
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
                      + New Memory
                    </button>
                  )}
                </div>
              </div>

              {memoryNotice && (
                <div style={{ padding: '7px 10px', borderRadius: '6px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', fontSize: '12px', color: 'var(--omni-accent)' }}>
                  {memoryNotice}
                </div>
              )}

              {!memoryEnabled && (
                <div style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--omni-warning-border)', background: 'var(--omni-warning-bg)', fontSize: '12px', color: 'var(--omni-warning)' }}>
                  Saved Memory is turned off. Stored items remain here and will not be injected into prompts until re-enabled.
                </div>
              )}

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {(['all', 'global', 'project'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setMemoryScopeFilter(mode)}
                    style={{
                      padding: '4px 9px',
                      borderRadius: '6px',
                      border: memoryScopeFilter === mode ? '1px solid var(--omni-accent-border)' : '1px solid var(--omni-border)',
                      background: memoryScopeFilter === mode ? 'var(--omni-accent-bg)' : 'var(--omni-bg)',
                      color: memoryScopeFilter === mode ? 'var(--omni-accent)' : 'var(--omni-text-muted)',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {mode === 'all' ? 'All' : mode === 'global' ? 'Global' : 'Project'}
                  </button>
                ))}
              </div>

              {projectSummary && onRelinkProject && relinkCandidates.length > 0 && (
                <div style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--omni-border)', background: 'var(--omni-bg)', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
                  <span style={{ color: 'var(--omni-text-muted)' }}>
                    Found project memories linked to another folder path:
                  </span>
                  {relinkCandidates.map((oldPath) => (
                    <button
                      key={oldPath}
                      type="button"
                      onClick={() => void onRelinkProject(oldPath, projectSummary.rootPath)}
                      style={{
                        alignSelf: 'flex-start',
                        padding: '4px 8px',
                        borderRadius: '5px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-surface)',
                        color: 'var(--omni-accent)',
                        fontSize: '11.5px',
                        cursor: 'pointer',
                      }}
                    >
                      Relink "{oldPath.split('/').pop() || oldPath}" -&gt; {projectSummary.name}
                    </button>
                  ))}
                </div>
              )}

              {filtered.length === 0 ? (
                <div style={{ padding: '14px', borderRadius: '8px', border: '1px dashed var(--omni-border)', background: 'var(--omni-bg)', fontSize: '12.5px', color: 'var(--omni-text-muted)', lineHeight: 1.55 }}>
                  No saved memories in this view. Click <strong>+ New Memory</strong> or use <strong>Save to Memory</strong> on any answer, source snippet, or artifact.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {filtered.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        padding: '10px',
                        borderRadius: '8px',
                        border: '1px solid var(--omni-border)',
                        background: 'var(--omni-bg)',
                        opacity: item.enabled ? 1 : 0.6,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--omni-text)' }}>{item.title}</div>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', flexShrink: 0 }}>
                          <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '4px', border: '1px solid var(--omni-border)', color: 'var(--omni-text-muted)' }}>
                            {item.scope === 'project' ? 'Project' : 'Global'}
                          </span>
                          <span
                            style={{
                              fontSize: '11px',
                              padding: '1px 6px',
                              borderRadius: '4px',
                              border: `1px solid ${item.visibility === 'all_routes' ? 'var(--omni-warning-border)' : 'var(--omni-accent-border)'}`,
                              color: item.visibility === 'all_routes' ? 'var(--omni-warning)' : 'var(--omni-accent)',
                            }}
                          >
                            {item.visibility === 'all_routes' ? 'External OK' : 'Local only'}
                          </span>
                          {item.pinned && (
                            <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '4px', border: '1px solid var(--omni-accent-border)', color: 'var(--omni-accent)' }}>
                              Pinned
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ fontSize: '12.5px', color: 'var(--omni-text-secondary)', lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>
                        {item.content}
                      </div>

                      {item.sourcePath && (
                        <div style={{ fontSize: '11px', fontFamily: 'var(--omni-font-mono)', color: 'var(--omni-text-muted)' }}>
                          Source: {item.sourcePath}{item.sourceStartLine ? `:${item.sourceStartLine}-${item.sourceEndLine ?? item.sourceStartLine}` : ''}
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', paddingTop: '4px' }}>
                        {onToggleMemoryItem && (
                          <>
                            <button
                              type="button"
                              onClick={() => void onToggleMemoryItem({ id: item.id, enabled: !item.enabled })}
                              style={{ fontSize: '11.5px', padding: '3px 7px', borderRadius: '4px', border: '1px solid var(--omni-border)', background: 'var(--omni-surface)', color: 'var(--omni-text)', cursor: 'pointer' }}
                            >
                              {item.enabled ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void onToggleMemoryItem({ id: item.id, pinned: !item.pinned })}
                              style={{ fontSize: '11.5px', padding: '3px 7px', borderRadius: '4px', border: '1px solid var(--omni-border)', background: 'var(--omni-surface)', color: 'var(--omni-text)', cursor: 'pointer' }}
                            >
                              {item.pinned ? 'Unpin' : 'Pin'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void onToggleMemoryItem({
                                  id: item.id,
                                  visibility: item.visibility === 'all_routes' ? 'local_only' : 'all_routes',
                                })
                              }
                              style={{ fontSize: '11.5px', padding: '3px 7px', borderRadius: '4px', border: '1px solid var(--omni-border)', background: 'var(--omni-surface)', color: 'var(--omni-warning)', cursor: 'pointer' }}
                            >
                              {item.visibility === 'all_routes' ? 'Restrict to Local' : 'Allow External'}
                            </button>
                          </>
                        )}
                        {onOpenMemoryModal && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenMemoryModal({
                                id: item.id,
                                title: item.title,
                                content: item.content,
                                scope: item.scope,
                                projectPath: item.projectPath,
                                visibility: item.visibility,
                                enabled: item.enabled,
                                pinned: item.pinned,
                                tags: item.tags,
                                sourceType: item.sourceType,
                                sourceSessionId: item.sourceSessionId,
                                sourceTurnId: item.sourceTurnId,
                                sourcePath: item.sourcePath,
                                sourceStartLine: item.sourceStartLine,
                                sourceEndLine: item.sourceEndLine,
                              })
                            }
                            style={{ fontSize: '11.5px', padding: '3px 7px', borderRadius: '4px', border: '1px solid var(--omni-border)', background: 'var(--omni-surface)', color: 'var(--omni-accent)', cursor: 'pointer' }}
                          >
                            Edit
                          </button>
                        )}
                        {onDeleteMemoryItem && (
                          <button
                            type="button"
                            onClick={() => void onDeleteMemoryItem(item.id)}
                            style={{ fontSize: '11.5px', padding: '3px 7px', borderRadius: '4px', border: '1px solid var(--omni-danger-border)', background: 'var(--omni-danger-bg)', color: 'var(--omni-danger)', cursor: 'pointer' }}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {activeTab === 'review' && (
          <>
            {!reviewTurn ? (
              <div style={{ fontSize: '13px', color: 'var(--omni-text-muted)', lineHeight: 1.55 }}>
                Click <strong>Review this answer</strong> on any response or run the Council to inspect reviewer changes, uncertainties, and individual member drafts here.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div
                  style={{
                    padding: '10px',
                    borderRadius: '8px',
                    border: '1px solid var(--omni-border)',
                    background: 'var(--omni-bg)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    fontSize: '12.5px',
                  }}
                >
                  <div style={{ fontWeight: 600, color: 'var(--omni-text)' }}>
                    {reviewTurn.resolvedModelLabel || 'Council Verification'}
                  </div>
                  <div style={{ color: 'var(--omni-text-muted)' }}>
                    Quorum: {reviewTurn.quorum}
                    {reviewTurn.latencyMs ? ` · ${reviewTurn.latencyMs} ms` : ''}
                    {reviewTurn.usage?.totalTokens ? ` · ${reviewTurn.usage.totalTokens} tokens` : ''}
                  </div>
                </div>

                {Array.isArray(reviewTurn.reviewerDiff) && reviewTurn.reviewerDiff.length > 0 && (
                  <div
                    style={{
                      padding: '10px',
                      borderRadius: '8px',
                      border: '1px solid var(--omni-accent-border)',
                      background: 'var(--omni-accent-bg)',
                      fontSize: '13px',
                    }}
                  >
                    <div style={{ fontWeight: 600, color: 'var(--omni-accent)', marginBottom: '6px' }}>
                      What Reviewer Changed
                    </div>
                    <ul style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px', color: 'var(--omni-text)' }}>
                      {reviewTurn.reviewerDiff.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {Array.isArray(reviewTurn.uncertainties) && reviewTurn.uncertainties.length > 0 && (
                  <div
                    style={{
                      padding: '10px',
                      borderRadius: '8px',
                      border: '1px solid var(--omni-warning-border)',
                      background: 'var(--omni-warning-bg)',
                      fontSize: '13px',
                    }}
                  >
                    <div style={{ fontWeight: 600, color: 'var(--omni-warning)', marginBottom: '6px' }}>
                      Remaining Uncertainties
                    </div>
                    <ul style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px', color: 'var(--omni-text)' }}>
                      {reviewTurn.uncertainties.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {reviewTurn.contributions.map((contrib, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px',
                      borderRadius: '8px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-bg)',
                      fontSize: '12.5px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', color: 'var(--omni-text)', fontWeight: 600 }}>
                      <span>{contrib.name}</span>
                      <span style={{ color: 'var(--omni-text-muted)' }}>{contrib.latencyMs} ms</span>
                    </div>
                    <MarkdownRenderer content={contrib.response} compact />
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === 'activity' && (
          <div
            style={{
              flex: 1,
              background: 'var(--omni-terminal-bg)',
              border: '1px solid var(--omni-border)',
              borderRadius: '8px',
              padding: '10px',
              fontFamily: 'var(--omni-font-mono)',
              fontSize: '12px',
              lineHeight: 1.5,
              color: 'var(--omni-terminal-text)',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              overflowY: 'auto',
            }}
          >
            {activityLogs.length === 0
              ? 'Run routing, source search, and execution logs appear here when triggered.'
              : activityLogs.join('')}
          </div>
        )}
      </div>
    </aside>
  );
};
