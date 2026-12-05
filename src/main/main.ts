import { app, BrowserWindow, ipcMain, dialog, Menu } from 'electron';
import path from 'path';
import fs from 'fs';
import { pathToFileURL } from 'url';
import { exec } from 'child_process';
import { setupWindowSecurity, validateWorkspacePath } from './security';
import { ProviderSessionManager } from './providers/manager';
import { ConsensusOrchestrator } from './consensus/orchestrator';
import { ExecutionService } from './execution/engine';
import { LoopController } from './review/loop-controller';
import { AntigravityBridge } from './bridge/antigravity-bridge';
import { SessionManager } from './sessions/session-manager';
import { ArtifactStore } from './sessions/artifact-store';
import { StripeBillingService } from './billing/stripe-service';
import { CloudSpendGuard, currentUsageMonthKey } from './billing/cloud-spend-guard';
import { FastApiManager } from './providers/api-manager';
import { ProjectIndexService } from './workspace/project-index';
import { CouncilEngine, buildBoundedHistoryMessages } from './consensus/council-engine';
import { SecretStore, maskSecret, normalizeSecretInput } from './security/secret-store';
import { computeDecisionPacketHash } from '../shared/schema';
import { buildContinuationPrompt, normalizeFenceContinuation } from '../shared/markdown';
import {
  DEFAULT_COUNCIL_MEMBERS,
  getModel,
  isCustomEngine,
  isFree,
  isOllamaEngine,
  isPolicyAllowed,
  resolveModelKey,
  type ModelKey,
  type ModelProvider,
} from '../shared/models';
import type {
  AppMetadata,
  ArtifactKind,
  CompletionOutcome,
  ConsensusDepthMode,
  CouncilTurn,
  OmniEngine,
  OrchestratorSessionState,
  ProviderId,
  ProviderState,
  ResponseLengthMode,
  RoutingPolicy,
  RuntimeProvider,
  UniversalAppSettings
} from '../shared/types';

// Global error loggers to avoid silent failures in production builds
function logMain(msg: string): void {
  console.log(`[Main] ${msg}`);
  try {
    const logPath = path.join(app.getPath('userData'), 'app_debug.log');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${msg}\n`);
  } catch {}
}

process.on('uncaughtException', (error) => {
  console.error('[Main uncaughtException]:', error);
  try {
    const logPath = path.join(app.getPath('userData'), 'app_error.log');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] UncaughtException: ${error.stack || error}\n`);
  } catch {}
});

process.on('unhandledRejection', (reason) => {
  console.error('[Main unhandledRejection]:', reason);
  try {
    const logPath = path.join(app.getPath('userData'), 'app_error.log');
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] UnhandledRejection: ${reason}\n`);
  } catch {}
});

// Single-instance awareness
try {
  const gotTheLock = app.requestSingleInstanceLock();
  if (!gotTheLock) {
    logMain('Warning: Another instance or lock reported. Proceeding to launch window.');
  } else {
    app.on('second-instance', () => {
      logMain('Second instance launched. Focusing existing mainWindow.');
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  }
} catch (e: any) {
  logMain(`SingleInstanceLock check exception: ${e.message}`);
}

let mainWindow: BrowserWindow | null = null;
let trustedRendererUrl: string | undefined;
const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;
const providerManager = new ProviderSessionManager();
const executionService = new ExecutionService();
const loopController = new LoopController();

function resolveWorkspaceRoot(): string {
  if (process.env.ORCHESTRATOR_WORKSPACE) {
    return process.env.ORCHESTRATOR_WORKSPACE;
  }
  if (app.isPackaged) {
    const userDataWorkspace = path.join(app.getPath('userData'), 'workspace');
    if (!fs.existsSync(userDataWorkspace)) {
      try {
        fs.mkdirSync(userDataWorkspace, { recursive: true });
      } catch {}
    }
    return userDataWorkspace;
  }
  return path.resolve(__dirname, '../../');
}

const workspaceRoot = resolveWorkspaceRoot();
const userDataRoot = (() => {
  try {
    const dir = app?.getPath ? app.getPath('userData') : workspaceRoot;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    return workspaceRoot;
  }
})();

const legacyDomEnabled = process.env.OMNIFREE_ENABLE_LEGACY_DOM === '1';
const antigravityBridge = new AntigravityBridge(workspaceRoot, { enableLegacyDom: legacyDomEnabled });
const legacySessionsDir = path.join(workspaceRoot, '.orchestrator', 'sessions');
const sessionManager = new SessionManager(path.join(userDataRoot, 'sessions'), legacySessionsDir);
const artifactStore = new ArtifactStore(userDataRoot);
const projectIndex = new ProjectIndexService();
const stripeBilling = new StripeBillingService(userDataRoot);
const secretStore = new SecretStore({ storageDir: userDataRoot, deferInit: true });
const cloudSpendGuard = new CloudSpendGuard({
  onPersist: (snap) => {
    appSettings.monthlyCloudSpendUsd = snap.estimatedSpendUsd;
    appSettings.monthlyCloudUsageMonth = snap.usageMonth;
    persistNonSecretSettings();
  },
});
const fastApiManager = new FastApiManager(undefined, undefined, undefined, cloudSpendGuard);
const councilEngine = new CouncilEngine(fastApiManager);
const activeQueries = new Map<string, AbortController>();

function currentUsageMonth(): string {
  return currentUsageMonthKey();
}

let appSettings: UniversalAppSettings = {
  developerMode: false,
  theme: 'system',
  defaultDepthMode: 'fast',
  defaultLeadModel: 'chatgpt',
  language: 'bilingual',
  routingPolicy: 'free_cloud',
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  ollamaModel: '',
  customProviderPreset: 'nvidia_nim',
  customBaseUrl: 'https://integrate.api.nvidia.com/v1',
  customModelId: 'deepseek-ai/deepseek-r1',
  customIsPaid: false,
  monthlyCloudCapUsd: 5,
  monthlyCloudSpendUsd: 0,
  monthlyCloudUsageMonth: currentUsageMonth(),
  onboardingCompleted: false,
  projectWorkspace: '',
};

const settingsFile = path.join(userDataRoot, 'settings.json');
const legacySettingsFile = path.join(workspaceRoot, '.orchestrator', 'settings.json');

function persistNonSecretSettings(): void {
  try {
    const dir = path.dirname(settingsFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${settingsFile}.${process.pid}.tmp`;
    const pendingLegacyKeys: Pick<UniversalAppSettings, 'groqApiKey' | 'openrouterApiKey'> = {};
    if (fs.existsSync(settingsFile)) {
      const previous = JSON.parse(fs.readFileSync(settingsFile, 'utf-8'));
      for (const key of ['groqApiKey', 'openrouterApiKey'] as const) {
        if (normalizeSecretInput(previous?.[key])) pendingLegacyKeys[key] = previous[key];
      }
    }
    fs.writeFileSync(tmp, JSON.stringify({ ...appSettings, ...pendingLegacyKeys }, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    fs.renameSync(tmp, settingsFile);
  } catch {}
}

function loadNonSecretSettings(): void {
  for (const candidate of [legacySettingsFile, settingsFile]) {
    try {
      if (fs.existsSync(candidate)) {
        const stored = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
        if (stored && typeof stored === 'object') {
          const {
            groqApiKey: _g,
            openrouterApiKey: _o,
            customApiKey: _c,
            groqApiKeyMask: _gm,
            openrouterApiKeyMask: _om,
            customApiKeyMask: _cm,
            ...safe
          } = stored;
          appSettings = { ...appSettings, ...safe };
        }
      }
    } catch {}
  }
  const month = currentUsageMonth();
  if (appSettings.monthlyCloudUsageMonth !== month) {
    appSettings.monthlyCloudUsageMonth = month;
    appSettings.monthlyCloudSpendUsd = 0;
  }
  cloudSpendGuard.configure({
    monthlyCapUsd: appSettings.monthlyCloudCapUsd ?? 5,
    estimatedSpendUsd: appSettings.monthlyCloudSpendUsd ?? 0,
    usageMonth: appSettings.monthlyCloudUsageMonth,
  });
  if (appSettings.projectWorkspace && fs.existsSync(appSettings.projectWorkspace)) {
    try {
      projectIndex.openProject(appSettings.projectWorkspace);
    } catch {}
  }
}

loadNonSecretSettings();

function ensureSecretsInitialized(): void {
  if (secretStore.isInitialized()) return;
  secretStore.initialize();
  secretStore.migrateFromLegacySettings(legacySettingsFile);
  secretStore.migrateFromLegacySettings(settingsFile);
  if (secretStore.getStatus().warning) {
    logMain(`[Secrets] ${secretStore.getStatus().warning}`);
  }
  const readyKeys = getEffectiveKeys();
  fastApiManager.updateKeys(readyKeys.groqKey, readyKeys.openrouterKey, appSettings.ollamaBaseUrl);
  fastApiManager.updateCustomProvider({
    baseUrl: appSettings.customBaseUrl,
    apiKey: readyKeys.customKey,
    modelId: appSettings.customModelId,
  });
}

function getEffectiveKeys(): { groqKey: string; openrouterKey: string; customKey: string } {
  if (app?.isReady?.()) ensureSecretsInitialized();
  return {
    groqKey: secretStore.getSecret('groqApiKey') || normalizeSecretInput(process.env.GROQ_API_KEY),
    openrouterKey: secretStore.getSecret('openrouterApiKey') || normalizeSecretInput(process.env.OPENROUTER_API_KEY),
    customKey: secretStore.getSecret('customApiKey') || normalizeSecretInput(process.env.OMNIFREE_CUSTOM_API_KEY),
  };
}

function getSafeRendererSettings(): UniversalAppSettings {
  const keys = getEffectiveKeys();
  const groqMask = maskSecret(keys.groqKey);
  const openrouterMask = maskSecret(keys.openrouterKey);
  const customMask = maskSecret(keys.customKey);
  return {
    developerMode: appSettings.developerMode,
    theme: appSettings.theme,
    defaultDepthMode: appSettings.defaultDepthMode,
    defaultLeadModel: appSettings.defaultLeadModel,
    language: appSettings.language,
    routingPolicy: appSettings.routingPolicy || 'free_cloud',
    ollamaBaseUrl: appSettings.ollamaBaseUrl || 'http://127.0.0.1:11434',
    ollamaModel: appSettings.ollamaModel || '',
    customProviderPreset: appSettings.customProviderPreset || 'nvidia_nim',
    customBaseUrl: appSettings.customBaseUrl ?? 'https://integrate.api.nvidia.com/v1',
    customModelId: appSettings.customModelId ?? 'deepseek-ai/deepseek-r1',
    customIsPaid: Boolean(appSettings.customIsPaid),
    monthlyCloudCapUsd: appSettings.monthlyCloudCapUsd ?? 5,
    monthlyCloudSpendUsd: appSettings.monthlyCloudSpendUsd ?? 0,
    monthlyCloudUsageMonth: appSettings.monthlyCloudUsageMonth || currentUsageMonth(),
    onboardingCompleted: Boolean(appSettings.onboardingCompleted),
    projectWorkspace: appSettings.projectWorkspace || '',
    googleUser: appSettings.googleUser,
    billingStatus: stripeBilling.getStatus(),
    groqApiKeyConfigured: Boolean(keys.groqKey),
    openrouterApiKeyConfigured: Boolean(keys.openrouterKey),
    customApiKeyConfigured: Boolean(keys.customKey),
    groqApiKeyMask: groqMask,
    openrouterApiKeyMask: openrouterMask,
    customApiKeyMask: customMask,
    secretStorageStatus: secretStore.getStatus(),
  };
}

// Owner override for packaged builds. The renderer has no public toggle.
if (process.env.OMNIFREE_DEV_MODE === '1') appSettings.developerMode = true;
if (process.env.OMNIFREE_DEV_MODE === '0') appSettings.developerMode = false;

// Owner access is local-only: Developer Mode unlocks all catalog entries without creating a paid billing account.
function hasOwnerAccess(): boolean {
  return appSettings.developerMode === true;
}

function hasPaidModelAccess(): boolean {
  return hasOwnerAccess() || stripeBilling.hasCouncilAccess();
}

function isPaidEngine(engine: string): boolean {
  const key = resolveModelKey(engine);
  return key ? !isFree(key) : false;
}

function hasApiKeyForProvider(provider: ModelProvider): boolean {
  const keys = getEffectiveKeys();
  if (provider === 'groq') return Boolean(keys.groqKey);
  if (provider === 'openrouter') return Boolean(keys.openrouterKey);
  if (provider === 'custom') return Boolean(appSettings.customBaseUrl && (appSettings.customModelId || '').trim());
  return true;
}

function resolveCouncilModels(selectedModels?: Array<string | null | undefined>): ModelKey[] {
  const requested = (Array.isArray(selectedModels) ? selectedModels : [])
    .map((value) => resolveModelKey(value || undefined))
    .filter((value): value is ModelKey => Boolean(value));
  const visible = (hasPaidModelAccess()
    ? requested
    : requested.filter((key) => isFree(key)))
    // Only fan out to providers whose API key is actually configured.
    .filter((key) => hasApiKeyForProvider(getModel(key).provider));
  const source = visible.length > 0 ? visible : DEFAULT_COUNCIL_MEMBERS;
  const deduped: ModelKey[] = [];
  for (const key of source) {
    if (!deduped.includes(key)) deduped.push(key);
    if (deduped.length >= 4) break;
  }
  return deduped.length > 0 ? deduped : DEFAULT_COUNCIL_MEMBERS;
}

const initialKeys = getEffectiveKeys();
fastApiManager.updateKeys(initialKeys.groqKey, initialKeys.openrouterKey, appSettings.ollamaBaseUrl);
fastApiManager.updateCustomProvider({
  baseUrl: appSettings.customBaseUrl,
  apiKey: initialKeys.customKey,
  modelId: appSettings.customModelId,
});

let currentOrchestrator: ConsensusOrchestrator | null = null;

// Initial session state
let sessionState: OrchestratorSessionState = {
  stage: 'idle',
  running: false,
  paused: false,
  idea: 'OmniFree Autonomous Multi-AI Engineering Session',
  workspace: workspaceRoot,
  startingProvider: 'gemini',
  selectedProviders: {
    chatgpt: true,
    gemini: true,
    deepseek: true,
    claude: false,
  },
  providerStates: {
    chatgpt: { id: 'chatgpt', name: 'ChatGPT (Architect)', enabled: true, status: 'not_configured', quotaProtected: false },
    gemini: { id: 'gemini', name: 'Gemini (Feasibility)', enabled: true, status: 'not_configured', quotaProtected: false },
    deepseek: { id: 'deepseek', name: 'DeepSeek (Code Spec)', enabled: true, status: 'not_configured', quotaProtected: false },
    claude: { id: 'claude', name: 'Claude (Auditor)', enabled: false, status: 'disabled', quotaProtected: true },
  },
  decisionPacket: null,
  consensusTurns: [],
  evidence: null,
  reviewVerdict: null,
  reviewIteration: 0,
  maxRetries: 3,
  cliTool: {
    name: 'gemini',
    version: 'detecting...',
    available: false,
  },
  runId: null,
  collectedEvidence: null,
  reviewConsensus: null,
  correctionProposal: null,
  iterationHistory: [],
  finalReportPath: null,
  showcaseMode: providerManager.isShowcaseMode(),
};

function broadcastState(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pipeline:state-changed', sessionState);
  }
  try {
    const bridgeDir = path.join(workspaceRoot, '.orchestrator', 'bridge');
    if (!fs.existsSync(bridgeDir)) fs.mkdirSync(bridgeDir, { recursive: true });
    fs.writeFileSync(path.join(bridgeDir, 'providers.json'), JSON.stringify(sessionState.providerStates, null, 2), 'utf-8');
  } catch {}
}

function broadcastLog(chunk: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pipeline:log-chunk', chunk);
  }
  try {
    const bridgeDir = path.join(workspaceRoot, '.orchestrator', 'bridge');
    if (!fs.existsSync(bridgeDir)) fs.mkdirSync(bridgeDir, { recursive: true });
    fs.appendFileSync(path.join(bridgeDir, 'live.log'), chunk, 'utf-8');
  } catch {}
}

