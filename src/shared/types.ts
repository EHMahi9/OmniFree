// Shared types across Electron Main, Preload, and Renderer processes

export type PipelineStage =
  | 'idle'
  | 'preflight'
  | 'debating'
  | 'synthesizing'
  | 'awaiting_confirmation'
  | 'awaiting_initial_approval'
  | 'executing'
  | 'collecting_evidence'
  | 'reviewing'
  | 'awaiting_correction_approval'
  | 'correction_ready'
  | 'awaiting_verification'
  | 'completed'
  | 'revision_limit_reached'
  | 'blocked'
  | 'cancelled'
  | 'failed';

export type ProviderId = 'chatgpt' | 'gemini' | 'deepseek' | 'claude';
export type OmniEngine =
  | 'council_pro'
  | 'ollama'
  | `ollama:${string}`
  | 'custom'
  | `custom:${string}`
  | 'llama70b'
  | 'qwencoder'
  | 'deepseek_r1'
  | 'gpt-oss-120b'
  | 'gpt-oss-20b'
  | 'nemotron-ultra'
  | 'nemotron-3.5-super'
  | 'nemotron-3.5-lightning'
  | 'nemotron-nano-reasoning'
  | 'gemma-31b'
  | 'gemma-26b'
  | 'ernie-5.5-flash'
  | 'qwen3-coder'
  | 'deepseek-r1-0528'
  | 'deepseek-v4-flash'
  | 'deepseek-v4.1-flash';

export type RoutingPolicy = 'local_only' | 'free_cloud' | 'paid_cloud';
export type RuntimeProvider = 'groq' | 'openrouter' | 'ollama' | 'custom';
export type CustomProviderPresetId = 'nvidia_nim' | 'github_models' | 'deepseek_direct' | 'custom';

export interface OllamaModelInfo {
  id: string;
  name: string;
  sizeBytes?: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
}

export interface OllamaStatus {
  ok: boolean;
  baseUrl: string;
  isRemote?: boolean;
  models: OllamaModelInfo[];
  error?: string;
}

export interface WorkspaceTreeEntry {
  relativePath: string;
  name: string;
  sizeBytes: number;
  extension: string;
}

export interface WorkspaceProjectSummary {
  rootPath: string;
  name: string;
  indexedFiles: number;
  skippedFiles: number;
  indexedAt: string;
}

export interface WorkspaceCitation {
  id: string;
  relativePath: string;
  absolutePath: string;
  startLine: number;
  endLine: number;
  snippet: string;
  score?: number;
  sourceType: 'attachment' | 'search';
}

export interface WorkspaceSearchResult {
  rootPath: string;
  totalIndexedFiles: number;
  citations: WorkspaceCitation[];
  contextPreview?: string;
}

export type ArtifactKind = 'markdown' | 'table' | 'diff' | 'code';

export interface ArtifactVersion {
  versionId: string;
  timestamp: string;
  content: string;
  note?: string;
}

export interface WorkspaceArtifact {
  id: string;
  sessionId: string;
  turnId?: string;
  title: string;
  kind: ArtifactKind;
  language?: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  versions: ArtifactVersion[];
}

export type ProviderStatusType =
  | 'not_configured'
  | 'login_required'
  | 'authenticated'
  | 'ready'
  | 'sending'
  | 'awaiting_response'
  | 'rate_limited'
  | 'manual_intervention_required'
  | 'error'
  | 'disabled';

export interface ProviderState {
  id: ProviderId;
  name: string;
  enabled: boolean;
  status: ProviderStatusType;
  quotaProtected: boolean;
  lastMessage?: string;
}

export interface DecisionTask {
  id: string;
  title: string;
  files: string[];
  testCommand?: string;
  description: string;
}

export interface DecisionPacket {
  version: '1.0';
  title: string;
  summary: string;
  decisions: string[];
  tasks: DecisionTask[];
  criteria: string[];
  unresolvedRisks: string[];
  consensusTimestamp?: string;
  approvedByUser?: boolean;
  approvalSignature?: string;
  approvedWorkspace?: string;
  rawText?: string;
}

export interface ConsensusTurn {
  turnNumber: number;
  providerId: ProviderId;
  role: string;
  prompt: string;
  response: string;
  timestamp: string;
  durationMs: number;
  status: 'pending' | 'success' | 'error' | 'skipped';
  error?: string;
}

