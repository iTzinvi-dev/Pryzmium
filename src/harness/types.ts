import type { FunctionDeclaration } from '@google/genai';
import type { z } from 'zod';
import type { AgentActivityStep, ModelProvider, OrchestratorMeta, TaskDomain } from '../types/agent.ts';
import type { AgentConversationMessage } from '../lib/models/registry.ts';
import type { ConnectorId, RiskLevel, ToolExecutionContext, ToolExecutionResult } from '../lib/tools/index.ts';
import type { OrchestrationDecision } from '../server/orchestrator/nonLlmRouter.ts';

export type { AgentConversationMessage, ConnectorId, RiskLevel, ToolExecutionContext, ToolExecutionResult };

export type TodoStatus = 'pending' | 'in_progress' | 'completed';
export type SubagentRole = 'root' | 'explore' | 'worker' | 'verifier';

export interface TodoItem {
  content: string;
  status: TodoStatus;
}

export interface PlanState {
  active: boolean;
  summary: string;
  approved: boolean;
}

export interface ScratchFile {
  path: string;
  content: string;
  updatedAtMs: number;
}

export interface HarnessTool {
  name: string;
  description: string;
  risk: RiskLevel;
  connector: ConnectorId | 'harness';
  timeoutMs: number;
  parallelSafe: boolean;
  sandboxAutoApprove?: boolean;
  zodSchema: z.ZodType<Record<string, unknown>>;
  declaration: FunctionDeclaration;
  summarizeArgs(args: Record<string, unknown>): string;
  execute(args: Record<string, unknown>, ctx: HarnessToolContext): Promise<ToolExecutionResult>;
}

export interface HarnessToolContext extends ToolExecutionContext {
  sessionId: string;
  allowSubagents: boolean;
  subagentRole: SubagentRole;
  requestedModelId: string;
  decision: OrchestrationDecision;
  onActivity?: (step: AgentActivityStep) => void;
  userMessage?: string;
  generatedImages?: Array<{
    imageId: string;
    prompt: string;
    aspectRatio: string;
    mimeType: string;
    dataUri: string;
  }>;
  generateImageAttempts?: number;
}

export type SessionEventType =
  | 'turn/start'
  | 'turn/end'
  | 'step/start'
  | 'step/end'
  | 'user/message'
  | 'assistant/message'
  | 'tool/call'
  | 'tool/result'
  | 'todo/write'
  | 'plan/update'
  | 'compaction'
  | 'skill/load'
  | 'subagent/result';

export interface SessionEvent {
  seq: number;
  type: SessionEventType;
  ts: number;
  payload: Record<string, unknown>;
}

export interface ModelTurnRequest {
  requestedModelId: string;
  decision: OrchestrationDecision;
  systemInstruction: string;
  messages: AgentConversationMessage[];
  functionDeclarations: FunctionDeclaration[];
  isCodingTask: boolean;
  stepIndex: number;
  onActivity?: (step: AgentActivityStep) => void;
  abortSignal?: AbortSignal;
}

export interface ModelTurnResult {
  text: string;
  thinkingText?: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  tokensUsed: number;
  usedModelId: string;
  activeProvider: ModelProvider;
  activeModel: string;
  compressedTurnsCount?: number;
  compressionSavedChars?: number;
  fallbackNotice?: string;
}

export type ModelInvoker = (request: ModelTurnRequest) => Promise<ModelTurnResult>;

export interface PromptSection {
  id: string;
  order: number;
  content: string;
}

export interface HarnessRuntimeMeta {
  domain: TaskDomain;
  orchestrator: OrchestratorMeta;
}
