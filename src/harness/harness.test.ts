import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { compactHarnessMessages, pruneToolResult } from './compaction.ts';
import { HarnessContext } from './kernel.ts';
import { mountDefaultPlugins } from './plugins.ts';
import { runHarnessTurn } from './runtime.ts';
import { resetScratchWorkspace, writeScratchFile, readScratchFile } from './scratch.ts';
import { resetSessionLog } from './session.ts';
import { resetSessionState } from './state.ts';
import { executeToolCall, wrapUntrustedToolResult } from './tools.ts';
import type { HarnessToolContext, ModelInvoker } from './types.ts';
import type { OrchestrationDecision } from '../server/orchestrator/nonLlmRouter.ts';

process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

const fakeDecision = {
  domain: 'fast_chat',
  confidence: 1,
  needsSearchGrounding: false,
  needsUrlContext: [],
  requiresHitlConfirmation: false,
  complexityScore: 0.1,
  selectedRoute: {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    label: 'test',
    isFreeTier: true,
    timeoutMs: 30_000
  },
  candidateRoutes: [],
  routingLatencyMs: 1,
  classifierEngine: 'heuristic'
} as OrchestrationDecision;

function toolContext(sessionId: string): HarnessToolContext {
  return {
    uid: 'usr_harness_test',
    googleAccessToken: null,
    connectedProviders: ['system', 'search', 'maps', 'notes'],
    sessionId,
    allowSubagents: false,
    requestedModelId: 'pryzmium/orchestrator-auto',
    decision: fakeDecision
  };
}

test('plugin kernel mounts injected services and unwinds effects', async () => {
  const ctx = new HarnessContext('test');
  await ctx.plugin({
    name: 'alpha',
    apply(inner) {
      inner.provide('alpha', 7);
    }
  });
  await ctx.plugin({
    name: 'beta',
    inject: ['alpha'],
    apply(inner) {
      inner.provide('beta', inner.get<number>('alpha') + 1);
    }
  });
  assert.equal(ctx.get<number>('beta'), 8);
  await ctx.dispose();
  assert.equal(ctx.has('alpha'), false);
});

test('todo_write persists a whole-list snapshot and skill loads catalog instructions', async () => {
  const sessionId = 'usr_harness_test:todo';
  resetSessionLog(sessionId);
  resetSessionState(sessionId);
  const ctx = new HarnessContext('todo-test');
  const registry = await mountDefaultPlugins(ctx, ['system']);

  const todoResult = await executeToolCall({
    ctx,
    registry,
    toolName: 'todo_write',
    rawArgs: {
      todos: [
        { content: 'Draft the API', status: 'in_progress' },
        { content: 'Add tests', status: 'pending' }
      ]
    },
    toolContext: toolContext(sessionId)
  });
  assert.equal(todoResult.ok, true);

  const skillResult = await executeToolCall({
    ctx,
    registry,
    toolName: 'skill',
    rawArgs: { name: 'coding' },
    toolContext: toolContext(sessionId)
  });
  assert.equal(skillResult.ok, true);
  assert.match(JSON.stringify(skillResult.result?.data), /complete, runnable code/);
  await ctx.dispose();
});

test('write tools pause for human confirmation before execution', async () => {
  const ctx = new HarnessContext('hitl-test');
  const registry = await mountDefaultPlugins(ctx, ['system', 'gmail']);
  const paused = await executeToolCall({
    ctx,
    registry,
    toolName: 'gmail_send_email',
    rawArgs: {
      to: 'alex@example.com',
      subject: 'Status',
      body: 'Hello'
    },
    toolContext: toolContext('usr_harness_test:hitl')
  });
  assert.equal(paused.paused, true);
  assert.equal(paused.pauseTool?.name, 'gmail_send_email');
  await ctx.dispose();
});

test('scratch workspace rejects path escape and stores session files', () => {
  const sessionId = 'usr_harness_test:scratch';
  resetScratchWorkspace(sessionId);
  writeScratchFile(sessionId, 'src/app.ts', 'export const n = 1;\n');
  assert.equal(readScratchFile(sessionId, 'src/app.ts').content.includes('export const n'), true);
  assert.throws(() => writeScratchFile(sessionId, '../secret.txt', 'nope'));
});

test('tool results are wrapped as untrusted data and pruned when oversized', () => {
  const wrapped = wrapUntrustedToolResult('notes_list', { count: 1 });
  assert.match(wrapped, /<untrusted_tool_data tool="notes_list">/);
  const pruned = pruneToolResult('x'.repeat(5000), 100);
  assert.equal(pruned.includes('pruned for context safety'), true);
  const compacted = compactHarnessMessages(
    Array.from({ length: 16 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: `Turn ${index} ${'detail '.repeat(80)}`
    }))
  );
  assert.ok(compacted.messages.length < 16);
});

test('harness runtime completes a mocked model turn with todo planning', async () => {
  const invokeModel: ModelInvoker = async (request) => {
    const alreadyPlanned = request.messages.some((message) => message.role === 'tool');
    if (!alreadyPlanned) {
      return {
        text: 'Planning the work.',
        toolCalls: [
          {
            name: 'todo_write',
            args: {
              todos: [{ content: 'Answer the greeting', status: 'in_progress' }]
            }
          }
        ],
        tokensUsed: 12,
        usedModelId: 'pryzmium/orchestrator-auto',
        activeProvider: 'gemini',
        activeModel: 'gemini-4-hydrogen'
      };
    }
    return {
      text: 'Hello from the Pryzmium harness.',
      toolCalls: [],
      tokensUsed: 8,
      usedModelId: 'pryzmium/orchestrator-auto',
      activeProvider: 'gemini',
      activeModel: 'gemini-4-hydrogen'
    };
  };

  const result = await runHarnessTurn({
    uid: 'usr_harness_test',
    requestedModelId: 'pryzmium/orchestrator-auto',
    history: [],
    userMessage: 'Hi, good morning!',
    connectedProviders: ['system', 'search', 'maps', 'notes'],
    chatId: 'chat_harness_runtime',
    invokeModel
  });

  assert.equal(result.reply, 'Hello from the Pryzmium harness.');
  assert.equal(result.toolTraces.some((trace) => trace.toolName === 'todo_write' && trace.status === 'success'), true);
  assert.ok(result.activitySteps.length > 0);
});