// Subscribe to provider status changes and forward to bridge
for (const p of ['chatgpt', 'gemini', 'deepseek', 'claude'] as ProviderId[]) {
  const adapter = providerManager.getProvider(p);
  adapter?.onStatusChanged((state) => {
    sessionState.providerStates[p] = state;
    broadcastState();
  });
}

// Auto-route evidence submitted by Antigravity directly to multi-AI review loop
antigravityBridge.on('evidence:submitted', async (evidenceData) => {
  broadcastLog(`\n[Antigravity Bridge] New execution evidence received from Antigravity agent!\n`);
  broadcastLog(`[Evidence Summary] Exit Code: ${evidenceData.exitCode}, Success: ${evidenceData.success}, Changed Files: ${(evidenceData.changedFiles || []).join(', ')}\n`);

  sessionState.stage = 'reviewing';
  sessionState.running = true;
  broadcastState();

  try {
    const defaultWorkspace = sessionState.workspace || workspaceRoot;
    if (!sessionState.decisionPacket) {
      sessionState.decisionPacket = antigravityBridge.getPendingTask() || {
        version: '1.0',
        title: 'Dr. Md. Momenul Islam Health Assistant — Phase 2 Evidence Reconciliation & Release Gate Closure',
        summary: 'Rigorous reconciliation of surgical embedding SHA-256 (BAB77026...), Docker 512 MB memory peak, and dual-corpus regression.',
        decisions: [
          'Maintain $0 Render 512 MB free tier constraint without upgrading to 1 GB RAM',
          'Verify canonical surgical embedding SHA-256 BAB7702658BB5C87248B991659D987150A280BC944C2E50863786E0098A01BD1',
          'Enforce zero-swap memory.swap.max = 0 under Linux cgroup v2',
          'Preserve Candidate B (92224DC6...) and Candidate C Lite (9A8B7A1D...) in hybrid dual-corpus ensemble'
        ],
        tasks: [
          { id: 'TASK-1', title: 'Verify embedding and manifest lineage', files: ['backend/app/data/dr_momenul_surgical_embeddings.npy'], description: 'Verify canonical hash BAB77026...' },
          { id: 'TASK-2', title: 'Verify Docker 512 MB cgroup benchmark', files: ['scripts/benchmark_docker_container_512m.py'], description: 'Check cgroup v2 memory.peak and zero-swap' },
          { id: 'TASK-3', title: 'Verify dual-runtime regression suites', files: ['backend/tests/test_pure_onnx_runtime.py', 'backend/tests/test_query_understanding.py', 'backend/tests/test_candidate_b_production_regression.py'], description: 'Run 41 unique tests / 47 executions' }
        ],
        criteria: [
          'Canonical embedding BAB77026... byte-identical',
          'Zero swap confirmed',
          'All regression tests passing'
        ],
        unresolvedRisks: [],
        approvedByUser: true,
        approvalSignature: 'SIG-DR-MOMENUL-PHASE-2-RECONCILIATION'
      };
    }

    const fallbackOptions = {
      workspace: defaultWorkspace,
      selectedProviders: sessionState.selectedProviders || { chatgpt: true, gemini: true, deepseek: true, claude: false },
      providerManager,
      maxCorrectionIterations: sessionState.maxRetries || 3,
      onLog: (chunk: string) => broadcastLog(chunk),
      onStageChange: (stage: any) => {
        sessionState.stage = stage;
        broadcastState();
      },
      onStateUpdate: (data: any) => {
        sessionState.reviewIteration = data.iteration;
        sessionState.collectedEvidence = data.evidence;
        sessionState.reviewConsensus = data.consensus;
        sessionState.correctionProposal = data.proposal;
        sessionState.iterationHistory = loopController.getHistory();
        broadcastState();
      }
    };

    const result = await loopController.processExternalEvidence(evidenceData, undefined, fallbackOptions, sessionState.decisionPacket || undefined);
    if (result.consensus) {
      antigravityBridge.publishReviewVerdict(result.consensus, sessionState.reviewIteration);
      if (result.consensus.verdict === 'REVISION_REQUIRED' && loopController.getActiveProposal()) {
        antigravityBridge.publishCorrection(loopController.getActiveProposal()!);
        broadcastLog(`[Antigravity Bridge] Revision required by ChatGPT/reviewers. Published correction proposal for Antigravity.\n`);
      } else if (result.consensus.verdict === 'PASS') {
        broadcastLog(`[Antigravity Bridge] All criteria verified and passed! Task marked complete.\n`);
      }
    }
    sessionState.stage = result.stage;
    sessionState.running = false;
    broadcastState();
  } catch (err: any) {
    broadcastLog(`[Bridge Review Error] ${err.message}\n`);
    sessionState.running = false;
    broadcastState();
  }
});