export interface ExecutionEvidence {
  success: boolean;
  exitCode: number;
  stdoutTail: string;
  stderrTail: string;
  changedFiles: string[];
  diffStat: string;
  durationMs: number;
  fullLogPath: string;
  cancelled?: boolean;
  timedOut?: boolean;
  blockedReason?: string;
}

// ----------------------------------------------------------------------------
// Milestone 5: Structured Review & Closed-Loop Types
// ----------------------------------------------------------------------------

export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type ReviewVerdictType = 'PASS' | 'REVISION_REQUIRED' | 'BLOCKED';

export interface ReviewFinding {
  id: string;
  severity: FindingSeverity;
  description: string;
  evidenceReferences: string[];
  reproducible: boolean;
  recommendedAction: string;
}

export interface StructuredReview {
  schemaVersion: '1.0';
  providerId: ProviderId;
  role: string;
  verdict: ReviewVerdictType;
  summary: string;
  findings: ReviewFinding[];
  evidenceReferences: string[];
  requiredCorrections: string[];
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  confidence: number; // 0.0 to 1.0
  missingEvidence: string[];
  timestamp: string;
  rawText?: string;
}

export interface ReviewConsensus {
  verdict: ReviewVerdictType;
  summary: string;
  quorumReached: boolean;
  participatingProviders: ProviderId[];
  failedProviders: ProviderId[];
  individualReviews: StructuredReview[];
  findings: ReviewFinding[];
  requiredCorrections: string[];
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  rationale: string;
  timestamp: string;
}

export interface CorrectionProposal {
  iteration: number;
  linkedFindingIds: string[];
  explanation: string;
  expectedVerification: string;
  originalPacketFingerprint: string;
  proposedPacket: DecisionPacket;
  requiresUserApproval: boolean;
  approved: boolean;
  approvalSignature?: string;
}

export interface CollectedEvidence {
  runId: string;
  iteration: number; // 0 = initial execution, 1..3 = corrections
  packetFingerprint: string;
  cliInfo: {
    name: string;
    version: string;
    executablePath: string;
  };
  startTime: string;
  endTime: string;
  durationMs: number;
  exitCode: number;
  success: boolean;
  timedOut: boolean;
  cancelled: boolean;
  stdoutTail: string;
  stderrTail: string;
  preGitStatus: string[];
  postGitStatus: string[];
  changedFiles: string[];
  diffStat: string;
  testCommand?: string;
  testOutput?: string;
  testPassed?: boolean;
  fullLogPath: string;
  missingEvidence: string[];
}

export interface IterationRecord {
  iteration: number;
  evidence: CollectedEvidence;
  consensus: ReviewConsensus;
  correctionProposal?: CorrectionProposal;
  durationMs: number;
}

export interface LoopRunReport {
  runId: string;
  workspace: string;
  startTime: string;
  endTime: string;
  totalDurationMs: number;
  finalStage: PipelineStage;
  outcome: 'PASS' | 'BLOCKED' | 'REVISION_LIMIT_REACHED' | 'FAILED' | 'CANCELLED';
  initialPacketFingerprint: string;
  totalIterations: number;
  iterations: IterationRecord[];
  unresolvedFindings: ReviewFinding[];
  finalDecisionPacket: DecisionPacket | null;
  persistedReportPath: string;
}

export interface ReviewVerdict {
  approved: boolean;
  summary: string;
  defects: string[];
  correctiveActions: string[];
  rawText: string;
}

export interface OrchestratorSessionState {
  stage: PipelineStage;
  running: boolean;
  paused: boolean;
  idea: string;
  workspace: string;
  startingProvider?: ProviderId;
  selectedProviders: Record<ProviderId, boolean>;
  providerStates: Record<ProviderId, ProviderState>;
  decisionPacket: DecisionPacket | null;
  consensusTurns: ConsensusTurn[];
  evidence: ExecutionEvidence | null;
  reviewVerdict: ReviewVerdict | null;
  reviewIteration: number; // Current iteration (0 = initial, 1..3 = corrections)
  maxRetries: number; // Max correction iterations (default: 3)
  cliTool: {
    name: string;
    version: string;
    available: boolean;
  };
  // Milestone 5 extensions
  runId: string | null;
  collectedEvidence: CollectedEvidence | null;
  reviewConsensus: ReviewConsensus | null;
  correctionProposal: CorrectionProposal | null;
  iterationHistory: IterationRecord[];
  finalReportPath: string | null;
  showcaseMode?: boolean;
  languageMode?: 'en' | 'bn' | 'bilingual';
}

