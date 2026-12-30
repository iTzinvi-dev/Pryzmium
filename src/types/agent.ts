export type RiskLevel = 'read' | 'write' | 'destructive';
export type ConnectorId =
  | 'system'
  | 'search'
  | 'maps'
  | 'notes'
  | 'code'
  | 'gmail'
  | 'calendar'
  | 'drive'
  | 'docs'
  | 'tasks'
  | 'sheets'
  | 'keep'
  | 'contacts'
  | 'youtube'
  | 'github'
  | 'notion'
  | 'slack'
  | 'outlook';
export type ModelProvider = 'openrouter' | 'groq' | 'xkiro' | 'gemini';
export type CostTier = 'free' | 'low' | 'standard' | 'premium';
export type ThemeMode = 'cream' | 'dark';
export type TaskDomain =
  | 'coding_backend'
  | 'ui_design_frontend'
  | 'deep_reasoning_security'
  | 'writing_editorial'
  | 'workspace_action'
  | 'fast_chat';

export interface OrchestratorMeta {
  domain: TaskDomain;
  provider: ModelProvider | 'pryzm';
  model: string;
  requestedModelId?: string;
  latencyMs: number;
  routingLatencyMs?: number;
  groundedSourcesCount: number;
  needsSearchGrounding?: boolean;
  requiresHitlConfirmation?: boolean;
  compressedTurnsCount?: number;
  compressionSavedChars?: number;
}

export interface GroundingLink {
  title: string;
  uri: string;
  sourceType: 'web' | 'maps';
  snippet?: string;
}

export interface ModelInfo {
  id: string;
  label: string;
  provider: ModelProvider;
  providerModelName: string;
  supportsTools: boolean;
  costTier: CostTier;
  contextWindow: string;
  bestFor: string;
  dailyLimit24h: number;
  remaining24h?: number;
  providerLimit24h?: number;
  providerRemaining24h?: number;
  description: string;
  configuredOnServer: boolean;
  providerStatus?: 'active' | 'downtime';
  isAutoOrchestrator?: boolean;
}

export interface ToolInfo {
  name: string;
  connector: ConnectorId;
  description: string;
  risk: RiskLevel;
  requiredScopes: string[];
}

export interface UserProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  plan: 'free' | 'pro';
  dailyRequestsCount: number;
  dailyTokensUsed: number;
  lastResetDate: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatSessionDoc {
  chatId: string;
  uid: string;
  title: string;
  modelId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AgentActivityPhase =
  | 'routing'
  | 'memory'
  | 'grounding'
  | 'thinking'
  | 'model_call'
  | 'failover'
  | 'tool_call'
  | 'synthesizing'
  | 'completed'
  | 'error';

export type AgentActivityStepStatus = 'running' | 'done' | 'skipped' | 'warning' | 'error';

export interface AgentActivityStep {
  id: string;
  phase: AgentActivityPhase;
  status: AgentActivityStepStatus;
  title: string;
  detail?: string;
  provider?: ModelProvider;
  model?: string;
  thinkingExcerpt?: string;
  durationMs?: number;
  timestampMs: number;
}

export interface AgentActivityRunDoc {
  runId: string;
  uid: string;
  chatId: string;
  messageId?: string;
  status: 'running' | 'completed' | 'error' | 'stopped';
  requestedModelId: string;
  activeModelId?: string;
  steps: AgentActivityStep[];
  thinkingSummary?: string;
  startedAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
}

export interface ChatMessageDoc {
  messageId: string;
  chatId: string;
  uid: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  modelId: string;
  fallbackNotice?: string;
  toolTraceSummary?: string;
  pendingActionId?: string;
  orchestratorMeta?: OrchestratorMeta;
  activitySteps?: AgentActivityStep[];
  thinkingSummary?: string;
  activityRunId?: string;
  generatedImages?: Array<{
    imageId: string;
    prompt: string;
    mimeType: string;
    dataUri: string;
  }>;
  imageGenerationError?: string;
  createdAt?: unknown;
}

export interface PendingActionDoc {
  actionId: string;
  uid: string;
  chatId: string;
  toolName: string;
  risk: 'write' | 'destructive';
  argsPreview: string;
  argsHash: string;
  serverSignature: string;
  warningText: string;
  status: 'pending' | 'executed' | 'rejected' | 'expired';
  expiresAtMs: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogDoc {
  logId: string;
  uid: string;
  chatId: string;
  toolName: string;
  risk: RiskLevel;
  summary: string;
  status: 'success' | 'paused_for_confirm' | 'executed' | 'rejected' | 'error';
  durationMs: number;
  createdAt?: unknown;
}

export interface ToolTraceItem {
  step: number;
  toolName: string;
  risk: RiskLevel;
  argsSummary: string;
  argsJson?: string;
  status: 'success' | 'paused_for_confirm' | 'error';
  durationMs: number;
}