// Handle direct DOM requests from Antigravity IDE agent only when explicitly opted in.
if (legacyDomEnabled) {
  antigravityBridge.on('prompt:requested', async (req) => {
    if (!legacyDomEnabled) return;
    broadcastLog(`\n[Antigravity Bridge] Direct request for ${req.providerId} (ID: ${req.id})...\n`);
  try {
    const provider = providerManager.getProvider(req.providerId as ProviderId);
    if (!provider) {
      antigravityBridge.publishPromptResponse({
        id: req.id,
        providerId: req.providerId,
        ok: false,
        error: `Provider ${req.providerId} not found.`,
        timestamp: new Date().toISOString()
      });
      return;
    }

    if (req.url) {
      broadcastLog(`[Antigravity Bridge] Navigating ${req.providerId} to ${req.url}...\n`);
      await provider.navigateTo(req.url);
      await new Promise((r) => setTimeout(r, 3000));
    }

        const stageAttachment = async (win: any, filePath: string) => {
      try {
        broadcastLog(`[Antigravity Bridge] Staging file attachment: ${filePath}...\n`);
        // Step 1: Enable all file inputs in the DOM
        await provider.evaluate(`(() => {
          const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
          for (const inp of inputs) {
            inp.disabled = false;
          }
        })()`);

        const dbg = win.webContents.debugger;
        if (!dbg.isAttached()) dbg.attach('1.3');

        // Step 2: Use Runtime.evaluate to get objectId of file input (Playwright/Puppeteer method)
        const evalObj = await dbg.sendCommand('Runtime.evaluate', {
          expression: "document.querySelector('input[aria-label=\"Attach files\"]') || document.querySelector('form input[type=\"file\"]') || document.querySelector('input[type=\"file\"]')",
          returnByValue: false
        });

        broadcastLog(`[Antigravity Bridge] Runtime.evaluate objectId: ${evalObj && evalObj.result ? evalObj.result.objectId : 'none'}\n`);
        if (evalObj && evalObj.result && evalObj.result.objectId) {
          try {
            await dbg.sendCommand('DOM.setFileInputFiles', {
              files: [filePath],
              objectId: evalObj.result.objectId
            });
            broadcastLog(`[Antigravity Bridge] DOM.setFileInputFiles with objectId succeeded!\n`);
          } catch (e: any) {
            broadcastLog(`[Antigravity Bridge] DOM.setFileInputFiles error: ${e.message}\n`);
          }
        }

        // Also fallback to all file input elements by finding them via JS array
        const allInputsObj = await dbg.sendCommand('Runtime.evaluate', {
          expression: "Array.from(document.querySelectorAll('input[type=\"file\"]'))",
          returnByValue: false
        });
        if (allInputsObj && allInputsObj.result && allInputsObj.result.objectId) {
          const props = await dbg.sendCommand('Runtime.getProperties', {
            objectId: allInputsObj.result.objectId,
            ownProperties: true
          });
          if (props && props.result) {
            for (const prop of props.result) {
              if (prop.value && prop.value.objectId && !isNaN(Number(prop.name))) {
                try {
                  await dbg.sendCommand('DOM.setFileInputFiles', {
                    files: [filePath],
                    objectId: prop.value.objectId
                  });
                  broadcastLog(`[Antigravity Bridge] Set files on input index ${prop.name}\n`);
                } catch (e: any) {}
              }
            }
          }
        }

        // Step 3: Dispatch input and change events so React triggers upload
        const filesStatus = await provider.evaluate<any>(`(() => {
          const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
          const staged = [];
          for (const inp of inputs) {
            const count = inp.files ? inp.files.length : 0;
            if (count > 0) {
              inp.dispatchEvent(new Event('input', { bubbles: true }));
              inp.dispatchEvent(new Event('change', { bubbles: true }));
              staged.push({ id: inp.id, aria: inp.getAttribute('aria-label'), filesCount: count, name: inp.files[0].name });
            }
          }
          return staged;
        })()`);
        broadcastLog(`[Antigravity Bridge] Files staged count: ${JSON.stringify(filesStatus)}\n`);

        // Step 4: Dispatch Drag & Drop event over composer using exact CDP DragData schema
        try {
          const dropX = 515;
          const dropY = 650;
          const dragData = {
            dragOperationsMask: 1,
            files: [path.resolve(filePath)],
            items: []
          };
          await dbg.sendCommand('Input.dispatchDragEvent', {
            type: 'dragEnter',
            x: dropX,
            y: dropY,
            modifiers: 0,
            data: dragData
          });
          await new Promise((r) => setTimeout(r, 150));
          await dbg.sendCommand('Input.dispatchDragEvent', {
            type: 'dragOver',
            x: dropX,
            y: dropY,
            modifiers: 0,
            data: dragData
          });
          await new Promise((r) => setTimeout(r, 150));
          await dbg.sendCommand('Input.dispatchDragEvent', {
            type: 'drop',
            x: dropX,
            y: dropY,
            modifiers: 0,
            data: dragData
          });
          broadcastLog(`[Antigravity Bridge] Drag-and-drop dispatched via CDP successfully!\n`);
        } catch (dragErr: any) {
          broadcastLog(`[Antigravity Bridge] Drag event notice: ${dragErr.message}\n`);
        }

        if (dbg.isAttached()) dbg.detach();

        // Step 5: Wait up to 10 seconds for file attachment pill to appear inside the form
        let pillFound = false;
        let pillInfo = null;
        for (let attempt = 0; attempt < 10; attempt++) {
          await new Promise((r) => setTimeout(r, 1000));
          const checkPill = await provider.evaluate<any>(`(() => {
            const form = document.querySelector('form');
            if (!form) return { found: false };
            const formElements = Array.from(form.querySelectorAll('*'));
            const formZipMatches = formElements.filter(el => (el.innerText || '').includes('.zip'));
            if (formZipMatches.length > 0) {
              return { found: true, matches: formZipMatches.map(m => m.innerText) };
            }
            const formPills = Array.from(form.querySelectorAll('[data-testid*="attachment"], [data-testid*="file"], div[class*="attachment"], div[class*="pill"], [aria-label*="Remove file"]'));
            if (formPills.length > 0) {
              return { found: true, pills: formPills.map(p => ({ tag: p.tagName, text: p.innerText, label: p.getAttribute('aria-label') })) };
            }
            return { found: false };
          })()`);
          if (checkPill && checkPill.found) {
            pillFound = true;
            pillInfo = checkPill;
            broadcastLog(`[Antigravity Bridge] Attachment pill detected inside form!\n`);
            break;
          }
        }
        return { ok: true, pillFound, pillInfo };
      } catch (err: any) {
        broadcastLog(`[Antigravity Bridge] File staging error: ${err.message}\n`);
        return { ok: false, pillFound: false, error: err.message };
      }
    };

    if (req.action === 'attach_file') {
      const win = (provider as any).window;
      if (win && !win.isDestroyed()) {
        win.focus();
        win.webContents.focus();
        const stageRes = await stageAttachment(win, req.filePath);
        antigravityBridge.publishPromptResponse({
          id: req.id,
          providerId: req.providerId,
          ok: stageRes.ok,
          response: JSON.stringify(stageRes),
          timestamp: new Date().toISOString()
        });
        return;
      }
    }

    if (req.action === 'native_paste_send') {
      broadcastLog(`[Antigravity Bridge] Executing native OS paste & send on ${req.providerId}...\n`);
      const { clipboard } = require('electron');
      clipboard.writeText(req.prompt || '');
      const win = (provider as any).window;
      if (win && !win.isDestroyed()) {
        win.focus();
        win.webContents.focus();

        if (req.filePath) {
          await stageAttachment(win, req.filePath);
        }

        await provider.evaluate(`(() => {
          const composer = document.querySelector('div.ProseMirror[role="textbox"], [aria-label="Ask ChatGPT"]');
          if (composer) {
            composer.focus();
            const range = document.createRange();
            range.selectNodeContents(composer);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          }
        })()`);
        await new Promise((r) => setTimeout(r, 200));

        win.webContents.paste();
        await new Promise((r) => setTimeout(r, 600));

        // Click Send button or native Return
        const clickRes = await provider.evaluate<any>(`(() => {
          const sendBtn = document.querySelector('button[aria-label="Send"], button[data-testid="send-button"]');
          if (sendBtn) {
            sendBtn.click();
            return { ok: true, action: 'clicked_send', aria: sendBtn.getAttribute('aria-label') };
          }
          return { ok: false, sendBtnFound: false };
        })()`);

        let finalAction = clickRes;
        if (!clickRes.ok) {
          // Native Return key
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
          finalAction = { ok: true, action: 'native_return_dispatched', prev: clickRes };
        }

        antigravityBridge.publishPromptResponse({
          id: req.id,
          providerId: req.providerId,
          ok: true,
          response: typeof finalAction === 'string' ? finalAction : JSON.stringify(finalAction),
          timestamp: new Date().toISOString()
        });
        broadcastLog(`[Antigravity Bridge] Native paste & send response published to bridge!\n`);
        return;
      }
    }

    if (req.action === 'evaluate' || req.script) {
      broadcastLog(`[Antigravity Bridge] Executing script on ${req.providerId}...\n`);
      const scriptRes = await provider.evaluate<any>(req.script || '');
      antigravityBridge.publishPromptResponse({
        id: req.id,
        providerId: req.providerId,
        ok: true,
        response: typeof scriptRes === 'string' ? scriptRes : JSON.stringify(scriptRes),
        timestamp: new Date().toISOString()
      });
      broadcastLog(`[Antigravity Bridge] Script execution response published to bridge!\n`);
      return;
    }

    const state = await providerManager.checkStatus(req.providerId as ProviderId);
    if (state.status !== 'ready') {
      broadcastLog(`[Antigravity Bridge] Provider ${req.providerId} status: ${state.status}. Ensuring window is active...\n`);
      await providerManager.openLogin(req.providerId as ProviderId);
      await new Promise((r) => setTimeout(r, 2000));
      await providerManager.checkStatus(req.providerId as ProviderId);
    }

    broadcastLog(`[Antigravity Bridge] Submitting prompt to ${req.providerId} and awaiting response...\n`);
    const res = await providerManager.sendPrompt(req.providerId as ProviderId, req.prompt || '');
    antigravityBridge.publishPromptResponse({
      id: req.id,
      providerId: req.providerId,
      ok: res.ok,
      response: res.response,
      error: res.error,
      timestamp: new Date().toISOString()
    });
    broadcastLog(`[Antigravity Bridge] Response from ${req.providerId} successfully published to bridge!\n`);
  } catch (err: any) {
    broadcastLog(`[Antigravity Bridge] Error processing prompt for ${req.providerId}: ${err.message}\n`);
    antigravityBridge.publishPromptResponse({
      id: req.id,
      providerId: req.providerId,
      ok: false,
      error: err.message,
      timestamp: new Date().toISOString()
    });
  }
  });
}

