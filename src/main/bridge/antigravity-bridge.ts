import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import type {
  CollectedEvidence,
  CorrectionProposal,
  DecisionPacket,
  ExecutionEvidence,
  PipelineStage,
  ReviewConsensus,
} from '../../shared/types';

export interface PromptRequest {
  id: string;
  providerId: string;
  prompt?: string;
  url?: string;
  script?: string;
  filePath?: string;
  action?: 'prompt' | 'navigate' | 'evaluate' | 'attach_file' | 'native_paste_send';
  timestamp: string;
}

export interface AntigravityBridgeOptions {
  enableLegacyDom?: boolean;
}

export interface PromptResponse {
  id: string;
  providerId: string;
  ok: boolean;
  response?: string;
  error?: string;
  timestamp: string;
}

export interface BridgeStatus {
  bridgeVersion: '1.0';
  stage: PipelineStage | 'ready_for_antigravity' | 'antigravity_executing';
  hasPendingTask: boolean;
  hasCorrectionProposal: boolean;
  hasReviewVerdict: boolean;
  activeTaskTitle?: string;
  activeIteration: number;
  legacyDomEnabled?: boolean;
  lastUpdated: string;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}-${Math.random().toString(36).slice(2, 7)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export class AntigravityBridge extends EventEmitter {
  private bridgeDir: string;
  private requestsDir: string;
  private responsesDir: string;
  private taskFile: string;
  private evidenceFile: string;
  private correctionFile: string;
  private reviewFile: string;
  private statusFile: string;
  private promptRequestFile: string;
  private promptResponseFile: string;
  private commandFile: string;
  private legacyDomEnabled: boolean;
  private startupTimeMs: number;
  private watcher: fs.FSWatcher | null = null;
  private requestsWatcher: fs.FSWatcher | null = null;
  private pollInterval: NodeJS.Timeout | null = null;
  private isProcessingEvidence = false;
  private lastProcessedTimestamp = 0;
  private lastPromptProcessedTimestamp = 0;
  private seenRequestIds = new Set<string>();

  constructor(workspaceDir: string, options: AntigravityBridgeOptions = {}) {
    super();
    this.legacyDomEnabled = options.enableLegacyDom ?? (process.env.OMNIFREE_ENABLE_LEGACY_DOM === '1');
    this.startupTimeMs = Date.now();
    this.bridgeDir = path.join(workspaceDir, '.orchestrator', 'bridge');
    this.requestsDir = path.join(this.bridgeDir, 'requests');
    this.responsesDir = path.join(this.bridgeDir, 'responses');
    this.taskFile = path.join(this.bridgeDir, 'pending_task.json');
    this.evidenceFile = path.join(this.bridgeDir, 'evidence.json');
    this.correctionFile = path.join(this.bridgeDir, 'correction_proposal.json');
    this.reviewFile = path.join(this.bridgeDir, 'review_verdict.json');
    this.statusFile = path.join(this.bridgeDir, 'status.json');
    this.promptRequestFile = path.join(this.bridgeDir, 'prompt_request.json');
    this.promptResponseFile = path.join(this.bridgeDir, 'prompt_response.json');
    this.commandFile = path.join(this.bridgeDir, 'antigravity_command.json');

    this.ensureDirectories();
    if (this.legacyDomEnabled) {
      this.ignoreStaleStartupRequests();
    }
    this.updateStatus({ legacyDomEnabled: this.legacyDomEnabled });
    this.startWatcher();
  }

  public isLegacyDomEnabled(): boolean {
    return this.legacyDomEnabled;
  }

  private ensureDirectories(): void {
    if (!fs.existsSync(this.bridgeDir)) {
      fs.mkdirSync(this.bridgeDir, { recursive: true });
    }
    if (this.legacyDomEnabled) {
      if (!fs.existsSync(this.requestsDir)) fs.mkdirSync(this.requestsDir, { recursive: true });
      if (!fs.existsSync(this.responsesDir)) fs.mkdirSync(this.responsesDir, { recursive: true });
    }
  }

  /**
   * Ignore pre-existing DOM request files on startup so leftover workspace files
   * are never replayed automatically after an app restart.
   */
  private ignoreStaleStartupRequests(): void {
    try {
      if (fs.existsSync(this.promptRequestFile)) {
        const stats = fs.statSync(this.promptRequestFile);
        this.lastPromptProcessedTimestamp = stats.mtimeMs;
        try {
          const staleReq = JSON.parse(fs.readFileSync(this.promptRequestFile, 'utf-8'));
          if (staleReq?.id) this.seenRequestIds.add(String(staleReq.id));
        } catch {}
      }
      if (fs.existsSync(this.requestsDir)) {
        for (const file of fs.readdirSync(this.requestsDir)) {
          if (!file.endsWith('.json')) continue;
          const filePath = path.join(this.requestsDir, file);
          try {
            const staleReq = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
            if (staleReq?.id) this.seenRequestIds.add(String(staleReq.id));
          } catch {}
          this.seenRequestIds.add(file.replace(/\.json$/, ''));
        }
      }
    } catch {}
  }

  /**
   * Publishes an approved Decision Packet to the bridge for Antigravity execution.
   */
  public publishApprovedTask(packet: DecisionPacket): void {
    this.ensureDirectories();
    fs.writeFileSync(this.taskFile, JSON.stringify(packet, null, 2), 'utf-8');

    // Clean any stale evidence or correction from previous run
    if (fs.existsSync(this.evidenceFile)) {
      try { fs.unlinkSync(this.evidenceFile); } catch {}
    }
    if (fs.existsSync(this.correctionFile)) {
      try { fs.unlinkSync(this.correctionFile); } catch {}
    }

    this.updateStatus({
      bridgeVersion: '1.0',
      stage: 'ready_for_antigravity',
      hasPendingTask: true,
      hasCorrectionProposal: false,
      hasReviewVerdict: false,
      activeTaskTitle: packet.title,
      activeIteration: 1,
      lastUpdated: new Date().toISOString(),
    });
  }

  /**
   * Publishes a correction proposal formulated after an AI review requires revision.
   */
  public publishCorrection(proposal: CorrectionProposal): void {
    this.ensureDirectories();
    fs.writeFileSync(this.correctionFile, JSON.stringify(proposal, null, 2), 'utf-8');

    // Clean stale evidence so agent can write new evidence for this iteration
    if (fs.existsSync(this.evidenceFile)) {
      try { fs.unlinkSync(this.evidenceFile); } catch {}
    }

    this.updateStatus({
      bridgeVersion: '1.0',
      stage: 'awaiting_correction_approval',
      hasPendingTask: true,
      hasCorrectionProposal: true,
      hasReviewVerdict: true,
      activeTaskTitle: proposal.proposedPacket.title,
      activeIteration: proposal.iteration,
      lastUpdated: new Date().toISOString(),
    });
  }

  /**
   * Publishes the consensus review verdict from ChatGPT & the AI review council.
   */
  public publishReviewVerdict(consensus: ReviewConsensus, iteration: number): void {
    this.ensureDirectories();
    fs.writeFileSync(this.reviewFile, JSON.stringify(consensus, null, 2), 'utf-8');

    this.updateStatus({
      bridgeVersion: '1.0',
      stage: consensus.verdict === 'PASS' ? 'completed' : 'reviewing',
      hasPendingTask: consensus.verdict !== 'PASS',
      hasCorrectionProposal: consensus.verdict === 'REVISION_REQUIRED',
      hasReviewVerdict: true,
      activeIteration: iteration,
      lastUpdated: new Date().toISOString(),
    });
  }

  /**
   * Updates the bridge status JSON file.
   */
  public updateStatus(status: Partial<BridgeStatus>): void {
    this.ensureDirectories();
    const current = this.getStatus();
    const merged: BridgeStatus = { ...current, ...status, lastUpdated: new Date().toISOString() };
    fs.writeFileSync(this.statusFile, JSON.stringify(merged, null, 2), 'utf-8');
  }

  /**
   * Retrieves the current bridge status.
   */
  public getStatus(): BridgeStatus {
    if (fs.existsSync(this.statusFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.statusFile, 'utf-8'));
      } catch {}
    }
    return {
      bridgeVersion: '1.0',
      stage: 'idle',
      hasPendingTask: false,
      hasCorrectionProposal: false,
      hasReviewVerdict: false,
      activeIteration: 0,
      lastUpdated: new Date().toISOString(),
    };
  }

  /**
   * Reads the current pending task packet if one is published.
   */
  public getPendingTask(): DecisionPacket | null {
    if (fs.existsSync(this.taskFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.taskFile, 'utf-8'));
      } catch {}
    }
    return null;
  }

  /**
   * Reads the current active correction proposal.
   */
  public getCorrectionProposal(): CorrectionProposal | null {
    if (fs.existsSync(this.correctionFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.correctionFile, 'utf-8'));
      } catch {}
    }
    return null;
  }

  /**
   * Reads the latest review verdict.
   */
  public getReviewVerdict(): ReviewConsensus | null {
    if (fs.existsSync(this.reviewFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.reviewFile, 'utf-8'));
      } catch {}
    }
    return null;
  }

  /**
   * Watches for evidence.json being created/updated by Antigravity.
   */
  private startWatcher(): void {
    if (this.watcher) return;

    try {
      this.watcher = fs.watch(this.bridgeDir, (_eventType, filename) => {
        if (filename === 'evidence.json') {
          this.checkForEvidence();
        } else if (this.legacyDomEnabled && filename === 'prompt_request.json') {
          this.checkForPromptRequest();
        }
      });
    } catch {
      // Ignore watch failure
    }

    if (this.legacyDomEnabled) {
      try {
        this.requestsWatcher = fs.watch(this.requestsDir, (_eventType, filename) => {
          if (filename && filename.endsWith('.json')) {
            this.checkPerRequestFiles();
          }
        });
      } catch {
        // Ignore watch failure
      }
    }

    // Fallback polling interval (guarantees detection across filesystem drivers)
    this.pollInterval = setInterval(() => {
      this.checkForEvidence();
      if (this.legacyDomEnabled) {
        this.checkPerRequestFiles();
        this.checkForPromptRequest();
      }
    }, 1500);
    if (this.pollInterval && typeof this.pollInterval.unref === 'function') {
      this.pollInterval.unref();
    }
  }

  private checkPerRequestFiles(): void {
    if (!this.legacyDomEnabled || !fs.existsSync(this.requestsDir)) return;
    try {
      const files = fs.readdirSync(this.requestsDir).filter((f) => f.endsWith('.json')).sort();
      for (const file of files) {
        const filePath = path.join(this.requestsDir, file);
        this.processRequestFile(filePath, true);
      }
    } catch {}
  }

  private checkForPromptRequest(): void {
    if (!this.legacyDomEnabled || !fs.existsSync(this.promptRequestFile)) return;
    try {
      const stats = fs.statSync(this.promptRequestFile);
      if (stats.mtimeMs > this.lastPromptProcessedTimestamp) {
        this.lastPromptProcessedTimestamp = stats.mtimeMs;
        this.processRequestFile(this.promptRequestFile, false);
      }
    } catch {}
  }

  private processRequestFile(filePath: string, unlinkAfterClaim: boolean): void {
    if (!this.legacyDomEnabled || !fs.existsSync(filePath)) return;

    try {
      const stats = fs.statSync(filePath);
      if (stats.mtimeMs < this.startupTimeMs - 1000) {
        return;
      }

      const raw = fs.readFileSync(filePath, 'utf-8');
      if (!raw || raw.trim().length === 0) return;

      const req: PromptRequest = JSON.parse(raw);
      const reqId = req?.id ? String(req.id) : '';
      if (!req || !reqId || !req.providerId) return;
      if (this.seenRequestIds.has(reqId)) return;
      if (!(req.prompt || req.action || req.script || req.url)) return;

      this.seenRequestIds.add(reqId);
      if (unlinkAfterClaim) {
        try { fs.unlinkSync(filePath); } catch {}
      }
      this.emit('prompt:requested', req);
    } catch {}
  }

  /**
   * Publishes the response of a direct provider prompt atomically by request ID.
   */
  public publishPromptResponse(response: PromptResponse): void {
    this.ensureDirectories();
    if (this.legacyDomEnabled && response.id) {
      const safeId = path.basename(response.id).replace(/[^a-zA-Z0-9._-]/g, '_');
      writeJsonAtomic(path.join(this.responsesDir, `${safeId}.json`), response);
    }
    writeJsonAtomic(this.promptResponseFile, response);
  }

  /**
   * Publishes an instruction or command for the Antigravity agent from the Electron Cockpit.
   */
  public sendAntigravityCommand(command: string): void {
    this.ensureDirectories();
    const packet = {
      id: `cmd-${Date.now()}`,
      command,
      source: 'electron_cockpit',
      timestamp: new Date().toISOString(),
      status: 'pending',
    };
    fs.writeFileSync(this.commandFile, JSON.stringify(packet, null, 2), 'utf-8');
    this.emit('command:published', packet);
  }

  /**
   * Reads the latest command published for Antigravity.
   */
  public getLatestAntigravityCommand(): any | null {
    if (fs.existsSync(this.commandFile)) {
      try {
        return JSON.parse(fs.readFileSync(this.commandFile, 'utf-8'));
      } catch {}
    }
    return null;
  }

  public getBridgeDirectory(): string {
    return this.bridgeDir;
  }

  private checkForEvidence(): void {
    if (!fs.existsSync(this.evidenceFile) || this.isProcessingEvidence) return;
    try {
      const stats = fs.statSync(this.evidenceFile);
      if (stats.mtimeMs > this.lastProcessedTimestamp) {
        this.lastProcessedTimestamp = stats.mtimeMs;
        this.handleEvidenceFileChange();
      }
    } catch {}
  }

  private handleEvidenceFileChange(): void {
    if (this.isProcessingEvidence) return;
    if (!fs.existsSync(this.evidenceFile)) return;

    try {
      const raw = fs.readFileSync(this.evidenceFile, 'utf-8');
      if (!raw || raw.trim().length === 0) return;

      const evidence = JSON.parse(raw);
      if (evidence && typeof evidence.success === 'boolean') {
        this.isProcessingEvidence = true;
        this.emit('evidence:submitted', evidence);
        // Reset processing lock after brief delay
        setTimeout(() => {
          this.isProcessingEvidence = false;
        }, 1500);
      }
    } catch {
      // Partial write or parse error; retry on next tick
    }
  }

  public close(): void {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    if (this.requestsWatcher) {
      this.requestsWatcher.close();
      this.requestsWatcher = null;
    }
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }
}
