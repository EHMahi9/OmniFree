import React, { useState } from 'react';
import { Folder, PanelLeftClose, Plus, Settings } from 'lucide-react';
import { OmniFreeLogo } from '../brand/OmniFreeLogo';
import { CreatorSignature } from '../brand/CreatorSignature';
import type { ProviderId, ProviderState, UniversalAppSettings, WorkspaceProjectSummary } from '../../../../shared/types';

interface ModernSidebarProps {
  sessions: Array<{ id: string; title: string; createdAt: string; updatedAt: string; turnCount: number }>;
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onDeleteSession: (id: string) => void;
  providerStates: Record<ProviderId, ProviderState>;
  onOpenLogin: (id: ProviderId) => void;
  onOpenSettings: () => void;
  developerMode: boolean;
  onToggleDeveloperMode: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  settings?: UniversalAppSettings;
  projectSummary?: WorkspaceProjectSummary | null;
  onOpenProject?: () => void;
  onCloseProject?: () => void;
  onBrowseSources?: () => void;
  onOpenModels?: () => void;
}

export const ModernSidebar: React.FC<ModernSidebarProps> = ({
  sessions,
  activeSessionId,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  providerStates,
  onOpenLogin,
  onOpenSettings,
  developerMode,
  onToggleDeveloperMode,
  isCollapsed = false,
  onToggleCollapse,
  settings,
  projectSummary,
  onOpenProject,
  onCloseProject,
  onBrowseSources,
  onOpenModels,
}) => {
  void providerStates;
  void onOpenLogin;
  void developerMode;
  void onToggleDeveloperMode;
  void settings;
  const [filterQuery, setFilterQuery] = useState('');

  const filteredSessions = sessions.filter((s) =>
    s.title.toLowerCase().includes(filterQuery.toLowerCase())
  );

  if (isCollapsed) {
    return (
      <aside
        aria-label="Collapsed workspace navigation"
        style={{
          width: '56px',
          minWidth: '56px',
          background: 'var(--omni-surface)',
          borderRight: '1px solid var(--omni-border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '12px 0',
          height: '100vh',
          userSelect: 'none',
          gap: '12px',
        }}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Expand OmniFree sidebar"
          title="OmniFree — Expand Sidebar"
          style={{
            width: '38px',
            height: '38px',
            background: 'var(--omni-accent-bg)',
            border: '1px solid var(--omni-accent-border)',
            borderRadius: '10px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0,
          }}
        >
          <OmniFreeLogo size={24} showLockup={false} />
        </button>

        <button
          type="button"
          onClick={onNewSession}
          aria-label="New chat"
          title="New Chat"
          style={{
            width: '36px',
            height: '36px',
            borderRadius: '8px',
            background: 'var(--omni-accent-strong)',
            border: 'none',
            color: '#FFFFFF',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Plus size={18} />
        </button>

        {onOpenProject && (
          <button
            type="button"
            onClick={projectSummary ? onBrowseSources : onOpenProject}
            aria-label={projectSummary ? `Project ${projectSummary.name}` : 'Open project folder'}
            title={projectSummary ? `${projectSummary.name} (${projectSummary.indexedFiles} files)` : 'Open Project Folder'}
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '8px',
              background: projectSummary ? 'var(--omni-accent-bg)' : 'transparent',
              border: '1px solid var(--omni-border)',
              color: projectSummary ? 'var(--omni-accent)' : 'var(--omni-text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Folder size={17} />
          </button>
        )}

        <div style={{ marginTop: 'auto' }}>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Models & Settings"
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '8px',
              background: 'transparent',
              border: '1px solid var(--omni-border)',
              color: 'var(--omni-text-muted)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Settings size={17} />
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Project and chat sidebar"
      style={{
        width: '268px',
        minWidth: '240px',
        background: 'var(--omni-surface)',
        borderRight: '1px solid var(--omni-border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        userSelect: 'none',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '12px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--omni-border-subtle)',
        }}
      >
        <OmniFreeLogo size={20} showLockup={true} />
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse sidebar"
          title="Collapse Sidebar"
          style={{
            background: 'transparent',
            border: '1px solid var(--omni-border)',
            color: 'var(--omni-text-muted)',
            cursor: 'pointer',
            padding: '5px',
            borderRadius: '6px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      {/* Project Workspace Card */}
      <div style={{ padding: '12px 12px 6px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div
          style={{
            padding: '10px',
            borderRadius: '8px',
            background: 'var(--omni-bg)',
            border: '1px solid var(--omni-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--omni-text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              Project Folder
            </span>
            {projectSummary && onCloseProject && (
              <button
                type="button"
                onClick={onCloseProject}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--omni-text-muted)',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Close
              </button>
            )}
          </div>

          {projectSummary ? (
            <>
              <div
                title={projectSummary.rootPath}
                style={{
                  fontSize: '14px',
                  fontWeight: 600,
                  color: 'var(--omni-accent)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {projectSummary.name}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>
                {projectSummary.indexedFiles} files indexed locally
              </div>
              <div style={{ display: 'flex', gap: '6px', marginTop: '2px' }}>
                {onBrowseSources && (
                  <button
                    type="button"
                    onClick={onBrowseSources}
                    style={{
                      flex: 1,
                      padding: '5px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text)',
                      fontSize: '12px',
                      fontWeight: 500,
                      cursor: 'pointer',
                    }}
                  >
                    Browse Sources
                  </button>
                )}
                {onOpenProject && (
                  <button
                    type="button"
                    onClick={onOpenProject}
                    style={{
                      padding: '5px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--omni-border)',
                      background: 'var(--omni-surface)',
                      color: 'var(--omni-text-muted)',
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    Change
                  </button>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenProject}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: '6px',
                border: '1px dashed var(--omni-border)',
                background: 'var(--omni-surface)',
                color: 'var(--omni-text)',
                fontSize: '13px',
                fontWeight: 500,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              + Open Project Folder...
            </button>
          )}
        </div>

        {/* New Chat & Search */}
        <button
          type="button"
          onClick={onNewSession}
          style={{
            width: '100%',
            background: 'var(--omni-accent-strong)',
            border: 'none',
            color: '#FFFFFF',
            padding: '8px 12px',
            borderRadius: '6px',
            fontWeight: 600,
            fontSize: '14px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
          }}
        >
          <span>+</span> New Chat
        </button>

        <input
          type="text"
          aria-label="Filter chats"
          placeholder="Filter chats..."
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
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
      </div>

      {/* Chats List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '6px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '3px',
        }}
      >
        <div
          style={{
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--omni-text-muted)',
            textTransform: 'uppercase',
            letterSpacing: '0.4px',
            padding: '6px 8px 4px 8px',
          }}
        >
          Chats ({filteredSessions.length})
        </div>

        {filteredSessions.length === 0 ? (
          <div style={{ padding: '24px 10px', textAlign: 'center', color: 'var(--omni-text-muted)', fontSize: '13px' }}>
            No chats match.
          </div>
        ) : (
          filteredSessions.map((s) => {
            const isActive = s.id === activeSessionId;
            return (
              <div
                key={s.id}
                style={{
                  padding: '7px 8px',
                  borderRadius: '6px',
                  background: isActive ? 'var(--omni-accent-bg)' : 'transparent',
                  border: isActive ? '1px solid var(--omni-accent-border)' : '1px solid transparent',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '6px',
                }}
              >
                <button
                  type="button"
                  onClick={() => onSelectSession(s.id)}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    textAlign: 'left',
                    cursor: 'pointer',
                    fontSize: '13.5px',
                    color: isActive ? 'var(--omni-text)' : 'var(--omni-text-secondary)',
                    fontWeight: isActive ? 600 : 400,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    flex: 1,
                  }}
                >
                  {s.title}
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirm(`Delete chat "${s.title}"?`)) onDeleteSession(s.id);
                  }}
                  aria-label={`Delete chat ${s.title}`}
                  title="Delete chat"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--omni-text-muted)',
                    cursor: 'pointer',
                    fontSize: '13px',
                    padding: '2px 5px',
                    borderRadius: '4px',
                  }}
                >
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Footer */}
      <div
        style={{
          padding: '10px 12px',
          borderTop: '1px solid var(--omni-border-subtle)',
          background: 'var(--omni-surface)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {onOpenModels && (
            <button
              type="button"
              onClick={onOpenModels}
              style={{
                background: 'transparent',
                border: '1px solid var(--omni-border)',
                color: 'var(--omni-text)',
                cursor: 'pointer',
                padding: '5px 8px',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 500,
              }}
            >
              Models
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            style={{
              background: 'transparent',
              border: '1px solid var(--omni-border)',
              color: 'var(--omni-text-muted)',
              cursor: 'pointer',
              padding: '5px 8px',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: 500,
            }}
          >
            Settings
          </button>
        </div>

        <CreatorSignature />
      </div>
    </aside>
  );
};
