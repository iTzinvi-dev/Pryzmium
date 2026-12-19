import { Type } from '@google/genai';
import { z } from 'zod';
import {
  ALL_TOOLS,
  getToolsForConnectedProviders,
  type AgentTool,
  type ConnectorId
} from '../lib/tools/index.ts';
import { HarnessContext } from './kernel.ts';
import {
  editScratchFile,
  grepScratchFiles,
  listScratchFiles,
  readScratchFile,
  writeScratchFile
} from './scratch.ts';
import { getOrCreateSessionLog } from './session.ts';
import { setSessionPlan, setSessionTodos } from './state.ts';
import { HARNESS_SKILLS, listSkillCatalog, loadSkill } from './skills.ts';
import { ToolRegistry, type ToolPreExecuteDecision } from './tools.ts';
import type { HarnessTool, TodoItem } from './types.ts';
import type { TaskDomain } from '../types/agent.ts';

const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const;

function adaptWorkspaceTool(tool: AgentTool): HarnessTool {
  return {
    name: tool.name,
    description: tool.description,
    risk: tool.risk,
    connector: tool.connector,
    timeoutMs: 12_000,
    parallelSafe: tool.risk === 'read',
    zodSchema: tool.zodSchema,
    declaration: tool.declaration,
    summarizeArgs: tool.summarizeArgs,
    execute: (args, ctx) => tool.execute(args, ctx)
  };
}

function todoPlugin(): { name: string; inject: string[]; apply(ctx: HarnessContext): void } {
  return {
    name: 'todo',
    inject: ['tools'],
    apply(ctx) {
      const registry = ctx.get<ToolRegistry>('tools');
      registry.register({
        name: 'todo_write',
        description: 'Replace the session todo list. Use this to plan multi-step work and mark progress.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: false,
        zodSchema: z.object({
          todos: z
            .array(
              z.object({
                content: z.string().min(1).max(240),
                status: z.enum(TODO_STATUSES)
              })
            )
            .max(20)
        }),
        declaration: {
          name: 'todo_write',
          description: 'Replace the whole session todo list with the provided items.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              todos: {
                type: Type.ARRAY,
                description: 'Complete replacement list of todo items.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    content: { type: Type.STRING, description: 'Short imperative task line.' },
                    status: {
                      type: Type.STRING,
                      description: 'pending, in_progress, or completed.'
                    }
                  },
                  required: ['content', 'status']
                }
              }
            },
            required: ['todos']
          }
        },
        summarizeArgs: (args) => `todos=${Array.isArray(args.todos) ? args.todos.length : 0}`,
        execute: async (args, toolCtx) => {
          const todos = (Array.isArray(args.todos) ? args.todos : []) as TodoItem[];
          const log = getOrCreateSessionLog(toolCtx.sessionId);
          log.append('todo/write', { todos });
          setSessionTodos(toolCtx.sessionId, todos);
          return {
            ok: true,
            data: { todos, count: todos.length },
            auditSummary: `Updated session todo list (${todos.length} items)`
          };
        }
      });
    }
  };
}

function planPlugin(): { name: string; inject: string[]; apply(ctx: HarnessContext): void } {
  return {
    name: 'plan',
    inject: ['tools'],
    apply(ctx) {
      const registry = ctx.get<ToolRegistry>('tools');
      registry.register({
        name: 'exit_plan_mode',
        description: 'Present the finished plan and leave plan mode so execution can begin.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: false,
        zodSchema: z.object({
          summary: z.string().min(8).max(4000)
        }),
        declaration: {
          name: 'exit_plan_mode',
          description: 'Submit the completed plan and exit plan mode.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'The finished plan the user can review.'
              }
            },
            required: ['summary']
          }
        },
        summarizeArgs: (args) => `summary=${String(args.summary || '').slice(0, 60)}`,
        execute: async (args, toolCtx) => {
          const summary = String(args.summary || '');
          const log = getOrCreateSessionLog(toolCtx.sessionId);
          log.append('plan/update', { active: false, summary, approved: true });
          setSessionPlan(toolCtx.sessionId, { active: false, summary, approved: true });
          return {
            ok: true,
            data: { active: false, summary, approved: true },
            auditSummary: 'Exited plan mode with a recorded plan'
          };
        }
      });
    }
  };
}