// Preflight check for local agent CLI (detects gemini or agy)
function detectAgentCli(): Promise<{ name: string; version: string; available: boolean }> {
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (result: { name: string; version: string; available: boolean }) => {
      if (!resolved) {
        resolved = true;
        sessionState.cliTool = result;
        logMain(`CLI detected: ${result.name} (${result.version})`);
        resolve(result);
      }
    };

    const timer = setTimeout(() => {
      finish({ name: 'none', version: 'Detection timed out', available: false });
    }, 2500);

    exec('gemini --version', { timeout: 2000 }, (err, stdout) => {
      if (!err && stdout.trim()) {
        clearTimeout(timer);
        return finish({ name: 'gemini', version: stdout.trim(), available: true });
      }

      exec('agy --version', { timeout: 2000 }, (errAgy, stdoutAgy) => {
        clearTimeout(timer);
        if (!errAgy && stdoutAgy.trim()) {
          finish({ name: 'agy', version: stdoutAgy.trim(), available: true });
        } else {
          finish({ name: 'none', version: 'Not found on PATH', available: false });
        }
      });
    });
  });
}

function createWindow(): void {
  logMain('createWindow() called');
  const appPath = app.getAppPath();
  const iconPath = app.isPackaged
    ? (fs.existsSync(path.join(appPath, 'resources/icon.png'))
        ? path.join(appPath, 'resources/icon.png')
        : path.join(process.resourcesPath, 'icon.png'))
    : path.join(__dirname, '../../resources/icon.png');

  const preloadPath = app.isPackaged
    ? path.join(appPath, 'dist-electron/preload/index.js')
    : path.join(__dirname, '../preload/index.js');

  const htmlPath = app.isPackaged
    ? path.join(appPath, 'dist/index.html')
    : path.join(__dirname, '../../dist/index.html');

  logMain(`Icon path: ${iconPath} (exists: ${fs.existsSync(iconPath)})`);
  logMain(`Preload path: ${preloadPath} (exists: ${fs.existsSync(preloadPath)})`);
  logMain(`HTML path: ${htmlPath} (exists: ${fs.existsSync(htmlPath)})`);

  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
  }

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    autoHideMenuBar: true,
    backgroundColor: '#0E131B',
    title: 'OmniFree · Autonomous Multi-AI Council (by Mahi)',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    show: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);

  const devUrl = isDev ? process.env.VITE_DEV_SERVER_URL : undefined;
  const rendererUrl = devUrl ? new URL(devUrl).href : pathToFileURL(htmlPath).href;
  trustedRendererUrl = rendererUrl;
  setupWindowSecurity(mainWindow, rendererUrl);

  if (devUrl) {
    logMain(`Loading dev server URL: ${rendererUrl}`);
    mainWindow.loadURL(rendererUrl);
  } else {
    logMain(`Loading local file: ${htmlPath}`);
    mainWindow.loadFile(htmlPath);
  }

  mainWindow.once('ready-to-show', () => {
    logMain('MainWindow ready-to-show event fired');
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    logMain('MainWindow webContents did-finish-load');
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    logMain(`[MainWindow] Failed to load: ${errorCode} ${errorDescription} ${validatedURL}`);
  });

  providerManager.setMainWindow(mainWindow);

  mainWindow.on('closed', () => {
    logMain('MainWindow closed');
    providerManager.setMainWindow(null);
    mainWindow = null;
  });
}

// --------------------------------------------------------------------------
// IPC Handlers
// --------------------------------------------------------------------------

function handleRendererRequest(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.handle(channel, (event, ...args) => {
    const contents = mainWindow?.webContents;
    const frame = event.senderFrame;
    if (!contents || event.sender !== contents || !frame || frame !== contents.mainFrame || frame.url !== trustedRendererUrl) {
      throw new Error('Untrusted IPC sender.');
    }
    return listener(event, ...args);
  });
}

handleRendererRequest('app:get-metadata', (): AppMetadata => {
  return {
    name: app.getName(),
    version: app.getVersion(),
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    platform: process.platform,
    arch: process.arch,
  };
});

handleRendererRequest('session:get-state', (): OrchestratorSessionState => {
  sessionState.providerStates = providerManager.getAllStates();
  return sessionState;
});

handleRendererRequest('provider:open-login', async (_event, providerId: ProviderId): Promise<boolean> => {
  const result = await providerManager.openLogin(providerId);
  const state = await providerManager.checkStatus(providerId);
  sessionState.providerStates[providerId] = state;
  broadcastState();
  return result;
});

handleRendererRequest('provider:clear-session', async (_event, providerId: ProviderId): Promise<boolean> => {
  const result = await providerManager.clearSession(providerId);
  const state = await providerManager.checkStatus(providerId);
  sessionState.providerStates[providerId] = state;
  broadcastState();
  return result;
});

handleRendererRequest('provider:check-status', async (_event, providerId: ProviderId): Promise<ProviderState> => {
  const state = await providerManager.checkStatus(providerId);
  sessionState.providerStates[providerId] = state;
  broadcastState();
  return state;
});

handleRendererRequest('provider:send-prompt', async (_event, params: { providerId: ProviderId; prompt: string }) => {
  if (!params || !params.providerId || typeof params.prompt !== 'string') {
    return { ok: false, error: 'Invalid prompt arguments.' };
  }
  return await providerManager.sendPrompt(params.providerId, params.prompt);
});

handleRendererRequest('cli:check-status', async () => {
  const result = await detectAgentCli();
  broadcastState();
  return result;
});

handleRendererRequest('showcase:toggle', async (_event, enabled?: boolean): Promise<boolean> => {
  const next = typeof enabled === 'boolean' ? enabled : !providerManager.isShowcaseMode();
  providerManager.setShowcaseMode(next);
  sessionState.showcaseMode = next;
  sessionState.providerStates = providerManager.getAllStates();
  broadcastState();
  broadcastLog(`\n[SQAT Showcase Mode] ${next ? 'ACTIVATED (High-speed presentation mode)' : 'DEACTIVATED (Live web session mode)'}\n`);
  return next;
});

handleRendererRequest('showcase:is-active', (): boolean => {
  return providerManager.isShowcaseMode();
});

handleRendererRequest('antigravity:get-status', async () => {
  return {
    status: antigravityBridge.getStatus(),
    pendingTask: antigravityBridge.getPendingTask(),
    correctionProposal: antigravityBridge.getCorrectionProposal(),
    reviewVerdict: antigravityBridge.getReviewVerdict(),
    latestCommand: antigravityBridge.getLatestAntigravityCommand(),
  };
});

handleRendererRequest('antigravity:send-command', async (_event, params: { command: string }) => {
  if (!params || !params.command) {
    return { ok: false, error: 'Empty command.' };
  }
  antigravityBridge.sendAntigravityCommand(params.command);
  broadcastLog(`\n[Antigravity Cockpit] Dispatched command to Antigravity: "${params.command}"\n`);
  return { ok: true };
});

handleRendererRequest('council:fast-cast', async (_event, params: { prompt: string; targets?: ProviderId[] }) => {
  if (!params || !params.prompt) {
    return { ok: false, error: 'Empty prompt.' };
  }
  broadcastLog(`\n[Council Fast-Cast] Broadcasting prompt to all active providers in parallel...\n`);
  const results = await providerManager.broadcastPrompt(params.prompt, params.targets);
  broadcastLog(`[Council Fast-Cast] Broadcast completed across ${Object.keys(results).length} providers.\n`);
  return { ok: true, results };
});

function tryReserveProCredit(requestId: string, requiresPro: boolean): { allowed: boolean; reserved: boolean } {
  if (!requiresPro || hasOwnerAccess()) {
    return { allowed: true, reserved: false };
  }
  const reservation = stripeBilling.reserveCredit(requestId);
  return { allowed: reservation.ok, reserved: reservation.reserved };
}

