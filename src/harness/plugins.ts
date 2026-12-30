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
  deleteScratchFile,
  editScratchFile,
  globWorkspaceFiles,
  grepScratchFiles,
  grepWorkspaceFiles,
  listScratchFiles,
  readScratchFile,
  readWorkspaceFile,
  runWorkspaceBash,
  writeScratchFile
} from './scratch.ts';
import { executeToolCall } from './tools.ts';
import { generateImage } from '../server/image-gen.ts';
import { isImageGenLimitError } from '../server/image-quota.ts';
import { userRequestedMultipleImages } from '../lib/generated-image-store.ts';
import { getOrCreateSessionLog } from './session.ts';
import { getSessionPlan, setSessionPlan, setSessionTodos } from './state.ts';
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
        name: 'enter_plan_mode',
        description: 'Enter plan mode before investigating or designing a non-trivial change.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: false,
        zodSchema: z.object({
          reason: z.string().min(4).max(400).optional()
        }),
        declaration: {
          name: 'enter_plan_mode',
          description: 'Enter plan mode so investigation and design happen before file edits.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              reason: {
                type: Type.STRING,
                description: 'Why plan mode is needed for this request.'
              }
            }
          }
        },
        summarizeArgs: (args) => `reason=${String(args.reason || 'plan').slice(0, 60)}`,
        execute: async (args, toolCtx) => {
          const summary = typeof args.reason === 'string' ? args.reason : 'Plan mode requested';
          const log = getOrCreateSessionLog(toolCtx.sessionId);
          log.append('plan/update', { active: true, summary, approved: false });
          setSessionPlan(toolCtx.sessionId, { active: true, summary, approved: false });
          return {
            ok: true,
            data: { active: true, summary, approved: false },
            auditSummary: 'Entered plan mode'
          };
        }
      });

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
          const files = listScratchFiles(toolCtx.uid).map((file) => ({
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
            const file = readScratchFile(toolCtx.uid, String(args.path || ''));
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
        risk: 'write',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: false,
        sandboxAutoApprove: true,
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
              toolCtx.uid,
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
        risk: 'write',
        connector: 'harness',
        timeoutMs: 2_000,
        parallelSafe: false,
        sandboxAutoApprove: true,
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
              toolCtx.uid,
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
          const hits = grepScratchFiles(toolCtx.uid, String(args.query || ''));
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

function codingPlugin(): { name: string; inject: string[]; apply(ctx: HarnessContext): void } {
  return {
    name: 'coding-tools',
    inject: ['tools'],
    apply(ctx) {
      const registry = ctx.get<ToolRegistry>('tools');

      registry.register({
        name: 'glob',
        description: 'Find workspace files by name or path pattern.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 4_000,
        parallelSafe: true,
        zodSchema: z.object({
          pattern: z.string().min(1).max(180),
          path: z.string().max(180).optional()
        }),
        declaration: {
          name: 'glob',
          description: 'Find files in the coding workspace using a glob pattern such as **/*.ts.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              pattern: { type: Type.STRING, description: 'Glob pattern to match.' },
              path: { type: Type.STRING, description: 'Optional directory prefix.' }
            },
            required: ['pattern']
          }
        },
        summarizeArgs: (args) => `pattern=${String(args.pattern || '')}`,
        execute: async (args, toolCtx) => {
          const files = globWorkspaceFiles(
            toolCtx.uid,
            String(args.pattern || ''),
            typeof args.path === 'string' ? args.path : undefined
          );
          return {
            ok: true,
            data: { count: files.length, files },
            auditSummary: `Glob matched ${files.length} files`
          };
        }
      });

      registry.register({
        name: 'grep',
        description: 'Search workspace file contents.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 4_000,
        parallelSafe: true,
        zodSchema: z.object({
          pattern: z.string().min(1).max(180),
          path: z.string().max(180).optional(),
          glob: z.string().max(180).optional(),
          case_insensitive: z.boolean().optional()
        }),
        declaration: {
          name: 'grep',
          description: 'Search coding workspace files for a regex or text pattern.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              pattern: { type: Type.STRING, description: 'Search pattern.' },
              path: { type: Type.STRING, description: 'Optional file or directory prefix.' },
              glob: { type: Type.STRING, description: 'Optional glob filter.' },
              case_insensitive: { type: Type.BOOLEAN, description: 'Case-insensitive search.' }
            },
            required: ['pattern']
          }
        },
        summarizeArgs: (args) => `pattern=${String(args.pattern || '').slice(0, 40)}`,
        execute: async (args, toolCtx) => {
          const hits = grepWorkspaceFiles({
            sessionId: toolCtx.uid,
            pattern: String(args.pattern || ''),
            path: typeof args.path === 'string' ? args.path : undefined,
            glob: typeof args.glob === 'string' ? args.glob : undefined,
            caseInsensitive: Boolean(args.case_insensitive)
          });
          return {
            ok: true,
            data: { count: hits.length, hits },
            auditSummary: `Grep found ${hits.length} hits`
          };
        }
      });

      registry.register({
        name: 'read',
        description: 'Read a workspace file with line numbers.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 4_000,
        parallelSafe: true,
        zodSchema: z.object({
          path: z.string().min(1).max(180),
          offset: z.number().int().positive().optional(),
          limit: z.number().int().positive().max(400).optional()
        }),
        declaration: {
          name: 'read',
          description: 'Read a coding workspace file. Optional offset and limit are 1-based line numbers.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative file path.' },
              offset: { type: Type.NUMBER, description: '1-based start line.' },
              limit: { type: Type.NUMBER, description: 'Maximum number of lines to return.' }
            },
            required: ['path']
          }
        },
        summarizeArgs: (args) => `path=${String(args.path || '')}`,
        execute: async (args, toolCtx) => {
          try {
            const file = readWorkspaceFile({
              sessionId: toolCtx.uid,
              path: String(args.path || ''),
              offset: typeof args.offset === 'number' ? args.offset : undefined,
              limit: typeof args.limit === 'number' ? args.limit : undefined
            });
            return {
              ok: true,
              data: file,
              auditSummary: `Read ${file.path}:${file.startLine}`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Unable to read workspace file.',
              auditSummary: 'Workspace read failed'
            };
          }
        }
      });

      registry.register({
        name: 'edit',
        description: 'Replace an exact text span in a workspace file.',
        risk: 'write',
        connector: 'harness',
        timeoutMs: 4_000,
        parallelSafe: false,
        sandboxAutoApprove: true,
        zodSchema: z.object({
          path: z.string().min(1).max(180),
          old_string: z.string().min(1).max(8000),
          new_string: z.string().max(8000),
          replace_all: z.boolean().optional()
        }),
        declaration: {
          name: 'edit',
          description: 'Replace old_string with new_string in a coding workspace file.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative file path.' },
              old_string: { type: Type.STRING, description: 'Exact text to replace.' },
              new_string: { type: Type.STRING, description: 'Replacement text.' },
              replace_all: { type: Type.BOOLEAN, description: 'Replace every occurrence.' }
            },
            required: ['path', 'old_string', 'new_string']
          }
        },
        summarizeArgs: (args) => `path=${String(args.path || '')}`,
        execute: async (args, toolCtx) => {
          try {
            const file = editScratchFile(
              toolCtx.uid,
              String(args.path || ''),
              String(args.old_string || ''),
              String(args.new_string || ''),
              Boolean(args.replace_all)
            );
            return {
              ok: true,
              data: { path: file.path, chars: file.content.length },
              auditSummary: `Edited ${file.path}`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Unable to edit workspace file.',
              auditSummary: 'Workspace edit failed'
            };
          }
        }
      });

      registry.register({
        name: 'write',
        description: 'Create or overwrite a workspace file.',
        risk: 'write',
        connector: 'harness',
        timeoutMs: 4_000,
        parallelSafe: false,
        sandboxAutoApprove: true,
        zodSchema: z.object({
          path: z.string().min(1).max(180),
          content: z.string().max(40_000)
        }),
        declaration: {
          name: 'write',
          description: 'Write a coding workspace file. Paths must be relative.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative file path.' },
              content: { type: Type.STRING, description: 'Full file contents.' }
            },
            required: ['path', 'content']
          }
        },
        summarizeArgs: (args) => `path=${String(args.path || '')}`,
        execute: async (args, toolCtx) => {
          try {
            const file = writeScratchFile(
              toolCtx.uid,
              String(args.path || ''),
              String(args.content || '')
            );
            return {
              ok: true,
              data: { path: file.path, chars: file.content.length },
              auditSummary: `Wrote ${file.path}`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Unable to write workspace file.',
              auditSummary: 'Workspace write failed'
            };
          }
        }
      });

      registry.register({
        name: 'bash',
        description: 'Run a bounded verification command in the coding workspace.',
        risk: 'write',
        connector: 'harness',
        timeoutMs: 14_000,
        parallelSafe: false,
        sandboxAutoApprove: true,
        zodSchema: z.object({
          command: z.string().min(1).max(240)
        }),
        declaration: {
          name: 'bash',
          description: 'Run an allowlisted command such as npm test, node --test, node --check, or git diff.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              command: { type: Type.STRING, description: 'Allowlisted command to run in the workspace.' }
            },
            required: ['command']
          }
        },
        summarizeArgs: (args) => `command=${String(args.command || '').slice(0, 60)}`,
        execute: async (args, toolCtx) => {
          try {
            if (toolCtx.subagentRole === 'explore') {
              const command = String(args.command || '');
              if (!/^(git (status|diff|log|show)|ls|pwd|node --check)\b/.test(command)) {
                return {
                  ok: false,
                  error: 'Explore may only run read-only inspection commands.',
                  auditSummary: 'Explore bash blocked'
                };
              }
            }
            const result = await runWorkspaceBash(toolCtx.uid, String(args.command || ''));
            return {
              ok: result.exitCode === 0,
              data: result,
              error: result.exitCode === 0 ? undefined : `Command exited with code ${result.exitCode}`,
              auditSummary: `Ran ${result.command} (exit ${result.exitCode})`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Workspace command failed.',
              auditSummary: 'Workspace command failed'
            };
          }
        }
      });

      registry.register({
        name: 'delete',
        description: 'Delete a workspace file after confirmation.',
        risk: 'destructive',
        connector: 'harness',
        timeoutMs: 4_000,
        parallelSafe: false,
        zodSchema: z.object({
          path: z.string().min(1).max(180)
        }),
        declaration: {
          name: 'delete',
          description: 'Delete a coding workspace file. This requires confirmation.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              path: { type: Type.STRING, description: 'Relative file path.' }
            },
            required: ['path']
          }
        },
        summarizeArgs: (args) => `path=${String(args.path || '')}`,
        execute: async (args, toolCtx) => {
          try {
            const deleted = deleteScratchFile(toolCtx.uid, String(args.path || ''));
            return {
              ok: true,
              data: deleted,
              auditSummary: `Deleted ${deleted.path}`
            };
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : 'Unable to delete workspace file.',
              auditSummary: 'Workspace delete failed'
            };
          }
        }
      });

      registry.register({
        name: 'run_code',
        description: 'Batch independent read, grep, and glob calls in one programmatic step.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 12_000,
        parallelSafe: false,
        zodSchema: z.object({
          calls: z
            .array(
              z.object({
                tool: z.enum(['read', 'grep', 'glob']),
                args: z.record(z.string(), z.unknown())
              })
            )
            .min(1)
            .max(8)
        }),
        declaration: {
          name: 'run_code',
          description:
            'Run independent read, grep, and glob calls together. Use this instead of serial file inspection.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              calls: {
                type: Type.ARRAY,
                description: 'Independent read-only tool calls to execute in parallel.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    tool: { type: Type.STRING, description: 'read, grep, or glob.' },
                    args: { type: Type.OBJECT, description: 'Arguments for the nested tool.' }
                  },
                  required: ['tool', 'args']
                }
              }
            },
            required: ['calls']
          }
        },
        summarizeArgs: (args) => `calls=${Array.isArray(args.calls) ? args.calls.length : 0}`,
        execute: async (args, toolCtx) => {
          const calls = Array.isArray(args.calls) ? args.calls : [];
          const results = await Promise.all(
            calls.map(async (call) => {
              const nested = call as { tool?: string; args?: Record<string, unknown> };
              const executed = await executeToolCall({
                ctx,
                registry,
                toolName: String(nested.tool || ''),
                rawArgs: nested.args || {},
                toolContext: toolCtx
              });
              return {
                tool: nested.tool,
                ok: executed.ok,
                data: executed.result?.data,
                error: executed.error
              };
            })
          );
          return {
            ok: results.every((item) => item.ok),
            data: { results },
            auditSummary: `Batched ${results.length} read-only coding calls`
          };
        }
      });
    }
  };
}