function skillPlugin(): { name: string; inject: string[]; apply(ctx: HarnessContext): void } {
  return {
    name: 'skill',
    inject: ['tools'],
    apply(ctx) {
      const registry = ctx.get<ToolRegistry>('tools');
      registry.register({
        name: 'skill',
        description: 'Load a named skill with detailed instructions for the current task.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: true,
        zodSchema: z.object({
          name: z.string().min(2).max(40)
        }),
        declaration: {
          name: 'skill',
          description: `Load a skill by name. Catalog:\n${listSkillCatalog()}`,
          parameters: {
            type: Type.OBJECT,
            properties: {
              name: {
                type: Type.STRING,
                description: `Skill name: ${HARNESS_SKILLS.map((skill) => skill.name).join(', ')}`
              }
            },
            required: ['name']
          }
        },
        summarizeArgs: (args) => `name=${String(args.name || '')}`,
        execute: async (args, toolCtx) => {
          const skill = loadSkill(String(args.name || ''));
          if (!skill) {
            return {
              ok: false,
              error: `Unknown skill "${String(args.name || '')}".`,
              auditSummary: 'Skill load failed'
            };
          }
          getOrCreateSessionLog(toolCtx.sessionId).append('skill/load', { name: skill.name });
          return {
            ok: true,
            data: {
              name: skill.name,
              title: skill.title,
              instructions: skill.body
            },
            auditSummary: `Loaded skill ${skill.name}`
          };
        }
      });
    }
  };
}

function scratchPlugin(): { name: string; inject: string[]; apply(ctx: HarnessContext): void } {
  return {
    name: 'scratch-workspace',
    inject: ['tools'],
    apply(ctx) {
      const registry = ctx.get<ToolRegistry>('tools');

      registry.register({
        name: 'scratch_list',
        description: 'List files in the session scratch workspace.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: true,
        zodSchema: z.object({}),
        declaration: {
          name: 'scratch_list',
          description: 'List files currently stored in the session scratch workspace.',
          parameters: { type: Type.OBJECT, properties: {} }
        },
        summarizeArgs: () => 'list',
        execute: async (_args, toolCtx) => {
          const files = listScratchFiles(toolCtx.sessionId).map((file) => ({
            path: file.path,
            chars: file.content.length,
            updatedAtMs: file.updatedAtMs
          }));
          return {
            ok: true,
            data: { count: files.length, files },
            auditSummary: `Listed ${files.length} scratch files`
          };
        }
      });

      registry.register({
        name: 'scratch_read',
        description: 'Read a file from the session scratch workspace.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: true,
        zodSchema: z.object({
          path: z.string().min(1).max(180)
        }),
        declaration: {
          name: 'scratch_read',
          description: 'Read a scratch workspace file by relative path.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative scratch file path.' }
            },
            required: ['path']
          }
        },
        summarizeArgs: (args) => `path=${String(args.path || '')}`,
        execute: async (args, toolCtx) => {
          try {
            const file = readScratchFile(toolCtx.sessionId, String(args.path || ''));
            return {
              ok: true,
              data: file,
              auditSummary: `Read scratch file ${file.path}`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Unable to read scratch file.',
              auditSummary: 'Scratch read failed'
            };
          }
        }
      });

      registry.register({
        name: 'scratch_write',
        description: 'Create or overwrite a file in the session scratch workspace.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: false,
        zodSchema: z.object({
          path: z.string().min(1).max(180),
          content: z.string().max(20_000)
        }),
        declaration: {
          name: 'scratch_write',
          description: 'Write a scratch workspace file. Paths must be relative.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative scratch file path.' },
              content: { type: Type.STRING, description: 'Full file contents.' }
            },
            required: ['path', 'content']
          }
        },
        summarizeArgs: (args) => `path=${String(args.path || '')}`,
        execute: async (args, toolCtx) => {
          try {
            const file = writeScratchFile(
              toolCtx.sessionId,
              String(args.path || ''),
              String(args.content || '')
            );
            return {
              ok: true,
              data: { path: file.path, chars: file.content.length },
              auditSummary: `Wrote scratch file ${file.path}`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Unable to write scratch file.',
              auditSummary: 'Scratch write failed'
            };
          }
        }
      });

      registry.register({
        name: 'scratch_edit',
        description: 'Replace an exact text span inside a scratch workspace file.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: false,
        zodSchema: z.object({
          path: z.string().min(1).max(180),
          oldText: z.string().min(1).max(8000),
          newText: z.string().max(8000)
        }),
        declaration: {
          name: 'scratch_edit',
          description: 'Replace oldText with newText in a scratch workspace file.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative scratch file path.' },
              oldText: { type: Type.STRING, description: 'Exact text to replace.' },
              newText: { type: Type.STRING, description: 'Replacement text.' }
            },
            required: ['path', 'oldText', 'newText']
          }
        },
        summarizeArgs: (args) => `path=${String(args.path || '')}`,
        execute: async (args, toolCtx) => {
          try {
            const file = editScratchFile(
              toolCtx.sessionId,
              String(args.path || ''),
              String(args.oldText || ''),
              String(args.newText || '')
            );
            return {
              ok: true,
              data: { path: file.path, chars: file.content.length },
              auditSummary: `Edited scratch file ${file.path}`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Unable to edit scratch file.',
              auditSummary: 'Scratch edit failed'
            };
          }
        }
      });

      registry.register({
        name: 'scratch_grep',
        description: 'Search scratch workspace files for a text query.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: true,
        zodSchema: z.object({
          query: z.string().min(1).max(160)
        }),
        declaration: {
          name: 'scratch_grep',
          description: 'Search session scratch files for a case-insensitive query.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING, description: 'Text to search for.' }
            },
            required: ['query']
          }
        },
        summarizeArgs: (args) => `query=${String(args.query || '').slice(0, 40)}`,
        execute: async (args, toolCtx) => {
          const hits = grepScratchFiles(toolCtx.sessionId, String(args.query || ''));
          return {
            ok: true,
            data: { count: hits.length, hits },
            auditSummary: `Searched scratch workspace (${hits.length} hits)`
          };
        }
      });
    }
  };
}

