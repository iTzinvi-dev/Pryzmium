import { Type } from '@google/genai';
import { z } from 'zod';
import type { OrchestrationDecision } from '../server/orchestrator/nonLlmRouter.ts';
import type { ConnectorId } from '../lib/tools/index.ts';
import { HarnessContext } from './kernel.ts';
import { getOrCreateSessionLog } from './session.ts';
import { ToolRegistry } from './tools.ts';
import type { HarnessTool, ModelInvoker } from './types.ts';

export function registerSubagentTool(params: {
  ctx: HarnessContext;
  registry: ToolRegistry;
  invokeModel: ModelInvoker;
  runNested: (input: {
    task: string;
    parentSessionId: string;
    requestedModelId: string;
    decision: OrchestrationDecision;
    uid: string;
    googleAccessToken?: string | null;
    connectedProviders: ConnectorId[];
    role: 'explore' | 'worker' | 'verifier';
  }) => Promise<{ reply: string; tokensUsed: number }>;
}): void {
  const tool: HarnessTool = {
    name: 'delegate_task',
    description:
      'Delegate a focused subtask to a child agent with an isolated scratch context. Use for research, review, or a self-contained implementation slice.',
    risk: 'read',
    connector: 'harness',
    timeoutMs: 45_000,
    parallelSafe: false,
    zodSchema: z.object({
      task: z.string().min(8).max(4000),
      context: z.string().max(4000).optional(),
      role: z.enum(['explore', 'worker', 'verifier']).optional()
    }),
    declaration: {
      name: 'delegate_task',
      description:
        'Run a child agent on a focused subtask. Use role explore for read-only investigation, worker for implementation, or verifier for an independent check.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          task: { type: Type.STRING, description: 'The delegated task.' },
          context: { type: Type.STRING, description: 'Optional extra context for the child agent.' },
          role: { type: Type.STRING, description: 'explore, worker, or verifier.' }
        },
        required: ['task']
      }
    },
    summarizeArgs: (args) => `role=${String(args.role || 'worker')} task=${String(args.task || '').slice(0, 48)}`,
    execute: async (args, toolCtx) => {
      if (!toolCtx.allowSubagents) {
        return {
          ok: false,
          error: 'Nested subagents are disabled for this turn.',
          auditSummary: 'Subagent delegation blocked'
        };
      }

      const task = String(args.task || '');
      const extra = typeof args.context === 'string' ? args.context : '';
      const role =
        args.role === 'explore' || args.role === 'verifier' || args.role === 'worker' ? args.role : 'worker';
      const nested = await params.runNested({
        task: extra ? `${task}\n\nContext:\n${extra}` : task,
        parentSessionId: toolCtx.sessionId,
        requestedModelId: toolCtx.requestedModelId,
        decision: toolCtx.decision,
        uid: toolCtx.uid,
        googleAccessToken: toolCtx.googleAccessToken,
        connectedProviders: toolCtx.connectedProviders,
        role
      });

      getOrCreateSessionLog(toolCtx.sessionId).append('subagent/result', {
        task: task.slice(0, 180),
        reply: nested.reply.slice(0, 2000)
      });

      return {
        ok: true,
        data: {
          reply: nested.reply.slice(0, 6000),
          tokensUsed: nested.tokensUsed
        },
        auditSummary: `Delegated subtask (${nested.tokensUsed} tokens)`
      };
    }
  };

  params.registry.register(tool);
}