handleRendererRequest('council:query', async (_event, params: {
  sessionId: string;
  prompt: string;
  routingPolicy?: RoutingPolicy;
  attachments?: string[];
  includeProjectSearch?: boolean;
  depthMode?: ConsensusDepthMode;
  leadModel?: ProviderId | string;
  selectedModels?: Array<ProviderId | string>;
}) => {
  const requestId = `council-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (typeof params?.prompt !== 'string' || !params.prompt.trim()) {
    return { ok: false, error: 'Empty prompt.' };
  }
  const routingPolicy: RoutingPolicy = params.routingPolicy || appSettings.routingPolicy || 'free_cloud';
  const memberKeys = resolveCouncilModels(params.selectedModels);
  const keys = getEffectiveKeys();
  const history = params.sessionId ? buildBoundedHistoryMessages(sessionManager.getSession(params.sessionId)) : [];
  const creditReservation = tryReserveProCredit(requestId, routingPolicy !== 'local_only');

  if (!creditReservation.allowed) {
    broadcastLog(`\n[OmniFree Gate] Council Pro required: subscription, available credits, or owner access missing.\n`);
    return {
      ok: false,
      error: 'COUNCIL_PRO_REQUIRED',
      message: 'OmniFree Council requires Council Pro (Demo Billing subscription, credits, or demo license key). Local only mode runs offline.',
    };
  }

  const contextBundle = projectIndex.buildContextBundle({
    query: params.prompt.trim(),
    attachments: params.attachments,
    includeProjectSearch: params.includeProjectSearch,
  });
  const effectivePrompt = contextBundle.promptPrefix
    ? `${contextBundle.promptPrefix}\n\nUser request:\n${params.prompt.trim()}`
    : params.prompt.trim();

  const legacyRequestedLead = resolveModelKey(params.leadModel || appSettings.defaultLeadModel);
  const legacyLeadForCouncil = legacyRequestedLead && !hasApiKeyForProvider(getModel(legacyRequestedLead).provider)
    ? memberKeys[0]
    : (params.leadModel || appSettings.defaultLeadModel);

  broadcastLog(`\n[Council-MoA] Policy: ${routingPolicy} | Query: "${params.prompt.slice(0, 40)}..." (Depth: ${params.depthMode || 'fast'})\n`);
  try {
    const turn = await councilEngine.run({
      prompt: effectivePrompt,
      history,
      depthMode: params.depthMode || appSettings.defaultDepthMode,
      leadModelKey: legacyLeadForCouncil,
      memberKeys,
      sessionId: params.sessionId,
      routingPolicy,
      ollamaBaseUrl: appSettings.ollamaBaseUrl,
      ollamaModel: appSettings.ollamaModel,
      keys,
    });

    if (turn.status === 'cancelled') {
      return { ok: false, cancelled: true, error: turn.error || 'Stopped by user.' };
    }

    if (turn.status === 'error') {
      return { ok: false, error: turn.error || 'All council members failed.' };
    }

    if (creditReservation.reserved) {
      stripeBilling.settleCredit(requestId);
    }

    if (params.sessionId) {
      sessionManager.appendTurn(params.sessionId, {
        ...turn,
        userPrompt: params.prompt.trim(),
        engine: 'council_pro',
        routingPolicy,
        citations: contextBundle.citations,
        attachments: params.attachments,
        contextPreview: contextBundle.contextPreview || undefined,
      });
    }

    return { ok: true, turn };
  } finally {
    if (creditReservation.reserved) {
      stripeBilling.releaseCredit(requestId);
    }
  }
});

handleRendererRequest('omni:query', async (_event, params: {
  queryId?: string;
  sessionId?: string;
  engine: OmniEngine;
  prompt: string;
  routingPolicy?: RoutingPolicy;
  responseLength?: ResponseLengthMode;
  continueFromTurnId?: string;
  attachments?: string[];
  includeProjectSearch?: boolean;
  temperature?: number;
  maxTokens?: number;
  depthMode?: ConsensusDepthMode;
  leadModel?: ProviderId | string;
  selectedModels?: Array<ProviderId | string>;
}) => {
  if (!params?.continueFromTurnId && (typeof params?.prompt !== 'string' || !params.prompt.trim())) {
    return { ok: false, error: 'Empty prompt.' };
  }

  const queryId = params.queryId || `query-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (typeof queryId !== 'string' || activeQueries.has(queryId)) {
    return { ok: false, error: 'Invalid or already active query ID.' };
  }
  const existingSession = params.sessionId ? sessionManager.getSession(params.sessionId) : null;
  let continuationOfTurnId: string | undefined;
  let continuationPromptOverride: string | undefined;
  let continuationOpenFenceLang: string | null = null;
  let historySession = existingSession;
  if (params.continueFromTurnId) {
    const targetIdx = existingSession?.turns.findIndex((t) => t.id === params.continueFromTurnId) ?? -1;
    if (!existingSession || targetIdx === -1) {
      return {
        ok: false,
        queryId,
        sessionId: params.sessionId,
        error: 'Target truncated response could not be found in this session.',
      };
    }
    const targetTurn = existingSession.turns[targetIdx];
    continuationOfTurnId = targetTurn.id;
    const builtContinuation = buildContinuationPrompt(targetTurn.userPrompt, targetTurn.masterAnswer);
    continuationPromptOverride = builtContinuation.prompt;
    continuationOpenFenceLang = builtContinuation.openFenceLang;
    historySession = {
      ...existingSession,
      turns: existingSession.turns.slice(0, targetIdx),
    };
  }

  const prompt = (typeof params.prompt === 'string' && params.prompt.trim())
    ? params.prompt.trim()
    : 'Continue generating from previous cutoff';
  const routingPolicy: RoutingPolicy = params.routingPolicy || appSettings.routingPolicy || 'free_cloud';
  const isCouncil = params.engine === 'council_pro';
  const requiresPro = (isCouncil && routingPolicy !== 'local_only') || isPaidEngine(params.engine);
  const depthMode = params.depthMode || appSettings.defaultDepthMode;
  const leadModel = params.leadModel || appSettings.defaultLeadModel;

  if (isCustomEngine(params.engine)) {
    if (routingPolicy === 'free_cloud' && appSettings.customIsPaid) {
      return {
        ok: false,
        queryId,
        sessionId: params.sessionId,
        error: 'Custom endpoint is marked paid and blocked by the "Free cloud allowed" routing policy.',
      };
    }
  } else if (!isCouncil && !isOllamaEngine(params.engine)) {
    const resolvedModel = resolveModelKey(params.engine);
    if (resolvedModel && !isPolicyAllowed(routingPolicy, getModel(resolvedModel).provider, getModel(resolvedModel).tier)) {
      const label = routingPolicy === 'local_only' ? 'Local only' : 'Free cloud allowed';
      return {
        ok: false,
        queryId,
        sessionId: params.sessionId,
        error: `${getModel(resolvedModel).name} is blocked by the "${label}" routing policy.`,
      };
    }
  }

  const councilMembers = isCouncil ? resolveCouncilModels(params.selectedModels) : [];
  const keys = getEffectiveKeys();
  const history = params.sessionId ? buildBoundedHistoryMessages(historySession) : [];
  const creditReservation = tryReserveProCredit(queryId, requiresPro);
  if (!creditReservation.allowed) {
    broadcastLog(`\n[OmniFree Gate] ${isCouncil ? 'Council' : 'Paid model'} blocked: Council Pro required.\n`);
    return {
      ok: false,
      error: 'COUNCIL_PRO_REQUIRED',
      queryId,
      sessionId: params.sessionId,
      message: 'OmniFree Council and paid catalog models require Council Pro (Demo Billing). Local Ollama and free single models remain unlocked.',
    };
  }

  const controller = new AbortController();
  activeQueries.set(queryId, controller);

  const emit = (event: {
    phase: 'fanout' | 'critique' | 'synthesis' | 'done' | 'error' | 'delta' | 'citations';
    memberKey?: string;
    memberName?: string;
    text?: string;
    citations?: ReturnType<typeof projectIndex.search>['citations'];
    finishReason?: string;
    completionOutcome?: CompletionOutcome;
    ok?: boolean;
  }): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('query:event', { queryId, runId: queryId, sessionId: params.sessionId, ...event });
    }
  };

  const contextBundle = projectIndex.buildContextBundle({
    query: continuationPromptOverride || prompt,
    attachments: params.attachments,
    includeProjectSearch: params.includeProjectSearch,
  });
  if (contextBundle.excludedPaths.length > 0) {
    broadcastLog(`[Workspace Privacy] Excluded ${contextBundle.excludedPaths.length} unauthorized or sensitive path(s): ${contextBundle.excludedPaths.join(', ')}\n`);
  }
  if (contextBundle.citations.length > 0) {
    emit({ phase: 'citations', citations: contextBundle.citations, ok: true });
  }
  const basePromptText = continuationPromptOverride || prompt;
  const effectivePrompt = contextBundle.promptPrefix
    ? `${contextBundle.promptPrefix}\n\nUser request:\n${basePromptText}`
    : basePromptText;

  const requestedLead = resolveModelKey(leadModel);
  const leadModelForCouncil = requestedLead && !hasApiKeyForProvider(getModel(requestedLead).provider)
    ? councilMembers[0]
    : leadModel;

  broadcastLog(`\n[OmniFree Router] Policy: ${routingPolicy} | Engine: ${params.engine} | Prompt: "${prompt.slice(0, 60)}..."\n`);

  let streamedSoFar = '';
  try {
    let response = '';
    let quorum = '1/1';
    let consensusScore = 0;
    let latencyMs = 0;
    let degraded = false;
    let resolvedModelLabel: string = params.engine;
    let resolvedProvider: RuntimeProvider = isOllamaEngine(params.engine) ? 'ollama' : isCustomEngine(params.engine) ? 'custom' : 'groq';
    let usage: CouncilTurn['usage'];
    let estimatedCostUsd = 0;
    let contributions: CouncilTurn['contributions'] = [];
    let finishReason: string | undefined;
    let completionOutcome: CompletionOutcome = 'completed';
    let effectiveMaxTokens: number | undefined;

    if (isCouncil) {
      const turn = await councilEngine.run({
        prompt: effectivePrompt,
        history,
        depthMode,
        responseLength: params.responseLength,
        leadModelKey: leadModelForCouncil,
        memberKeys: councilMembers,
        sessionId: params.sessionId,
        routingPolicy,
        ollamaBaseUrl: appSettings.ollamaBaseUrl,
        ollamaModel: appSettings.ollamaModel,
        keys,
        signal: controller.signal,
        onEvent: (event) => {
          if (event.phase === 'delta' && event.text) streamedSoFar += event.text;
          emit(event);
          if (event.phase !== 'delta') {
            broadcastLog(`[Council] ${event.phase}${event.memberName ? `: ${event.memberName}` : ''}\n`);
          }
        },
      });

      if (turn.status === 'cancelled' || controller.signal.aborted) {
        broadcastLog(`[OmniFree Router] Council query cancelled by user.\n`);
        const partial = (turn.masterAnswer || streamedSoFar).trimEnd();
        if (params.sessionId) {
          sessionManager.appendTurn(params.sessionId, {
            ...turn,
            id: `turn-${queryId}`,
            runId: queryId,
            sessionId: params.sessionId,
            userPrompt: prompt,
            engine: 'council_pro',
            routingPolicy,
            responseLength: params.responseLength,
            continuationOfTurnId,
            masterAnswer: partial,
            completionOutcome: 'stopped',
            status: 'stopped',
          });
        }
        return {
          ok: false,
          cancelled: true,
          response: partial || undefined,
          completionOutcome: 'stopped' as CompletionOutcome,
          continuationOfTurnId,
          error: turn.error || 'Query stopped by user.',
          code: 'ABORTED',
          queryId,
          sessionId: params.sessionId,
        };
      }

      if (turn.status === 'error') {
        return { ok: false, error: turn.error || 'All council members failed.', completionOutcome: 'error' as CompletionOutcome, queryId, sessionId: params.sessionId };
      }

      response = turn.masterAnswer;
      quorum = turn.quorum;
      consensusScore = turn.consensusScore;
      contributions = turn.contributions;
      latencyMs = turn.latencyMs || 0;
      usage = turn.usage;
      resolvedModelLabel = turn.resolvedModelLabel || 'Council Synthesis';
      resolvedProvider = turn.resolvedProvider || (routingPolicy === 'local_only' ? 'ollama' : 'groq');
      degraded = turn.quorum.includes('degraded');
      finishReason = turn.finishReason;
      completionOutcome = turn.completionOutcome || 'completed';

      if (creditReservation.reserved) {
        stripeBilling.settleCredit(queryId);
      }

      if (params.sessionId) {
        sessionManager.appendTurn(params.sessionId, {
          ...turn,
          id: `turn-${queryId}`,
          runId: queryId,
          sessionId: params.sessionId,
          userPrompt: prompt,
          engine: 'council_pro',
          routingPolicy,
          responseLength: params.responseLength,
          continuationOfTurnId,
          resolvedModelLabel,
          resolvedProvider,
          finishReason,
          completionOutcome,
          citations: contextBundle.citations,
          attachments: params.attachments,
          contextPreview: contextBundle.contextPreview || undefined,
        });
      }
    } else {
      const result = await fastApiManager.queryModel({
        modelKey: params.engine,
        messages: [...history, { role: 'user', content: effectivePrompt }],
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        responseLength: params.responseLength,
        routingPolicy,
        groqKey: keys.groqKey,
        openrouterKey: keys.openrouterKey,
        ollamaBaseUrl: appSettings.ollamaBaseUrl,
        ollamaModel: appSettings.ollamaModel,
        customBaseUrl: appSettings.customBaseUrl,
        customApiKey: keys.customKey,
        customModelId: appSettings.customModelId,
        customIsPaid: Boolean(appSettings.customIsPaid),
        signal: controller.signal,
        onDelta: (delta) => {
          streamedSoFar += delta;
          emit({ phase: 'delta', text: delta });
        },
      });

      if (controller.signal.aborted || result.code === 'ABORTED') {
        broadcastLog(`[OmniFree Router] Query cancelled by user.\n`);
        const partial = (result.content || streamedSoFar).trimEnd();
        if (params.sessionId) {
          sessionManager.appendTurn(params.sessionId, {
            id: `turn-${queryId}`,
            runId: queryId,
            sessionId: params.sessionId,
            engine: params.engine,
            routingPolicy,
            responseLength: params.responseLength,
            effectiveMaxTokens: result.effectiveMaxTokens,
            continuationOfTurnId,
            resolvedModelLabel: result.name,
            resolvedProvider: result.provider,
            timestamp: new Date().toISOString(),
            userPrompt: prompt,
            depthMode,
            leadModel: 'chatgpt',
            masterAnswer: partial,
            consensusScore: 0,
            quorum: '0/1',
            contributions: [],
            usage: result.usage,
            finishReason: result.finishReason,
            completionOutcome: 'stopped',
            latencyMs: result.latencyMs,
            status: 'stopped',
          });
        }
        return {
          ok: false,
          cancelled: true,
          response: partial || undefined,
          completionOutcome: 'stopped' as CompletionOutcome,
          finishReason: result.finishReason,
          effectiveMaxTokens: result.effectiveMaxTokens,
          continuationOfTurnId,
          error: 'Query stopped by user.',
          code: 'ABORTED',
          queryId,
          sessionId: params.sessionId,
        };
      }

      if (!result.ok) {
        broadcastLog(`[OmniFree Router] Error: ${result.error}\n`);
        const partial = (result.content || streamedSoFar).trimEnd();
        const outcome: CompletionOutcome =
          result.completionOutcome ||
          (result.code === 'TIMEOUT' ? 'timeout' : partial ? 'interrupted' : 'error');
        if (params.sessionId && (partial.length > 0 || outcome === 'timeout' || outcome === 'interrupted')) {
          sessionManager.appendTurn(params.sessionId, {
            id: `turn-${queryId}`,
            runId: queryId,
            sessionId: params.sessionId,
            engine: params.engine,
            routingPolicy,
            responseLength: params.responseLength,
            effectiveMaxTokens: result.effectiveMaxTokens,
            continuationOfTurnId,
            resolvedModelLabel: result.name,
            resolvedProvider: result.provider,
            timestamp: new Date().toISOString(),
            userPrompt: prompt,
            depthMode,
            leadModel: 'chatgpt',
            masterAnswer: partial,
            consensusScore: 0,
            quorum: '0/1',
            contributions: [],
            usage: result.usage,
            estimatedCostUsd: result.estimatedCostUsd || undefined,
            finishReason: result.finishReason,
            completionOutcome: outcome,
            latencyMs: result.latencyMs,
            status: 'error',
            error: result.error,
          });
        }
        return {
          ok: false,
          response: partial || undefined,
          error: result.error,
          code: result.code,
          completionOutcome: outcome,
          finishReason: result.finishReason,
          effectiveMaxTokens: result.effectiveMaxTokens,
          continuationOfTurnId,
          queryId,
          sessionId: params.sessionId,
        };
      }

      response = normalizeFenceContinuation(result.content, continuationOpenFenceLang);
      latencyMs = result.latencyMs;
      usage = result.usage;
      resolvedModelLabel = result.name;
      resolvedProvider = result.provider;
      degraded = Boolean(result.usedFallback);
      quorum = '1/1';
      consensusScore = degraded ? 80 : 100;
      estimatedCostUsd = result.estimatedCostUsd || 0;
      finishReason = result.finishReason;
      completionOutcome = result.completionOutcome || 'completed';
      effectiveMaxTokens = result.effectiveMaxTokens;
      contributions = [{
        providerId: 'chatgpt',
        name: result.name,
        response,
        finishReason,
        completionOutcome,
        latencyMs,
      }];

      if (creditReservation.reserved) {
        stripeBilling.settleCredit(queryId);
      }

      if (params.sessionId) {
        sessionManager.appendTurn(params.sessionId, {
          id: `turn-${queryId}`,
          runId: queryId,
          sessionId: params.sessionId,
          engine: params.engine,
          routingPolicy,
          responseLength: params.responseLength,
          effectiveMaxTokens,
          continuationOfTurnId,
          resolvedModelLabel,
          resolvedProvider,
          timestamp: new Date().toISOString(),
          userPrompt: prompt,
          depthMode,
          leadModel: 'chatgpt',
          masterAnswer: response,
          consensusScore,
          quorum,
          contributions,
          citations: contextBundle.citations,
          attachments: params.attachments,
          contextPreview: contextBundle.contextPreview || undefined,
          usage,
          estimatedCostUsd: estimatedCostUsd || undefined,
          finishReason,
          completionOutcome,
          latencyMs,
          status: 'completed',
        });
      }
    }

    broadcastLog(`[OmniFree Router] ${resolvedModelLabel} responded in ${latencyMs} ms (${completionOutcome}${finishReason ? `/${finishReason}` : ''}).\n`);
    emit({ phase: 'done', ok: true, text: response, finishReason, completionOutcome });

    return {
      ok: true,
      response,
      queryId,
      sessionId: params.sessionId,
      resolvedModelLabel,
      resolvedProvider,
      routingPolicy,
      responseLength: params.responseLength,
      effectiveMaxTokens,
      finishReason,
      completionOutcome,
      continuationOfTurnId,
      latencyMs,
      quorum,
      consensusScore,
      contributions,
      citations: contextBundle.citations,
      contextPreview: contextBundle.contextPreview || undefined,
      usage,
      estimatedCostUsd: estimatedCostUsd || undefined,
      degraded,
    };
  } catch (err: any) {
    if (controller.signal.aborted) {
      return {
        ok: false,
        cancelled: true,
        response: streamedSoFar || undefined,
        completionOutcome: 'stopped' as CompletionOutcome,
        continuationOfTurnId,
        error: 'Query stopped by user.',
        code: 'ABORTED',
        queryId,
        sessionId: params.sessionId,
      };
    }
    const message = String(err?.message || err);
    broadcastLog(`[OmniFree Router] Error: ${message}\n`);
    emit({ phase: 'error', ok: false, text: message, completionOutcome: 'error' });
    return {
      ok: false,
      response: streamedSoFar || undefined,
      error: message,
      completionOutcome: 'error' as CompletionOutcome,
      continuationOfTurnId,
      queryId,
      sessionId: params.sessionId,
    };
  } finally {
    if (creditReservation.reserved) {
      stripeBilling.releaseCredit(queryId);
    }
    activeQueries.delete(queryId);
  }
});