function workspacePlugin(connectedProviders: ConnectorId[]): {
  name: string;
  inject: string[];
  apply(ctx: HarnessContext): void;
} {
  return {
    name: 'workspace-tools',
    inject: ['tools'],
    apply(ctx) {
      const registry = ctx.get<ToolRegistry>('tools');
      const tools = getToolsForConnectedProviders(connectedProviders);
      for (const tool of tools) {
        registry.register(adaptWorkspaceTool(tool));
      }
      ctx.provide('workspaceToolCount', tools.length);
    }
  };
}

function hitlPlugin(): { name: string; apply(ctx: HarnessContext): void } {
  return {
    name: 'hitl',
    apply(ctx) {
      ctx.on('tools/pre-execute', (decision, next, tool) => {
        const current = decision as ToolPreExecuteDecision;
        const harnessTool = tool as HarnessTool;
        if (harnessTool.risk === 'write' || harnessTool.risk === 'destructive') {
          return {
            kind: 'pause',
            reason: 'Write and destructive tools require human confirmation.',
            pause: { tool: harnessTool, args: {} }
          } satisfies ToolPreExecuteDecision;
        }
        return typeof next === 'function' ? next(current) : current;
      });
    }
  };
}

function guardPlugin(): { name: string; apply(ctx: HarnessContext): void } {
  return {
    name: 'guard',
    apply(ctx) {
      ctx.on('tools/post-execute', (result, next) => {
        if (typeof next === 'function') {
          return next(result);
        }
        return result;
      });
    }
  };
}

export function selectHarnessTools(params: {
  registry: ToolRegistry;
  domain: TaskDomain;
  connectedProviders: ConnectorId[];
  allowSubagents: boolean;
}): HarnessTool[] {
  const connected = new Set<ConnectorId>(['system', ...params.connectedProviders]);
  return params.registry.list().filter((tool) => {
    if (tool.name === 'delegate_task' && !params.allowSubagents) return false;
    if (tool.connector === 'harness') return true;
    if (!connected.has(tool.connector)) return false;
    if (params.domain === 'coding_backend' || params.domain === 'ui_design_frontend') {
      return tool.connector === 'system' || tool.connector === 'search' || tool.connector === 'maps';
    }
    if (params.domain === 'fast_chat') {
      return tool.connector === 'system' || tool.name === 'skill' || tool.name === 'todo_write';
    }
    return true;
  });
}

export async function mountDefaultPlugins(
  ctx: HarnessContext,
  connectedProviders: ConnectorId[]
): Promise<ToolRegistry> {
  const registry = new ToolRegistry();
  ctx.provide('tools', registry);
  await ctx.plugin(hitlPlugin());
  await ctx.plugin(guardPlugin());
  await ctx.plugin(todoPlugin());
  await ctx.plugin(planPlugin());
  await ctx.plugin(skillPlugin());
  await ctx.plugin(scratchPlugin());
  await ctx.plugin(workspacePlugin(connectedProviders));
  return registry;
}

export function listMountedWorkspaceToolNames(): string[] {
  return ALL_TOOLS.map((tool) => tool.name);
}
