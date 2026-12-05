import React, { useEffect, useRef } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { OmniFreeLogo } from '../brand/OmniFreeLogo';
import { ModernSidebar } from '../sidebar/ModernSidebar';
import { MasterAnswerCard } from '../chat/MasterAnswerCard';
import { ModernComposer } from '../chat/ModernComposer';
import { ContextualInspector } from '../inspector/ContextualInspector';
import { SettingsModal } from '../modals/SettingsModal';
import { OnboardingModal } from '../modals/OnboardingModal';
import { CouncilPaywallModal } from '../modals/CouncilPaywallModal';
import { SaveToMemoryModal } from '../modals/SaveToMemoryModal';
import { useWorkspaceStore } from '../../state/useWorkspaceStore';
import type { OrchestratorSessionState, ProviderId } from '../../../../shared/types';

interface ModernAppLayoutProps {
  sessionState: OrchestratorSessionState;
  onOpenLogin: (id: ProviderId) => void;
  onClearSession: (id: ProviderId) => void;
  developerMode: boolean;
  onToggleDeveloperMode: () => void;
}

export const ModernAppLayout: React.FC<ModernAppLayoutProps> = ({
  sessionState,
  onOpenLogin,
  onClearSession,
  developerMode,
  onToggleDeveloperMode,
}) => {
  const store = useWorkspaceStore({ developerMode, onToggleDeveloperMode });
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef<boolean>(true);

  useEffect(() => {
    if (isNearBottomRef.current) {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [store.activeSession?.turns]);

  const handleChatScroll = () => {
    const el = chatContainerRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  const reviewTurn =
    store.activeSession?.turns.find((t) => t.id === store.selectedReviewTurnId) ||
    [...(store.activeSession?.turns || [])].reverse().find((t) => t.engine === 'council_pro' || Boolean(t.reviewOfTurnId)) ||
    null;

  const starterCards = [
    {
      title: 'Ask a question',
      description: 'Draft a coding, architecture, or writing question before sending.',
      action: () => store.setDraftPrompt('Explain the main modules and data flow in this project with file references.'),
    },
    {
      title: store.projectSummary ? `Search ${store.projectSummary.name}` : 'Open a project',
      description: store.projectSummary
        ? `Browse ${store.projectSummary.indexedFiles} locally indexed files or inspect citations.`
        : 'Index a local folder of code, Markdown, or notes for cited offline Q&A.',
      action: () => {
        if (store.projectSummary) {
          store.setInspectorTab('sources');
          store.setInspectorOpen(true);
        } else {
          void store.handleOpenProject();
        }
      },
    },
    {
      title: 'Summarize files',
      description: 'Attach files or notes to prefill a grounded summary request.',
      action: () => {
        void store.handleSelectAttachments();
        store.setDraftPrompt('Summarize the attached files: key decisions, open risks, and next steps.');
      },
    },
  ];

  const headerContextTitle = (() => {
    const title = store.activeSession?.title?.trim();
    if (title && title !== 'New Discussion') return title;
    if (store.projectSummary?.name) return store.projectSummary.name;
    return '';
  })();

  return (
    <div
      style={{
        display: 'flex',
        height: '100vh',
        width: '100vw',
        background: 'var(--omni-bg)',
        color: 'var(--omni-text)',
        fontFamily: 'var(--omni-font-sans)',
        overflow: 'hidden',
      }}
    >
      {/* Left Project & Chat Sidebar */}
      <ModernSidebar
        sessions={store.sessions}
        activeSessionId={store.activeSession?.id || null}
        onSelectSession={store.selectSession}
        onNewSession={store.handleNewSession}
        onDeleteSession={store.handleDeleteSession}
        providerStates={sessionState.providerStates}
        onOpenLogin={onOpenLogin}
        onOpenSettings={() => {
          store.setSettingsInitialTab('models');
          store.setSettingsOpen(true);
        }}
        onOpenModels={() => {
          store.setSettingsInitialTab('models');
          store.setSettingsOpen(true);
        }}
        developerMode={developerMode}
        onToggleDeveloperMode={onToggleDeveloperMode}
        isCollapsed={store.isSidebarCollapsed}
        onToggleCollapse={() => store.setIsSidebarCollapsed((prev) => !prev)}
        settings={store.settings}
        projectSummary={store.projectSummary}
        onOpenProject={() => void store.handleOpenProject()}
        onCloseProject={() => void store.handleCloseProject()}
        onBrowseSources={() => {
          store.setInspectorTab('sources');
          store.setInspectorOpen(true);
        }}
      />

      {/* Main Conversation Pane */}
      <main
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
          height: '100vh',
          overflow: 'hidden',
          background: 'var(--omni-bg)',
        }}
      >
        {/* Top Navigation */}
        <header
          style={{
            minHeight: '50px',
            padding: '8px 18px',
            borderBottom: '1px solid var(--omni-border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            background: 'var(--omni-surface)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 auto' }}>
            <button
              type="button"
              onClick={() => store.setIsSidebarCollapsed((prev) => !prev)}
              aria-label={store.isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={store.isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              style={{
                background: 'transparent',
                border: '1px solid var(--omni-border)',
                color: 'var(--omni-text-muted)',
                borderRadius: '6px',
                padding: '5px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {store.isSidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
            {store.isSidebarCollapsed && (
              <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, paddingRight: '4px' }}>
                <OmniFreeLogo size="sm" showIcon={false} showLockup={true} />
              </div>
            )}
            {headerContextTitle && (
              <span
                style={{
                  fontSize: '13.5px',
                  fontWeight: 500,
                  color: 'var(--omni-text-secondary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  paddingLeft: store.isSidebarCollapsed ? '6px' : '0',
                  borderLeft: store.isSidebarCollapsed ? '1px solid var(--omni-border-subtle)' : 'none',
                }}
              >
                {headerContextTitle}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => store.setInspectorOpen((prev) => !prev)}
              aria-expanded={store.inspectorOpen}
              style={{
                background: store.inspectorOpen ? 'var(--omni-accent-bg)' : 'transparent',
                border: `1px solid ${store.inspectorOpen ? 'var(--omni-accent-border)' : 'var(--omni-border)'}`,
                color: store.inspectorOpen ? 'var(--omni-accent)' : 'var(--omni-text-muted)',
                borderRadius: '6px',
                padding: '5px 10px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Inspector
            </button>
          </div>
        </header>

        {/* Transcript or Starter Hero */}
        <div
          ref={chatContainerRef}
          onScroll={handleChatScroll}
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '24px 20px 10px 20px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
          }}
        >
          {(!store.activeSession || store.activeSession.turns.length === 0) ? (
            <div
              className="omni-reading-column"
              style={{
                padding: '56px 16px',
                textAlign: 'center',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '14px',
              }}
            >
              <h1 style={{ fontSize: '22px', fontWeight: 600, margin: 0, color: 'var(--omni-text)' }}>
                Work on your project, locally or with free cloud routes
              </h1>
              <p style={{ fontSize: '15px', color: 'var(--omni-text-muted)', maxWidth: '58ch', margin: 0, lineHeight: 1.6 }}>
                Open a folder to search code and notes offline, verify sources with line citations, and save editable artifacts in the Inspector.
              </p>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: '10px',
                  width: '100%',
                  marginTop: '14px',
                }}
              >
                {starterCards.map((card) => (
                  <button
                    key={card.title}
                    type="button"
                    onClick={card.action}
                    style={{
                      background: 'var(--omni-surface)',
                      border: '1px solid var(--omni-border)',
                      color: 'var(--omni-text)',
                      padding: '14px',
                      borderRadius: '10px',
                      textAlign: 'left',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                    }}
                  >
                    <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--omni-accent)' }}>{card.title}</span>
                    <span style={{ fontSize: '13px', color: 'var(--omni-text-muted)', lineHeight: 1.45 }}>{card.description}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            store.activeSession.turns.map((turn) => (
              <MasterAnswerCard
                key={turn.id}
                turn={turn}
                continuationDisabled={Boolean(store.activeSessionRun)}
                onInspectCitation={store.openCitationInInspector}
                onReviewAnswer={(t) => void store.handleReviewTurn(t)}
                onContinueTurn={(t) => void store.handleContinueTurn(t)}
                onContinueLocally={(t) => void store.handleContinueLocally(t)}
                onReviewLocally={(t) => void store.handleReviewLocally(t)}
                onOpenReviewInspector={store.openReviewInInspector}
                onSaveArtifact={(t, idx) => void store.handleSaveArtifactFromTurn(t, idx)}
                onSaveToMemory={(draft) =>
                  store.openSaveToMemoryModal({
                    ...draft,
                    scope: store.projectSummary ? 'project' : 'global',
                    projectPath: store.projectSummary?.rootPath,
                  })
                }
              />
            ))
          )}
          <div ref={chatBottomRef} />
        </div>

        {store.activeSessionRun && (
          <div
            style={{
              alignSelf: 'center',
              marginBottom: '6px',
              fontSize: '12.5px',
              color: 'var(--omni-accent)',
              background: 'var(--omni-accent-bg)',
              border: '1px solid var(--omni-accent-border)',
              borderRadius: '999px',
              padding: '4px 12px',
            }}
          >
            {store.activeSessionRun.phaseLabel}
          </div>
        )}

        {/* Composer */}
        <ModernComposer
          onSend={store.handleSendPrompt}
          disabled={Boolean(store.activeSessionRun)}
          billingStatus={store.billingStatus}
          developerMode={developerMode}
          selectedEngine={store.selectedEngine}
          onEngineChange={store.setSelectedEngine}
          routingPolicy={store.routingPolicy}
          onRoutingPolicyChange={store.setRoutingPolicy}
          responseLength={store.responseLength}
          onResponseLengthChange={store.setResponseLength}
          ollamaStatus={store.ollamaStatus}
          projectSummary={store.projectSummary}
          activeSessionProjectPath={store.activeSession?.projectPath}
          onLinkSessionToActiveProject={() => void store.handleLinkSessionToActiveProject()}
          includeProjectSearch={store.includeProjectSearch}
          onToggleIncludeProjectSearch={store.setIncludeProjectSearch}
          useMemory={store.useMemory}
          onToggleUseMemory={store.setUseMemory}
          outboundPreview={store.outboundPreview}
          previewStaleNotice={store.previewStaleNotice}
          onPreviewContext={(q) => store.refreshOutboundPreview(q)}
          attachedPaths={store.attachedPaths}
          onSelectAttachments={() => void store.handleSelectAttachments()}
          onRemoveAttachment={(p) => store.setAttachedPaths((prev) => prev.filter((item) => item !== p))}
          destinationLabel={store.destinationLabel}
          customEndpoint={{
            baseUrl: store.settings.customBaseUrl,
            modelId: store.settings.customModelId,
            isPaid: store.settings.customIsPaid,
            apiKeyConfigured: store.settings.customApiKeyConfigured,
          }}
          draftPrompt={store.draftPrompt}
          onDraftPromptConsumed={() => store.setDraftPrompt('')}
          onRequestCouncilPaywall={() => store.setPaywallOpen(true)}
          onAbort={() => void store.handleAbortActiveRun()}
        />
      </main>

      {/* Right Contextual Inspector */}
      <ContextualInspector
        isOpen={store.inspectorOpen}
        activeTab={store.inspectorTab}
        onTabChange={store.setInspectorTab}
        onClose={() => store.setInspectorOpen(false)}
        projectSummary={store.projectSummary}
        projectFiles={store.projectFiles}
        inspectedCitation={store.inspectedCitation}
        onSelectCitation={store.setInspectedCitation}
        onOpenProject={() => void store.handleOpenProject()}
        onAttachPath={(filePath) => store.setAttachedPaths((prev) => Array.from(new Set([...prev, filePath])))}
        artifacts={store.artifacts}
        selectedArtifactId={store.selectedArtifactId}
        onSelectArtifact={store.setSelectedArtifactId}
        onSaveArtifact={store.handleSaveArtifactEdit}
        onExportArtifact={store.handleExportArtifact}
        reviewTurn={reviewTurn}
        activityLogs={store.activityLogs}
        memories={store.memorySnapshot.memories}
        memoryEnabled={store.settings.memoryEnabled !== false}
        onToggleMemoryEnabled={(enabled) => void store.handleUpdateSettings({ memoryEnabled: enabled })}
        onOpenMemoryModal={store.openSaveToMemoryModal}
        onToggleMemoryItem={store.handleToggleMemoryItem}
        onDeleteMemoryItem={store.handleDeleteMemoryItem}
        onRelinkProject={store.handleRelinkMemoryProject}
        onExportMemoryPack={store.handleExportMemoryPack}
        onImportMemoryPack={() => store.handleImportMemoryPack('force_local_only')}
      />

      {/* Modals */}
      <OnboardingModal
        isOpen={store.onboardingOpen}
        onClose={() => store.setOnboardingOpen(false)}
        ollamaStatus={store.ollamaStatus}
        onRefreshOllama={store.refreshOllama}
        onUpdateSettings={store.handleUpdateSettings}
        onSelectLocalModel={store.setSelectedEngine}
        onOpenProject={() => void store.handleOpenProject()}
      />

      <SettingsModal
        isOpen={store.settingsOpen}
        initialTab={store.settingsInitialTab}
        onClose={() => store.setSettingsOpen(false)}
        settings={store.settings}
        customInstructions={store.memorySnapshot.customInstructions}
        onSaveCustomInstructions={store.handleSaveCustomInstructions}
        onOpenMemoryInspector={() => {
          store.setInspectorTab('memory');
          store.setInspectorOpen(true);
        }}
        ollamaStatus={store.ollamaStatus}
        onRefreshOllama={store.refreshOllama}
        onUpdateSettings={store.handleUpdateSettings}
        onOpenLogin={onOpenLogin}
        onClearSession={onClearSession}
        onBillingUpdated={(st) => store.setBillingStatus(st)}
        onOpenOnboarding={() => store.setOnboardingOpen(true)}
      />

      <SaveToMemoryModal
        isOpen={store.saveMemoryModalOpen}
        initialDraft={store.saveMemoryDraft}
        activeProjectPath={store.projectSummary?.rootPath}
        activeProjectName={store.projectSummary?.name}
        onClose={() => store.setSaveMemoryModalOpen(false)}
        onSave={store.handleSaveMemoryItem}
      />

      <CouncilPaywallModal
        isOpen={store.paywallOpen}
        onClose={() => store.setPaywallOpen(false)}
        onUpgradeSuccess={(st) => {
          store.setBillingStatus(st);
          store.setSelectedEngine('council_pro');
        }}
        onSelectFreeModel={() => {
          store.setSelectedEngine('gpt-oss-120b');
          store.setPaywallOpen(false);
        }}
      />
    </div>
  );
};