handleRendererRequest('query:abort', async (_event, queryId: string) => {
  const controller = activeQueries.get(queryId);
  if (!controller) return { ok: false };
  controller.abort();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('query:event', {
      queryId,
      phase: 'error',
      ok: false,
      text: 'Query stopped by user.',
    });
  }
  broadcastLog(`[OmniFree Router] Aborted query ${queryId}.\n`);
  return { ok: true };
});

handleRendererRequest('session:list', async () => {
  return sessionManager.listSessions();
});

handleRendererRequest('session:get', async (_event, id: string) => {
  return sessionManager.getSession(id);
});

handleRendererRequest('session:create', async (_event, title?: string) => {
  return sessionManager.createSession(title);
});

handleRendererRequest('session:delete', async (_event, id: string) => {
  return sessionManager.deleteSession(id);
});

handleRendererRequest('session:rename', async (_event, params: { id: string; newTitle: string }) => {
  return sessionManager.renameSession(params.id, params.newTitle);
});

handleRendererRequest('settings:get', async () => {
  return getSafeRendererSettings();
});

handleRendererRequest('settings:set', async (_event, updates: Partial<UniversalAppSettings>) => {
  if (!updates || typeof updates !== 'object') throw new Error('Invalid settings.');
  if ((updates.groqApiKey !== undefined && typeof updates.groqApiKey !== 'string')
    || (updates.openrouterApiKey !== undefined && typeof updates.openrouterApiKey !== 'string')
    || (updates.customApiKey !== undefined && typeof updates.customApiKey !== 'string')) {
    throw new Error('Invalid API key.');
  }
  if ('groqApiKey' in updates && updates.groqApiKey !== undefined) {
    secretStore.setSecret('groqApiKey', updates.groqApiKey);
  }
  if ('openrouterApiKey' in updates && updates.openrouterApiKey !== undefined) {
    secretStore.setSecret('openrouterApiKey', updates.openrouterApiKey);
  }
  if ('customApiKey' in updates && updates.customApiKey !== undefined) {
    secretStore.setSecret('customApiKey', updates.customApiKey);
  }

  const {
    groqApiKey: _g,
    openrouterApiKey: _o,
    customApiKey: _c,
    groqApiKeyConfigured: _gc,
    openrouterApiKeyConfigured: _oc,
    customApiKeyConfigured: _cc,
    groqApiKeyMask: _gm,
    openrouterApiKeyMask: _om,
    customApiKeyMask: _cm,
    secretStorageStatus: _ss,
    ...nonSecretUpdates
  } = updates;

  appSettings = { ...appSettings, ...nonSecretUpdates };
  const keys = getEffectiveKeys();
  fastApiManager.updateKeys(keys.groqKey, keys.openrouterKey, appSettings.ollamaBaseUrl);
  fastApiManager.updateCustomProvider({
    baseUrl: appSettings.customBaseUrl,
    apiKey: keys.customKey,
    modelId: appSettings.customModelId,
  });
  cloudSpendGuard.configure({
    monthlyCapUsd: appSettings.monthlyCloudCapUsd ?? 5,
    estimatedSpendUsd: appSettings.monthlyCloudSpendUsd ?? 0,
    usageMonth: appSettings.monthlyCloudUsageMonth,
  });
  persistNonSecretSettings();
  return getSafeRendererSettings();
});

