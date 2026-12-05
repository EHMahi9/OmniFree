import { contextBridge, ipcRenderer } from 'electron';
import type { IElectronAPI, OmniEngine, OrchestratorSessionState, ProviderId, ProviderState } from '../shared/types';

const api: IElectronAPI = {
  getAppMetadata: () => ipcRenderer.invoke('app:get-metadata'),
  getSessionState: () => ipcRenderer.invoke('session:get-state'),
  checkCliStatus: () => ipcRenderer.invoke('cli:check-status'),
  selectWorkspaceDirectory: () => ipcRenderer.invoke('dialog:select-workspace'),

  startPipeline: (params: {
    idea: string;
    workspace: string;
    providers: Record<ProviderId, boolean>;
    startingProvider?: ProviderId;
    maxRetries?: number;
    language?: 'en' | 'bn' | 'bilingual';
  }) => {
    // Basic argument validation before passing to IPC
    if (!params || typeof params.idea !== 'string') {
      return Promise.resolve({ ok: false, error: 'Invalid start arguments.' });
    }
    return ipcRenderer.invoke('pipeline:start', params);
  },

  stopPipeline: () => ipcRenderer.invoke('pipeline:stop'),
  pausePipeline: () => ipcRenderer.invoke('pipeline:pause'),
  resumePipeline: () => ipcRenderer.invoke('pipeline:resume'),

  approveDecisionPacket: () => ipcRenderer.invoke('pipeline:approve-packet'),
  rejectDecisionPacket: () => ipcRenderer.invoke('pipeline:reject-packet'),
  runApprovedExecution: () => ipcRenderer.invoke('execution:run-approved'),
  cancelExecution: () => ipcRenderer.invoke('execution:cancel'),

  startAutonomousLoop: (params?: { maxIterations?: number }) => ipcRenderer.invoke('execution:run-approved', params),
  approveCorrection: () => ipcRenderer.invoke('execution:approve-correction'),
  rejectCorrection: () => ipcRenderer.invoke('execution:reject-correction'),

  openProviderLogin: (providerId: ProviderId) => ipcRenderer.invoke('provider:open-login', providerId),
  checkProviderStatus: (providerId: ProviderId) => ipcRenderer.invoke('provider:check-status', providerId),
  clearProviderSession: (providerId: ProviderId) => ipcRenderer.invoke('provider:clear-session', providerId),
  sendProviderPrompt: (providerId: ProviderId, prompt: string) => {
    if (!providerId || typeof prompt !== 'string') {
      return Promise.resolve({ ok: false, error: 'Invalid prompt arguments.' });
    }
    return ipcRenderer.invoke('provider:send-prompt', { providerId, prompt });
  },

  toggleShowcaseMode: (enabled?: boolean) => ipcRenderer.invoke('showcase:toggle', enabled),
  isShowcaseMode: () => ipcRenderer.invoke('showcase:is-active'),
  getAntigravityBridgeStatus: () => ipcRenderer.invoke('antigravity:get-status'),
  sendAntigravityCommand: (command: string) => {
    if (!command || typeof command !== 'string') {
      return Promise.resolve({ ok: false, error: 'Command must be a non-empty string.' });
    }
    return ipcRenderer.invoke('antigravity:send-command', { command });
  },
  fastCastCouncil: (prompt: string, targets?: ProviderId[]) => {
    if (!prompt || typeof prompt !== 'string') {
      return Promise.resolve({ ok: false, error: 'Prompt must be a non-empty string.' });
    }
    return ipcRenderer.invoke('council:fast-cast', { prompt, targets });
  },
  councilRunQuery: (params) => ipcRenderer.invoke('council:query', params),
  omniRunQuery: (params) => ipcRenderer.invoke('omni:query', params),
  sessionList: () => ipcRenderer.invoke('session:list'),
  sessionGet: (id: string) => ipcRenderer.invoke('session:get', id),
  sessionCreate: (title?: string, projectPath?: string) => ipcRenderer.invoke('session:create', title, projectPath),
  sessionDelete: (id: string) => ipcRenderer.invoke('session:delete', id),
  sessionRename: (id: string, newTitle: string) => ipcRenderer.invoke('session:rename', { id, newTitle }),
  sessionLinkProject: (id: string, projectPath: string | null) =>
    ipcRenderer.invoke('session:link-project', { id, projectPath }),
  memoryList: () => ipcRenderer.invoke('memory:list'),
  memorySave: (input) => ipcRenderer.invoke('memory:save', input),
  memoryToggle: (params) => ipcRenderer.invoke('memory:toggle', params),
  memoryDelete: (id: string) => ipcRenderer.invoke('memory:delete', id),
  memorySaveInstructions: (instructions) => ipcRenderer.invoke('memory:save-instructions', instructions),
  memoryRelinkProject: (oldProjectPath: string, newProjectPath: string) =>
    ipcRenderer.invoke('memory:relink-project', { oldProjectPath, newProjectPath }),
  memoryExportPack: () => ipcRenderer.invoke('memory:export-pack'),
  memoryImportPack: (options) => ipcRenderer.invoke('memory:import-pack', options),
  settingsGet: () => ipcRenderer.invoke('settings:get'),
  settingsSet: (settings) => ipcRenderer.invoke('settings:set', settings),
  settingsTestProvider: (provider, apiKey?: string, baseUrl?: string, modelId?: string) =>
    ipcRenderer.invoke('settings:test-provider', { provider, apiKey, baseUrl, modelId }),
  modelsGetAvailability: (keys) =>
    ipcRenderer.invoke('models:get-availability', keys),
  ollamaCheckStatus: (baseUrl?: string) => ipcRenderer.invoke('ollama:check-status', baseUrl),
  ollamaPullModel: (modelName: string, baseUrl?: string) =>
    ipcRenderer.invoke('ollama:pull-model', { modelName, baseUrl }),
  workspaceGetProject: () => ipcRenderer.invoke('workspace:get-project'),
  workspaceOpenProject: () => ipcRenderer.invoke('workspace:open-project'),
  workspaceSetProject: (dirPath: string | null) => ipcRenderer.invoke('workspace:set-project', dirPath),
  workspaceListFiles: (filter?: string) => ipcRenderer.invoke('workspace:list-files', filter),
  workspaceSelectAttachments: () => ipcRenderer.invoke('workspace:select-attachments'),
  workspaceSearch: (query: string, limit?: number) => ipcRenderer.invoke('workspace:search', { query, limit }),
  workspacePreviewContext: (params) => ipcRenderer.invoke('workspace:preview-context', params),
  workspaceReadFileSnippet: (relativePath: string, startLine?: number, endLine?: number) =>
    ipcRenderer.invoke('workspace:read-snippet', { relativePath, startLine, endLine }),
  artifactList: (sessionId: string) => ipcRenderer.invoke('artifact:list', sessionId),
  artifactSave: (input) => ipcRenderer.invoke('artifact:save', input),
  artifactDelete: (sessionId: string, artifactId: string) =>
    ipcRenderer.invoke('artifact:delete', { sessionId, artifactId }),
  artifactExport: (sessionId: string, artifactId: string) =>
    ipcRenderer.invoke('artifact:export', { sessionId, artifactId }),
  councilReviewAnswer: (params) => ipcRenderer.invoke('council:review-answer', params),
  billingGetStatus: () => ipcRenderer.invoke('billing:get-status'),
  billingCreateCheckoutSession: (plan?: 'monthly' | 'credits') => ipcRenderer.invoke('billing:create-checkout', plan),
  billingOpenPortal: () => ipcRenderer.invoke('billing:open-portal'),
  billingVerifyLicense: (licenseKey: string) => ipcRenderer.invoke('billing:verify-license', licenseKey),
  abortQuery: (queryId: string) => ipcRenderer.invoke('query:abort', queryId),
  onQueryEvent: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: any) => {
      callback(payload);
    };
    ipcRenderer.on('query:event', handler);
    return () => {
      ipcRenderer.removeListener('query:event', handler);
    };
  },
  onCouncilTurnUpdate: (callback) => {
    const handler = (_event: Electron.IpcRendererEvent, turn: any) => {
      callback(turn);
    };
    ipcRenderer.on('council:turn-update', handler);
    return () => {
      ipcRenderer.removeListener('council:turn-update', handler);
    };
  },
  onProviderStatusChanged: (callback: (state: ProviderState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: ProviderState) => {
      callback(state);
    };
    ipcRenderer.on('provider:status-changed', handler);
    return () => {
      ipcRenderer.removeListener('provider:status-changed', handler);
    };
  },

  onStateChange: (callback: (state: OrchestratorSessionState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: OrchestratorSessionState) => {
      callback(state);
    };
    ipcRenderer.on('pipeline:state-changed', handler);
    return () => {
      ipcRenderer.removeListener('pipeline:state-changed', handler);
    };
  },

  onLogChunk: (callback: (chunk: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, chunk: string) => {
      callback(chunk);
    };
    ipcRenderer.on('pipeline:log-chunk', handler);
    return () => {
      ipcRenderer.removeListener('pipeline:log-chunk', handler);
    };
  }
};

contextBridge.exposeInMainWorld('electronAPI', api);