export interface AppMetadata {
  name: string;
  version: string;
  electronVersion: string;
  nodeVersion: string;
  platform: string;
  arch: string;
}

// Minimal, typed IPC Contract exposed via contextBridge
export type ConsensusDepthMode = 'fast' | 'deep';

export interface ModelContribution {
  providerId: ProviderId;
  name: string;
  response: string;
  score?: number;
  critique?: string;
  finishReason?: string;
  completionOutcome?: CompletionOutcome;
  latencyMs: number;
}

export type CompletionOutcome =
  | 'completed'
  | 'output_limit'
  | 'interrupted'
  | 'stopped'
  | 'timeout'
  | 'error';

export type ResponseLengthMode = 'standard' | 'long';

export type MemoryScope = 'global' | 'project';
export type MemoryVisibility = 'local_only' | 'all_routes';
export type MemorySourceType = 'manual' | 'turn' | 'citation' | 'artifact';

export interface SavedMemoryItem {
  id: string;
  title: string;
  content: string;
  scope: MemoryScope;
  projectPath?: string;
  visibility: MemoryVisibility;
  enabled: boolean;
  pinned?: boolean;
  tags?: string[];
  sourceType: MemorySourceType;
  sourceSessionId?: string;
  sourceTurnId?: string;
  sourcePath?: string;
  sourceStartLine?: number;
  sourceEndLine?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomInstructions {
  enabled: boolean;
  aboutUser: string;
  responseStyle: string;
  visibility: MemoryVisibility;
}

export interface MemoryMatchPreview {
  id: string;
  title: string;
  scope: MemoryScope;
  visibility: MemoryVisibility;
  pinned?: boolean;
}

export interface MemoryStateSnapshot {
  schemaVersion: number;
  customInstructions: CustomInstructions;
  memories: SavedMemoryItem[];
}

export interface WorkspaceContextPreviewResult extends WorkspaceSearchResult {
  excludedPaths?: string[];
  usedMemories?: MemoryMatchPreview[];
  customInstructionsActive?: boolean;
  customInstructionsVisibility?: MemoryVisibility;
  memoryEnabled?: boolean;
  destinationSummary?: string;
  isExternalDestination?: boolean;
  fallbackDestinations?: string[];
  historyTurnsIncluded?: number;
  containsLocalOnlyContext?: boolean;
  sessionProjectPath?: string;
  projectMismatch?: boolean;
  previewFingerprint?: string;
}

export interface CouncilTurn {
  id: string;
  runId?: string;
  sessionId?: string;
  engine?: OmniEngine;
  routingPolicy?: RoutingPolicy;
  resolvedModelLabel?: string;
  resolvedProvider?: RuntimeProvider;
  timestamp: string;
  userPrompt: string;
  depthMode: ConsensusDepthMode;
  leadModel: ProviderId;
  masterAnswer: string;
  consensusScore: number;
  quorum: string;
  contributions: ModelContribution[];
  citations?: WorkspaceCitation[];
  attachments?: string[];
  contextPreview?: string;
  reviewerDiff?: string[];
  uncertainties?: string[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  estimatedCostUsd?: number;
  latencyMs?: number;
  reviewOfTurnId?: string;
  continuationOfTurnId?: string;
  responseLength?: ResponseLengthMode;
  effectiveMaxTokens?: number;
  finishReason?: string;
  completionOutcome?: CompletionOutcome;
  projectPath?: string;
  usedMemories?: MemoryMatchPreview[];
  containsLocalOnlyContext?: boolean;
  status: 'generating' | 'critiquing' | 'synthesizing' | 'completed' | 'stopped' | 'cancelled' | 'error';
  error?: string;
}

export interface UniversalChatSession {
  id: string;
  title: string;
  projectPath?: string;
  createdAt: string;
  updatedAt: string;
  turns: CouncilTurn[];
}

export interface BillingStatus {
  isSubscribed: boolean;
  tier: 'free' | 'council_pro';
  planName: string;
  renewsAt?: string;
  cancelAtPeriodEnd?: boolean;
  stripeCustomerId?: string;
  creditsRemaining?: number;
}

export interface SecretStorageStatus {
  persistent: boolean;
  backend: string;
  warning?: string;
}

export interface UniversalAppSettings {
  developerMode: boolean;
  theme: 'system' | 'dark' | 'light' | 'midnight' | 'matrix';
  defaultDepthMode: ConsensusDepthMode;
  defaultLeadModel: ProviderId;
  language: 'en' | 'bn' | 'bilingual';
  routingPolicy?: RoutingPolicy;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  customProviderPreset?: CustomProviderPresetId;
  customBaseUrl?: string;
  customModelId?: string;
  customIsPaid?: boolean;
  monthlyCloudCapUsd?: number;
  monthlyCloudSpendUsd?: number;
  monthlyCloudUsageMonth?: string;
  onboardingCompleted?: boolean;
  projectWorkspace?: string;
  memoryEnabled?: boolean;
  customInstructions?: CustomInstructions;
  groqApiKey?: string;
  openrouterApiKey?: string;
  customApiKey?: string;
  groqApiKeyConfigured?: boolean;
  openrouterApiKeyConfigured?: boolean;
  customApiKeyConfigured?: boolean;
  groqApiKeyMask?: string;
  openrouterApiKeyMask?: string;
  customApiKeyMask?: string;
  secretStorageStatus?: SecretStorageStatus;
  googleUser?: {
    name: string;
    email: string;
    avatarUrl?: string;
  } | null;
  billingStatus?: BillingStatus;
}

export interface ProviderTestResult {
  ok: boolean;
  provider: RuntimeProvider;
  models: string[];
  error?: string;
  code?: string;
}

export interface ModelAvailabilityInfo {
  key: string;
  name: string;
  provider: RuntimeProvider;
  modelId: string;
  tier: 'free' | 'pro';
  available: boolean | null;
  reason?: string;
}

export interface OmniQueryParams {
  queryId?: string;
  sessionId?: string;
  engine: OmniEngine;
  prompt: string;
  routingPolicy?: RoutingPolicy;
  responseLength?: ResponseLengthMode;
  continueFromTurnId?: string;
  disableMemory?: boolean;
  previewFingerprint?: string;
  allowUnreviewedFallback?: boolean;
  attachments?: string[];
  includeProjectSearch?: boolean;
  workspacePath?: string;
  reviewAnswerText?: string;
  reviewOfTurnId?: string;
  temperature?: number;
  maxTokens?: number;
  depthMode?: ConsensusDepthMode;
  leadModel?: ProviderId | string;
  selectedModels?: Array<ProviderId | string>;
}

export interface QueryStreamEvent {
  queryId: string;
  sessionId?: string;
  runId?: string;
  phase: 'fanout' | 'critique' | 'synthesis' | 'done' | 'error' | 'delta' | 'citations';
  memberKey?: string;
  memberName?: string;
  text?: string;
  citations?: WorkspaceCitation[];
  finishReason?: string;
  completionOutcome?: CompletionOutcome;
  ok?: boolean;
}

export interface OmniQueryResult {
  ok: boolean;
  response?: string;
  error?: string;
  code?: string;
  cancelled?: boolean;
  queryId?: string;
  sessionId?: string;
  resolvedModelLabel?: string;
  resolvedProvider?: RuntimeProvider;
  routingPolicy?: RoutingPolicy;
  responseLength?: ResponseLengthMode;
  effectiveMaxTokens?: number;
  finishReason?: string;
  completionOutcome?: CompletionOutcome;
  continuationOfTurnId?: string;
  latencyMs?: number;
  quorum?: string;
  consensusScore?: number;
  contributions?: ModelContribution[];
  citations?: WorkspaceCitation[];
  contextPreview?: string;
  reviewerDiff?: string[];
  uncertainties?: string[];
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  estimatedCostUsd?: number;
  usedMemories?: MemoryMatchPreview[];
  containsLocalOnlyContext?: boolean;
  previewStale?: boolean;
  degraded?: boolean;
}

export interface IElectronAPI {
  getAppMetadata: () => Promise<AppMetadata>;
  getSessionState: () => Promise<OrchestratorSessionState>;
  checkCliStatus: () => Promise<{ name: string; version: string; available: boolean }>;
  selectWorkspaceDirectory: () => Promise<string | null>;
  startPipeline: (params: {
    idea: string;
    workspace: string;
    providers: Record<ProviderId, boolean>;
    startingProvider?: ProviderId;
    maxRetries?: number;
    language?: 'en' | 'bn' | 'bilingual';
  }) => Promise<{ ok: boolean; error?: string }>;
  stopPipeline: () => Promise<{ ok: boolean }>;
  pausePipeline: () => Promise<{ ok: boolean }>;
  resumePipeline: () => Promise<{ ok: boolean }>;
  onStateChange: (callback: (state: OrchestratorSessionState) => void) => () => void;
  onLogChunk: (callback: (chunk: string) => void) => () => void;
  approveDecisionPacket: () => Promise<{ ok: boolean }>;
  rejectDecisionPacket: () => Promise<{ ok: boolean }>;
  runApprovedExecution: () => Promise<{ ok: boolean; evidence?: ExecutionEvidence; error?: string }>;
  cancelExecution: () => Promise<{ ok: boolean }>;
  // Milestone 5: Autonomous Closed-Loop Review & Self-Correction
  startAutonomousLoop: (params?: { maxIterations?: number }) => Promise<{ ok: boolean; error?: string }>;
  approveCorrection: () => Promise<{ ok: boolean; error?: string }>;
  rejectCorrection: () => Promise<{ ok: boolean }>;
  openProviderLogin: (providerId: ProviderId) => Promise<boolean>;
  checkProviderStatus: (providerId: ProviderId) => Promise<ProviderState>;
  clearProviderSession: (providerId: ProviderId) => Promise<boolean>;
  sendProviderPrompt: (
    providerId: ProviderId,
    prompt: string
  ) => Promise<{ ok: boolean; response?: string; error?: string }>;
  onProviderStatusChanged: (callback: (state: ProviderState) => void) => () => void;
  toggleShowcaseMode?: (enabled?: boolean) => Promise<boolean>;
  isShowcaseMode?: () => Promise<boolean>;
  getAntigravityBridgeStatus?: () => Promise<any>;
  sendAntigravityCommand?: (command: string) => Promise<{ ok: boolean; error?: string }>;
  fastCastCouncil?: (
    prompt: string,
    targets?: ProviderId[]
  ) => Promise<{
    ok: boolean;
    results?: Record<ProviderId, { ok: boolean; response?: string; error?: string; latencyMs: number }>;
    error?: string;
  }>;
  councilRunQuery?: (params: {
    sessionId: string;
    prompt: string;
    depthMode?: ConsensusDepthMode;
    leadModel?: ProviderId | string;
    selectedModels?: Array<ProviderId | string>;
  }) => Promise<{ ok: boolean; turn?: CouncilTurn; error?: string }>;
  sessionList?: () => Promise<Array<{ id: string; title: string; projectPath?: string; createdAt: string; updatedAt: string; turnCount: number }>>;
  sessionGet?: (id: string) => Promise<UniversalChatSession | null>;
  sessionCreate?: (title?: string, projectPath?: string) => Promise<UniversalChatSession>;
  sessionDelete?: (id: string) => Promise<boolean>;
  sessionRename?: (id: string, newTitle: string) => Promise<boolean>;
  sessionLinkProject?: (id: string, projectPath: string | null) => Promise<UniversalChatSession | null>;
  memoryList?: () => Promise<MemoryStateSnapshot>;
  memorySave?: (input: {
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
  }) => Promise<{ ok: boolean; item?: SavedMemoryItem; error?: string }>;
  memoryToggle?: (params: {
    id: string;
    enabled?: boolean;
    pinned?: boolean;
    visibility?: MemoryVisibility;
  }) => Promise<{ ok: boolean; item?: SavedMemoryItem; error?: string }>;
  memoryDelete?: (id: string) => Promise<{ ok: boolean }>;
  memorySaveInstructions?: (instructions: CustomInstructions) => Promise<CustomInstructions>;
  memoryRelinkProject?: (oldProjectPath: string, newProjectPath: string) => Promise<{ ok: boolean; updatedCount: number }>;
  memoryExportPack?: () => Promise<{ ok: boolean; filePath?: string; canceled?: boolean; error?: string }>;
  memoryImportPack?: (options?: {
    visibilityMode?: 'preserve' | 'force_local_only';
  }) => Promise<{
    ok: boolean;
    importedCount?: number;
    skippedCount?: number;
    canceled?: boolean;
    error?: string;
  }>;
  settingsGet?: () => Promise<UniversalAppSettings>;
  settingsSet?: (settings: Partial<UniversalAppSettings>) => Promise<UniversalAppSettings>;
  settingsTestProvider?: (provider: RuntimeProvider, apiKey?: string, baseUrl?: string, modelId?: string) => Promise<ProviderTestResult>;
  modelsGetAvailability?: (keys?: { groqKey?: string; openrouterKey?: string; ollamaBaseUrl?: string; customApiKey?: string; customBaseUrl?: string; customModelId?: string }) => Promise<ModelAvailabilityInfo[]>;
  ollamaCheckStatus?: (baseUrl?: string) => Promise<OllamaStatus>;
  ollamaPullModel?: (modelName: string, baseUrl?: string) => Promise<{ ok: boolean; model?: string; status?: string; error?: string }>;
  workspaceGetProject?: () => Promise<WorkspaceProjectSummary | null>;
  workspaceOpenProject?: () => Promise<WorkspaceProjectSummary | null>;
  workspaceSetProject?: (dirPath: string | null) => Promise<WorkspaceProjectSummary | null>;
  workspaceListFiles?: (filter?: string) => Promise<WorkspaceTreeEntry[]>;
  workspaceSelectAttachments?: () => Promise<string[]>;
  workspaceSearch?: (query: string, limit?: number) => Promise<WorkspaceSearchResult>;
  workspacePreviewContext?: (params: {
    query: string;
    sessionId?: string;
    engine?: OmniEngine;
    routingPolicy?: RoutingPolicy;
    responseLength?: ResponseLengthMode;
    disableMemory?: boolean;
    continueFromTurnId?: string;
    attachments?: string[];
    includeProjectSearch?: boolean;
  }) => Promise<WorkspaceContextPreviewResult>;
  workspaceReadFileSnippet?: (
    relativePath: string,
    startLine?: number,
    endLine?: number
  ) => Promise<{
    ok: boolean;
    content?: string;
    relativePath?: string;
    startLine?: number;
    endLine?: number;
    totalLines?: number;
    error?: string;
  }>;
  artifactList?: (sessionId: string) => Promise<WorkspaceArtifact[]>;
  artifactSave?: (input: {
    id?: string;
    sessionId: string;
    turnId?: string;
    title: string;
    kind: ArtifactKind;
    language?: string;
    content: string;
    note?: string;
  }) => Promise<WorkspaceArtifact>;
  artifactDelete?: (sessionId: string, artifactId: string) => Promise<boolean>;
  artifactExport?: (sessionId: string, artifactId: string) => Promise<{
    ok: boolean;
    filePath?: string;
    canceled?: boolean;
    error?: string;
  }>;
  councilReviewAnswer?: (params: {
    queryId?: string;
    sessionId: string;
    turnId: string;
    routingPolicy?: RoutingPolicy;
    reviewerModel?: string;
    previewFingerprint?: string;
  }) => Promise<OmniQueryResult>;
  billingGetStatus?: () => Promise<BillingStatus>;
  billingCreateCheckoutSession?: (plan?: 'monthly' | 'credits') => Promise<{ ok: boolean; url?: string; error?: string }>;
  billingOpenPortal?: () => Promise<{ ok: boolean; url?: string; error?: string }>;
  billingVerifyLicense?: (licenseKey: string) => Promise<{ ok: boolean; status?: BillingStatus; error?: string }>;
  omniRunQuery?: (params: OmniQueryParams) => Promise<OmniQueryResult>;
  abortQuery?: (queryId: string) => Promise<{ ok: boolean }>;
  onQueryEvent?: (callback: (event: QueryStreamEvent) => void) => () => void;
  onCouncilTurnUpdate?: (callback: (turn: CouncilTurn) => void) => () => void;
}