handleRendererRequest('settings:test-provider', async (
  _event,
  params: { provider: RuntimeProvider; apiKey?: string; baseUrl?: string; modelId?: string }
) => {
  if (
    !params
    || (params.provider !== 'groq' && params.provider !== 'openrouter' && params.provider !== 'ollama' && params.provider !== 'custom')
  ) {
    return { ok: false, provider: params?.provider, models: [], error: 'Unknown provider.' };
  }
  const keys = getEffectiveKeys();
  const effectiveKey = normalizeSecretInput(params.apiKey)
    || (params.provider === 'groq' ? keys.groqKey : params.provider === 'openrouter' ? keys.openrouterKey : keys.customKey);
  const baseUrl = params.baseUrl || (params.provider === 'custom' ? appSettings.customBaseUrl : appSettings.ollamaBaseUrl);
  const modelId = params.modelId || appSettings.customModelId;
  return fastApiManager.testProvider(params.provider, effectiveKey, baseUrl, modelId);
});

handleRendererRequest('models:get-availability', async (
  _event,
  keys?: { groqKey?: string; openrouterKey?: string; ollamaBaseUrl?: string; customApiKey?: string; customBaseUrl?: string; customModelId?: string }
) => {
  const effective = getEffectiveKeys();
  return fastApiManager.getModelAvailability({
    groqKey: normalizeSecretInput(keys?.groqKey) || effective.groqKey,
    openrouterKey: normalizeSecretInput(keys?.openrouterKey) || effective.openrouterKey,
    ollamaBaseUrl: keys?.ollamaBaseUrl || appSettings.ollamaBaseUrl,
    customApiKey: normalizeSecretInput(keys?.customApiKey) || effective.customKey,
    customBaseUrl: keys?.customBaseUrl || appSettings.customBaseUrl,
    customModelId: keys?.customModelId || appSettings.customModelId,
  });
});

handleRendererRequest('ollama:check-status', async (_event, baseUrl?: string) => {
  return fastApiManager.checkOllamaStatus(baseUrl || appSettings.ollamaBaseUrl);
});

handleRendererRequest('ollama:pull-model', async (_event, params: { modelName: string; baseUrl?: string }) => {
  if (!params?.modelName || typeof params.modelName !== 'string') {
    return { ok: false, error: 'Model name is required.' };
  }
  const baseUrl = params.baseUrl || appSettings.ollamaBaseUrl;
  const result = await fastApiManager.pullOllamaModel(params.modelName, baseUrl);
  if (result.ok) {
    const normalized = params.modelName.trim();
    appSettings.ollamaModel = normalized;
    persistNonSecretSettings();
  }
  return result;
});

handleRendererRequest('workspace:get-project', async () => {
  return projectIndex.getSummary();
});

handleRendererRequest('workspace:open-project', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Project Folder for Cited Local Chat',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const summary = projectIndex.openProject(result.filePaths[0]);
  appSettings.projectWorkspace = summary.rootPath;
  persistNonSecretSettings();
  broadcastLog(`[Workspace] Opened project "${summary.name}" (${summary.indexedFiles} indexed files).\n`);
  return summary;
});

handleRendererRequest('workspace:set-project', async (_event, dirPath: string | null) => {
  if (!dirPath) {
    appSettings.projectWorkspace = '';
    persistNonSecretSettings();
    return projectIndex.clearProject();
  }
  const summary = projectIndex.openProject(dirPath);
  appSettings.projectWorkspace = summary.rootPath;
  persistNonSecretSettings();
  broadcastLog(`[Workspace] Indexed project "${summary.name}" (${summary.indexedFiles} files).\n`);
  return summary;
});

handleRendererRequest('workspace:list-files', async (_event, filter?: string) => {
  return projectIndex.listFiles(filter || '');
});

handleRendererRequest('workspace:select-attachments', async () => {
  if (!mainWindow) return [];
  const defaultPath = projectIndex.getSummary()?.rootPath || undefined;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Attach Local Files to Prompt',
    defaultPath,
    properties: ['openFile', 'multiSelections'],
  });
  if (result.canceled) return [];
  return projectIndex.authorizeAttachments(result.filePaths);
});

handleRendererRequest('workspace:search', async (_event, params: { query: string; limit?: number }) => {
  return projectIndex.search(params?.query || '', params?.limit ?? 6);
});

handleRendererRequest('workspace:preview-context', async (_event, params: { query: string; attachments?: string[]; includeProjectSearch?: boolean }) => {
  return projectIndex.previewContext({
    query: params?.query || '',
    attachments: params?.attachments,
    includeProjectSearch: params?.includeProjectSearch,
  });
});

handleRendererRequest('workspace:read-snippet', async (_event, params: { relativePath: string; startLine?: number; endLine?: number }) => {
  return projectIndex.readLines(params?.relativePath || '', params?.startLine, params?.endLine);
});

handleRendererRequest('artifact:list', async (_event, sessionId: string) => {
  return artifactStore.listArtifacts(sessionId);
});

handleRendererRequest('artifact:save', async (_event, input: {
  id?: string;
  sessionId: string;
  turnId?: string;
  title: string;
  kind: ArtifactKind;
  language?: string;
  content: string;
  note?: string;
}) => {
  return artifactStore.saveArtifact(input);
});

handleRendererRequest('artifact:delete', async (_event, params: { sessionId: string; artifactId: string }) => {
  return artifactStore.deleteArtifact(params?.sessionId || '', params?.artifactId || '');
});

handleRendererRequest('artifact:export', async (_event, params: { sessionId: string; artifactId: string }) => {
  const list = artifactStore.listArtifacts(params?.sessionId || '');
  const artifact = list.find((a) => a.id === params?.artifactId);
  if (!artifact) return { ok: false, error: 'Artifact not found.' };
  if (!mainWindow) return { ok: false, error: 'Main window unavailable.' };

  const ext = artifact.kind === 'diff' ? 'diff' : artifact.kind === 'code' ? (artifact.language || 'txt') : 'md';
  const safeBase = artifact.title.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'artifact';
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Artifact',
    defaultPath: `${safeBase}.${ext}`,
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  fs.writeFileSync(res.filePath, artifact.content, 'utf-8');
  return { ok: true, filePath: res.filePath };
});

