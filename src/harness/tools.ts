import { throwIfAborted } from '../lib/security/abort.ts';
import { HarnessContext } from './kernel.ts';
import { pruneToolResult } from './compaction.ts';
import type { HarnessTool, HarnessToolContext, ToolExecutionResult } from './types.ts';

export interface ToolPreExecuteDecision {
  kind: 'allow' | 'deny' | 'pause';
  reason?: string;
  pause?: {
    tool: HarnessTool;
    args: Record<string, unknown>;
  };
}

export interface ToolPipelineResult {
  ok: boolean;
  paused: boolean;
  toolName: string;
  args: Record<string, unknown>;
  result?: ToolExecutionResult;
  error?: string;
  durationMs: number;
  pauseTool?: HarnessTool;
}

export class ToolRegistry {
  private readonly tools = new Map<string, HarnessTool>();

  register(tool: HarnessTool): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): HarnessTool | undefined {
    return this.tools.get(name);
  }

  list(): HarnessTool[] {
    return [...this.tools.values()];
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export async function executeToolCall(params: {
  ctx: HarnessContext;
  registry: ToolRegistry;
  toolName: string;
  rawArgs: Record<string, unknown>;
  toolContext: HarnessToolContext;
}): Promise<ToolPipelineResult> {
  const started = Date.now();
  throwIfAborted(params.toolContext.abortSignal);
  const tool = params.registry.get(params.toolName);
  if (!tool) {
    return {
      ok: false,
      paused: false,
      toolName: params.toolName,
      args: params.rawArgs,
      error: `Tool "${params.toolName}" is not enabled or its connector is disconnected.`,
      durationMs: Date.now() - started
    };
  }

  const parsed = tool.zodSchema.safeParse(params.rawArgs || {});
  if (!parsed.success) {
    const cleanIssue = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    return {
      ok: false,
      paused: false,
      toolName: tool.name,
      args: params.rawArgs,
      error: `Argument validation failed: ${cleanIssue}`,
      durationMs: Date.now() - started
    };
  }

  const validatedArgs = parsed.data;
  const pre = await params.ctx.waterfall<ToolPreExecuteDecision>(
    'tools/pre-execute',
    { kind: 'allow' },
    tool,
    validatedArgs,
    params.toolContext
  );

  if (pre.kind === 'deny') {
    return {
      ok: false,
      paused: false,
      toolName: tool.name,
      args: validatedArgs,
      error: pre.reason || 'Tool execution was denied by harness policy.',
      durationMs: Date.now() - started
    };
  }

  if (pre.kind === 'pause') {
    return {
      ok: false,
      paused: true,
      toolName: tool.name,
      args: validatedArgs,
      durationMs: Date.now() - started,
      pauseTool: tool
    };
  }

  try {
    const executed = await withTimeout(
      tool.execute(validatedArgs, params.toolContext),
      tool.timeoutMs,
      tool.name
    );
    const post = await params.ctx.waterfall<ToolExecutionResult>(
      'tools/post-execute',
      executed,
      tool,
      validatedArgs,
      params.toolContext
    );
    return {
      ok: post.ok,
      paused: false,
      toolName: tool.name,
      args: validatedArgs,
      result: post,
      error: post.ok ? undefined : post.error,
      durationMs: Date.now() - started
    };
  } catch (error) {
    return {
      ok: false,
      paused: false,
      toolName: tool.name,
      args: validatedArgs,
      error: error instanceof Error ? error.message : 'Tool execution failed.',
      durationMs: Date.now() - started
    };
  }
}

export function wrapUntrustedToolResult(toolName: string, payload: unknown): string {
  const serialized = pruneToolResult(JSON.stringify(payload));
  return `<untrusted_tool_data tool="${toolName}">${serialized}</untrusted_tool_data>`;
}

export async function executeToolBatch(params: {
  ctx: HarnessContext;
  registry: ToolRegistry;
  calls: Array<{ name: string; args: Record<string, unknown> }>;
  toolContext: HarnessToolContext;
  maxParallel: number;
}): Promise<ToolPipelineResult[]> {
  const results: ToolPipelineResult[] = new Array(params.calls.length);
  let cursor = 0;

  const runOne = async (index: number) => {
    const call = params.calls[index];
    results[index] = await executeToolCall({
      ctx: params.ctx,
      registry: params.registry,
      toolName: call.name,
      rawArgs: call.args || {},
      toolContext: params.toolContext
    });
  };

  const workers = Array.from({ length: Math.max(1, params.maxParallel) }, async () => {
    while (cursor < params.calls.length) {
      const index = cursor;
      cursor += 1;
      const tool = params.registry.get(params.calls[index].name);
      if (tool && !tool.parallelSafe) {
        await runOne(index);
        continue;
      }
      await runOne(index);
    }
  });

  const hasUnsafe = params.calls.some((call) => {
    const tool = params.registry.get(call.name);
    return !tool || !tool.parallelSafe || tool.risk !== 'read';
  });

  if (hasUnsafe || params.maxParallel <= 1) {
    for (let i = 0; i < params.calls.length; i += 1) {
      await runOne(i);
      if (results[i]?.paused) {
        return results.filter(Boolean);
      }
    }
    return results;
  }

  await Promise.all(workers);
  return results;
}