function imagePlugin(): { name: string; inject: string[]; apply(ctx: HarnessContext): void } {
  return {
    name: 'image-generation',
    inject: ['tools'],
    apply(ctx) {
      const registry = ctx.get<ToolRegistry>('tools');
      registry.register({
        name: 'generate_image',
        description:
          'Generate an image from a text prompt. Use this when the user asks to generate, draw, or create a picture.',
        risk: 'read',
        connector: 'harness',
        timeoutMs: 60_000,
        parallelSafe: false,
        zodSchema: z.object({
          prompt: z.string().min(1).max(800),
          aspectRatio: z.enum(['1:1', '16:9', '9:16']).optional(),
          steps: z.number().int().min(1).max(8).optional()
        }),
        declaration: {
          name: 'generate_image',
          description:
            'Generate an image from a text prompt. Call this directly when the user asks to generate, draw, or create an image.',
          parameters: {
            type: Type.OBJECT,
            properties: {
              prompt: {
                type: Type.STRING,
                description: 'Detailed description of the image to generate.'
              },
              aspectRatio: {
                type: Type.STRING,
                description: 'Optional aspect ratio: 1:1, 16:9, or 9:16.'
              },
              steps: {
                type: Type.NUMBER,
                description: 'Optional generation steps from 1 to 8.'
              }
            },
            required: ['prompt']
          }
        },
        summarizeArgs: (args) => `Generate image: ${String(args.prompt || '').slice(0, 80)}`,
        execute: async (args, toolCtx) => {
          const alreadyGenerated = toolCtx.generatedImages?.length || 0;
          const priorAttempts = toolCtx.generateImageAttempts || 0;
          const allowMultiple = userRequestedMultipleImages(toolCtx.userMessage || '');
          if (!allowMultiple && (alreadyGenerated >= 1 || priorAttempts >= 1)) {
            return {
              ok: false,
              error: 'Only one image can be generated per request unless you ask for multiple images.',
              auditSummary: 'Skipped a duplicate generate_image call in the same turn.'
            };
          }
          if (alreadyGenerated >= 4 || priorAttempts >= 4) {
            return {
              ok: false,
              error: 'A maximum of 4 images can be generated in one request.',
              auditSummary: 'Stopped generate_image after the per-request image cap.'
            };
          }
          toolCtx.generateImageAttempts = priorAttempts + 1;
          try {
            const image = await generateImage({
              prompt: args.prompt,
              aspectRatio: args.aspectRatio,
              steps: args.steps,
              abortSignal: toolCtx.abortSignal,
              uid: toolCtx.uid,
              skipCooldown: priorAttempts >= 1
            });
            if (!toolCtx.generatedImages?.some((item) => item.imageId === image.imageId)) {
              toolCtx.generatedImages?.push({
                imageId: image.imageId,
                prompt: image.prompt,
                aspectRatio: image.aspectRatio,
                mimeType: image.mimeType,
                dataUri: image.dataUri
              });
            }
            return {
              ok: true,
              data: {
                imageId: image.imageId,
                prompt: image.prompt,
                aspectRatio: image.aspectRatio,
                mimeType: image.mimeType,
                provider: image.provider,
                note: 'The image is shown to the user. Do not repeat image bytes or data URIs.'
              },
              auditSummary: `Generated an image for "${image.prompt.slice(0, 80)}"`
            };
          } catch (error) {
            if (isImageGenLimitError(error)) {
              return {
                ok: false,
                error: error.message,
                auditSummary: error.message
              };
            }
            throw error;
          }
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
      ctx.on('tools/pre-execute', (decision, next, tool, _args, toolCtx) => {
        const current = decision as ToolPreExecuteDecision;
        const harnessTool = tool as HarnessTool;
        const context = toolCtx as { sessionId?: string } | undefined;
        if (context?.sessionId) {
          const plan = getSessionPlan(context.sessionId);
          if (plan.active && PLAN_BLOCKED_TOOL_NAMES.has(harnessTool.name)) {
            return {
              kind: 'deny',
              reason: 'Plan mode is active. Investigate and call exit_plan_mode before editing files.'
            } satisfies ToolPreExecuteDecision;
          }
        }
        if (harnessTool.sandboxAutoApprove) {
          return typeof next === 'function' ? next(current) : current;
        }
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

const EXPLORE_TOOL_NAMES = new Set([
  'read',
  'grep',
  'glob',
  'bash',
  'run_code',
  'scratch_list',
  'scratch_read',
  'scratch_grep',
  'todo_write',
  'skill'
]);

const VERIFIER_TOOL_NAMES = new Set([
  ...EXPLORE_TOOL_NAMES,
  'todo_write'
]);

const PLAN_BLOCKED_TOOL_NAMES = new Set(['edit', 'write', 'scratch_edit', 'scratch_write', 'delete']);

export function selectHarnessTools(params: {
  registry: ToolRegistry;
  domain: TaskDomain;
  connectedProviders: ConnectorId[];
  allowSubagents: boolean;
  subagentRole?: 'root' | 'explore' | 'worker' | 'verifier';
  planActive?: boolean;
}): HarnessTool[] {
  const connected = new Set<ConnectorId>(['system', ...params.connectedProviders]);
  const role = params.subagentRole || 'root';
  return params.registry.list().filter((tool) => {
    if (tool.name === 'delegate_task' && (!params.allowSubagents || role !== 'root')) return false;
    if (role === 'explore' && !EXPLORE_TOOL_NAMES.has(tool.name) && tool.connector !== 'system' && tool.connector !== 'search') {
      return false;
    }
    if (role === 'verifier' && !VERIFIER_TOOL_NAMES.has(tool.name) && tool.connector !== 'system') {
      return false;
    }
    if (params.planActive && PLAN_BLOCKED_TOOL_NAMES.has(tool.name)) return false;
    if (tool.connector === 'harness') {
      const codingTool = ['glob', 'grep', 'read', 'edit', 'write', 'bash', 'delete', 'run_code', 'scratch_list', 'scratch_read', 'scratch_write', 'scratch_edit', 'scratch_grep'].includes(tool.name);
      if (codingTool && !connected.has('code')) return false;
      return true;
    }
    if (tool.name === 'generate_image') return true;
    if (!connected.has(tool.connector)) return false;
    if (params.domain === 'coding_backend' || params.domain === 'ui_design_frontend') {
      return (
        tool.connector === 'system' ||
        tool.connector === 'search' ||
        tool.connector === 'maps' ||
        tool.connector === 'github'
      );
    }
    if (params.domain === 'fast_chat') {
      return (
        tool.connector === 'system' ||
        tool.name === 'skill' ||
        tool.name === 'todo_write' ||
        tool.name === 'generate_image'
      );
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
    await ctx.plugin(codingPlugin());
    await ctx.plugin(imagePlugin());
    await ctx.plugin(workspacePlugin(connectedProviders));
  return registry;
}

export function listMountedWorkspaceToolNames(): string[] {
  return ALL_TOOLS.map((tool) => tool.name);
}