handleRendererRequest('council:review-answer', async (_event, params: {
  queryId?: string;
  sessionId: string;
  turnId: string;
  routingPolicy?: RoutingPolicy;
  reviewerModel?: string;
}) => {
  const session = sessionManager.getSession(params?.sessionId || '');
  const targetTurn = session?.turns.find((t) => t.id === params?.turnId);
  if (!session || !targetTurn || !targetTurn.masterAnswer) {
    return { ok: false, error: 'Target turn not found or has no answer to review.' };
  }

  const queryId = params.queryId || `review-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (activeQueries.has(queryId)) {
    return { ok: false, error: 'Review query already active.' };
  }

  const routingPolicy: RoutingPolicy = params.routingPolicy || targetTurn.routingPolicy || appSettings.routingPolicy || 'free_cloud';
  const controller = new AbortController();
  activeQueries.set(queryId, controller);

  const emit = (event: { phase: 'fanout' | 'critique' | 'synthesis' | 'done' | 'error' | 'delta'; memberName?: string; text?: string; ok?: boolean }): void => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('query:event', { queryId, runId: queryId, sessionId: params.sessionId, ...event });
    }
  };

  try {
    const reviewTurn = await councilEngine.reviewAnswer({
      userPrompt: targetTurn.userPrompt,
      candidateAnswer: targetTurn.masterAnswer,
      contextPreview: targetTurn.contextPreview,
      routingPolicy,
      reviewerModel: params.reviewerModel,
      ollamaBaseUrl: appSettings.ollamaBaseUrl,
      ollamaModel: appSettings.ollamaModel,
      keys: getEffectiveKeys(),
      signal: controller.signal,
      onEvent: emit,
    });

    if (reviewTurn.status === 'cancelled' || controller.signal.aborted) {
      return { ok: false, cancelled: true, error: 'Review stopped by user.', queryId, sessionId: params.sessionId };
    }
    if (reviewTurn.status === 'error') {
      return { ok: false, error: reviewTurn.error || 'Answer review failed.', queryId, sessionId: params.sessionId };
    }

    const storedTurn: CouncilTurn = {
      ...reviewTurn,
      id: `turn-${queryId}`,
      runId: queryId,
      sessionId: params.sessionId,
      engine: 'council_pro',
      reviewOfTurnId: targetTurn.id,
      citations: targetTurn.citations,
      attachments: targetTurn.attachments,
      contextPreview: targetTurn.contextPreview,
      userPrompt: `Review: ${targetTurn.userPrompt}`,
    };
    sessionManager.appendTurn(params.sessionId, storedTurn);

    return {
      ok: true,
      response: storedTurn.masterAnswer,
      queryId,
      sessionId: params.sessionId,
      resolvedModelLabel: storedTurn.resolvedModelLabel,
      resolvedProvider: storedTurn.resolvedProvider,
      routingPolicy,
      finishReason: storedTurn.finishReason,
      completionOutcome: storedTurn.completionOutcome,
      latencyMs: storedTurn.latencyMs,
      quorum: storedTurn.quorum,
      consensusScore: storedTurn.consensusScore,
      contributions: storedTurn.contributions,
      citations: storedTurn.citations,
      reviewerDiff: storedTurn.reviewerDiff,
      uncertainties: storedTurn.uncertainties,
      usage: storedTurn.usage,
    };
  } finally {
    activeQueries.delete(queryId);
  }
});

// Stripe Billing and Council Gate handlers.
handleRendererRequest('billing:get-status', async () => {
  return stripeBilling.getStatus();
});

handleRendererRequest('billing:create-checkout', async (_event, plan?: 'monthly' | 'credits') => {
  return stripeBilling.createCheckoutSession(plan);
});

handleRendererRequest('billing:open-portal', async () => {
  return stripeBilling.openCustomerPortal();
});

handleRendererRequest('billing:verify-license', async (_event, licenseKey: string) => {
  return stripeBilling.verifyLicense(licenseKey);
});

handleRendererRequest('dialog:select-workspace', async (): Promise<string | null> => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Target Project Workspace',
    properties: ['openDirectory', 'createDirectory'],
  });

  if (!result.canceled && result.filePaths.length > 0) {
    const selected = result.filePaths[0];
    const validation = validateWorkspacePath(selected);
    if (validation.valid && validation.normalized) {
      sessionState.workspace = validation.normalized;
      broadcastState();
      return validation.normalized;
    }
  }
  return null;
});

handleRendererRequest('pipeline:start', async (_event, params: {
  idea: string;
  workspace: string;
  providers: Record<ProviderId, boolean>;
  startingProvider?: ProviderId;
  maxRetries?: number;
  language?: 'en' | 'bn' | 'bilingual';
}) => {
  if (sessionState.running) {
    return { ok: false, error: 'Pipeline is already running.' };
  }

  if (!params.idea?.trim()) {
    return { ok: false, error: 'Project goal or requirement is required.' };
  }

  const wsCheck = validateWorkspacePath(params.workspace || sessionState.workspace);
  if (!wsCheck.valid) {
    return { ok: false, error: wsCheck.error };
  }

  sessionState.running = true;
  sessionState.paused = false;
  sessionState.stage = 'preflight';
  sessionState.idea = params.idea.trim();
  sessionState.workspace = wsCheck.normalized!;
  sessionState.selectedProviders = params.providers;
  if (params.startingProvider) {
    sessionState.startingProvider = params.startingProvider;
  }
  sessionState.languageMode = params.language || (/[\u0980-\u09FF]/.test(params.idea) ? 'bn' : 'en');
  sessionState.consensusTurns = [];
  sessionState.decisionPacket = null;
  sessionState.maxRetries = params.maxRetries || 3;
  broadcastState();

  currentOrchestrator = new ConsensusOrchestrator();

  // Execute consensus pipeline asynchronously without blocking IPC return
  (async () => {
    try {
      const result = await currentOrchestrator!.run({
        idea: sessionState.idea,
        workspace: sessionState.workspace,
        selectedProviders: sessionState.selectedProviders,
        startingProvider: sessionState.startingProvider,
        language: sessionState.languageMode,
        providerManager,
        onLog: (chunk) => broadcastLog(chunk),
        onTurnUpdate: (turn) => {
          const idx = sessionState.consensusTurns.findIndex((t) => t.turnNumber === turn.turnNumber);
          if (idx !== -1) {
            sessionState.consensusTurns[idx] = turn;
          } else {
            sessionState.consensusTurns.push(turn);
          }
          broadcastState();
        },
        onStageChange: (stage) => {
          sessionState.stage = stage;
          broadcastState();
        },
      });

      if (result.ok && result.packet) {
        sessionState.decisionPacket = result.packet;
        sessionState.stage = 'awaiting_confirmation';
      } else {
        sessionState.stage = result.stage;
        sessionState.running = false;
      }
    } catch (err: any) {
      sessionState.stage = 'failed';
      sessionState.running = false;
      broadcastLog(`\n[Fatal Error in Pipeline] ${err.message}\n`);
    } finally {
      broadcastState();
    }
  })();

  return { ok: true };
});

handleRendererRequest('pipeline:stop', async () => {
  if (currentOrchestrator) {
    currentOrchestrator.abort();
  }
  sessionState.running = false;
  sessionState.paused = false;
  sessionState.stage = 'cancelled';
  broadcastState();
  broadcastLog(`\n[Pipeline] Stopped by user request.\n`);
  return { ok: true };
});

handleRendererRequest('pipeline:approve-packet', async () => {
  if (sessionState.decisionPacket) {
    sessionState.decisionPacket.approvedByUser = true;
    sessionState.decisionPacket.approvalSignature = computeDecisionPacketHash(sessionState.decisionPacket);
    sessionState.decisionPacket.approvedWorkspace = sessionState.workspace;
    sessionState.stage = 'completed';
    sessionState.running = false;
    broadcastState();
    broadcastLog(`\n[Decision Packet Approved] User confirmed architecture and tasks.\n`);
    broadcastLog(`[Security Fingerprint] SHA-256: ${sessionState.decisionPacket.approvalSignature}\n`);
    broadcastLog(`[Milestone 4 Engine Ready] User may now click "Run Approved Tasks" to trigger local agent execution.\n`);
    antigravityBridge.publishApprovedTask(sessionState.decisionPacket);
    broadcastLog(`[Antigravity Bridge] Approved task published to .orchestrator/bridge/pending_task.json for Antigravity Agent.\n`);
    return { ok: true };
  }
  return { ok: false, error: 'No Decision Packet available to approve.' };
});

handleRendererRequest('pipeline:reject-packet', async () => {
  sessionState.stage = 'cancelled';
  sessionState.running = false;
  broadcastState();
  broadcastLog(`\n[Decision Packet Rejected] User requested revision. Adjust goal in Mission Control and rerun.\n`);
  return { ok: true };
});

handleRendererRequest('execution:run-approved', async () => {
  if (!sessionState.decisionPacket || !sessionState.decisionPacket.approvedByUser) {
    return { ok: false, error: 'No approved Decision Packet available for execution.' };
  }

  sessionState.running = true;
  sessionState.stage = 'executing';
  broadcastState();

  (async () => {
    try {
      const result = await loopController.startLoop(sessionState.decisionPacket!, {
        workspace: sessionState.workspace,
        selectedProviders: sessionState.selectedProviders,
        providerManager,
        maxCorrectionIterations: sessionState.maxRetries || 3,
        onLog: (chunk) => broadcastLog(chunk),
        onStageChange: (stage) => {
          sessionState.stage = stage;
          broadcastState();
        },
        onStateUpdate: (data) => {
          sessionState.reviewIteration = data.iteration;
          sessionState.collectedEvidence = data.evidence;
          sessionState.reviewConsensus = data.consensus;
          sessionState.correctionProposal = data.proposal;
          sessionState.iterationHistory = loopController.getHistory();
          broadcastState();
        },
      });

      sessionState.stage = result.stage;
      sessionState.running = result.stage === 'awaiting_correction_approval' ? false : false;
      if (result.report) {
        sessionState.finalReportPath = result.report.persistedReportPath;
        if (result.report.iterations.length > 0) {
          const lastEvidence = result.report.iterations[result.report.iterations.length - 1].evidence;
          sessionState.evidence = {
            success: lastEvidence.success,
            exitCode: lastEvidence.exitCode,
            stdoutTail: lastEvidence.stdoutTail,
            stderrTail: lastEvidence.stderrTail,
            changedFiles: lastEvidence.changedFiles,
            diffStat: lastEvidence.diffStat,
            durationMs: lastEvidence.durationMs,
            fullLogPath: lastEvidence.fullLogPath,
            cancelled: lastEvidence.cancelled,
            timedOut: lastEvidence.timedOut,
          };
        }
      }
    } catch (err: any) {
      sessionState.stage = 'failed';
      sessionState.running = false;
      broadcastLog(`\n[Fatal Loop Error] ${err.message}\n`);
    } finally {
      broadcastState();
    }
  })();

  return { ok: true };
});

handleRendererRequest('execution:approve-correction', async () => {
  sessionState.running = true;
  broadcastState();

  if (loopController.getActiveProposal()) {
    antigravityBridge.publishCorrection(loopController.getActiveProposal()!);
    broadcastLog(`[Antigravity Bridge] Published approved correction proposal to bridge for Antigravity Agent.\n`);
  }

  (async () => {
    try {
      const result = await loopController.approveCorrection();
      sessionState.stage = result.stage;
      sessionState.running = result.stage === 'awaiting_correction_approval' ? false : false;
      if (result.report) {
        sessionState.finalReportPath = result.report.persistedReportPath;
      }
    } catch (err: any) {
      sessionState.stage = 'failed';
      sessionState.running = false;
      broadcastLog(`\n[Fatal Error Approving Correction] ${err.message}\n`);
    } finally {
      broadcastState();
    }
  })();

  return { ok: true };
});

handleRendererRequest('execution:reject-correction', async () => {
  const result = await loopController.rejectCorrection();
  sessionState.stage = result.stage;
  sessionState.running = false;
  if (result.report) {
    sessionState.finalReportPath = result.report.persistedReportPath;
  }
  broadcastState();
  return { ok: true };
});

handleRendererRequest('execution:cancel', async () => {
  loopController.cancel();
  executionService.cancel();
  sessionState.stage = 'cancelled';
  sessionState.running = false;
  broadcastState();
  return { ok: true };
});

handleRendererRequest('pipeline:pause', async () => {
  if (sessionState.running) {
    sessionState.paused = true;
    broadcastState();
    broadcastLog(`[Pipeline] Paused.\n`);
  }
  return { ok: true };
});

handleRendererRequest('pipeline:resume', async () => {
  if (sessionState.running && sessionState.paused) {
    sessionState.paused = false;
    broadcastState();
    broadcastLog(`[Pipeline] Resumed.\n`);
  }
  return { ok: true };
});

// App Lifecycle
app.whenReady().then(async () => {
  logMain('app.whenReady() triggered');
  ensureSecretsInitialized();
  createWindow();
  detectAgentCli().then(() => broadcastState()).catch(() => {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });

  // Legacy DOM webview scrapers are disabled by default; opt in via OMNIFREE_ENABLE_LEGACY_DOM=1.
  if (process.env.OMNIFREE_ENABLE_LEGACY_DOM === '1') {
    for (const id of ['chatgpt', 'gemini', 'deepseek', 'claude'] as ProviderId[]) {
      const prov = providerManager.getProvider(id);
      if (prov) {
        prov.initialize().catch((err) => {
          logMain(`[Main] Background initialization warning for ${id}: ${err.message || err}`);
        });
      }
    }

    setInterval(() => {
      for (const id of ['chatgpt', 'gemini', 'deepseek', 'claude'] as ProviderId[]) {
        const prov = providerManager.getProvider(id);
        if (prov) {
          prov
            .checkStatus()
            .then(() => {
              sessionState.providerStates[id] = prov.getState();
              broadcastState();
            })
            .catch(() => {});
        }
      }
    }, 4000);
  }
});

app.on('before-quit', () => {
  (app as any).isQuitting = true;
  providerManager.destroyAll();
});

app.on('window-all-closed', () => {
  console.log('[App] window-all-closed fired. Preserving bridge daemon.');
});
