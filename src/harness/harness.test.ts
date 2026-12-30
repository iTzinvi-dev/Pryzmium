import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { compactHarnessMessages, pruneToolResult } from './compaction.ts';
import { HarnessContext } from './kernel.ts';
import { mountDefaultPlugins } from './plugins.ts';
import { runHarnessTurn } from './runtime.ts';
import fs from 'node:fs';
import path from 'node:path';
import {
  editScratchFile,
  globWorkspaceFiles,
  grepWorkspaceFiles,
  readScratchFile,
  resetScratchWorkspace,
  runWorkspaceBash,
  sessionWorkspaceDir,
  writeScratchFile
} from './scratch.ts';
import { resetSessionLog } from './session.ts';
import { resetSessionState } from './state.ts';
import { executeToolCall, wrapUntrustedToolResult } from './tools.ts';
import { setPollinationsFetcherForTest } from '../server/image-gen.ts';
import { resetDurableStoreForTest } from '../server/durable-store.ts';
import { reserveImageGenerationSlot, resetImageQuotaForTest } from '../server/image-quota.ts';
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
    connectedProviders: ['system', 'search', 'maps', 'notes', 'code'],
    sessionId,
    allowSubagents: false,
    subagentRole: 'root',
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
  assert.match(JSON.stringify(skillResult.result?.data), /smallest coherent change/);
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

test('coding workspace seeds a project and supports glob, grep, unique edit, and allowlisted bash', async () => {
  const uid = 'usr_coding_workspace';
  resetScratchWorkspace(uid);
  const files = globWorkspaceFiles(uid, 'src/**/*.js');
  assert.equal(files.includes('src/sum.js'), true);
  const hits = grepWorkspaceFiles({ sessionId: uid, pattern: 'sum', glob: 'src/*.js' });
  assert.ok(hits.length >= 1);
  writeScratchFile(uid, 'src/redos.js', `${'a'.repeat(40)}!\n`);
  const started = Date.now();
  const unsafeHits = grepWorkspaceFiles({ sessionId: uid, pattern: '(a+)+$' });
  assert.ok(Date.now() - started < 500);
  assert.equal(unsafeHits.length, 0);
  writeScratchFile(uid, 'src/dup.js', 'alpha\nalpha\n');
  assert.throws(() => editScratchFile(uid, 'src/dup.js', 'alpha', 'beta'));
  const edited = editScratchFile(uid, 'src/sum.js', 'return a - b;', 'return a + b;');
  assert.equal(edited.content.includes('return a + b;'), true);
  const testRun = await runWorkspaceBash(uid, 'npm test');
  assert.equal(testRun.exitCode, 0);
  await assert.rejects(() => runWorkspaceBash(uid, 'curl https://example.com'));
  await assert.rejects(() => runWorkspaceBash(uid, 'node -e "console.log(1)"'));
  await assert.rejects(() => runWorkspaceBash(uid, 'python3 -c "print(1)"'));
  await assert.rejects(() => runWorkspaceBash(uid, 'npm run test'));
  writeScratchFile(
    uid,
    'src/escape.test.js',
    'import fs from "node:fs";\nfs.readFileSync("/etc/passwd","utf8");\n'
  );
  const escaped = await runWorkspaceBash(uid, 'node --test src/escape.test.js');
  assert.notEqual(escaped.exitCode, 0);
  assert.match(`${escaped.stdout}\n${escaped.stderr}`, /restricted|EACCES|permission|not permitted|Access to this API/i);
});

test('coding workspace rejects symbolic links', () => {
  const uid = 'usr_coding_symlink';
  resetScratchWorkspace(uid);
  writeScratchFile(uid, 'src/real.js', 'export const n = 1;\n');
  const root = sessionWorkspaceDir(uid);
  fs.symlinkSync('/etc/passwd', path.join(root, 'src', 'leak.js'));
  assert.throws(() => readScratchFile(uid, 'src/leak.js'));
});


test('coding tools execute MiniMax-style read and sandbox writes without HITL pause', async () => {
  const sessionId = 'usr_harness_test:coding';
  resetScratchWorkspace('usr_harness_test');
  const ctx = new HarnessContext('coding-tools-test');
  const registry = await mountDefaultPlugins(ctx, ['system']);
  const readResult = await executeToolCall({
    ctx,
    registry,
    toolName: 'read',
    rawArgs: { path: 'src/sum.js' },
    toolContext: { ...toolContext(sessionId), uid: 'usr_harness_test' }
  });
  assert.equal(readResult.ok, true);
  const editResult = await executeToolCall({
    ctx,
    registry,
    toolName: 'edit',
    rawArgs: {
      path: 'src/sum.js',
      old_string: 'return a - b;',
      new_string: 'return a + b;'
    },
    toolContext: { ...toolContext(sessionId), uid: 'usr_harness_test' }
  });
  assert.equal(editResult.paused, false);
  assert.equal(editResult.ok, true);
  await ctx.dispose();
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
    connectedProviders: ['system', 'search', 'maps', 'notes', 'code'],
    chatId: 'chat_harness_runtime',
    invokeModel
  });

  assert.equal(result.reply, 'Hello from the Pryzmium harness.');
  assert.equal(result.toolTraces.some((trace) => trace.toolName === 'todo_write' && trace.status === 'success'), true);
  assert.ok(result.activitySteps.length > 0);
});

test('generate_image is capped to one image per turn unless multiple are requested', async () => {
  resetDurableStoreForTest();
  resetImageQuotaForTest();
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  const jpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xd9, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
  ]);
  setPollinationsFetcherForTest(async () => jpeg);

  const sessionId = 'usr_harness_test:image';
  resetSessionLog(sessionId);
  resetSessionState(sessionId);
  const ctx = new HarnessContext('image-test');
  const registry = await mountDefaultPlugins(ctx, ['system']);
  const generatedImages: NonNullable<HarnessToolContext['generatedImages']> = [];
  const singleCtx: HarnessToolContext = {
    ...toolContext(sessionId),
    userMessage: 'generate an image of a harbor',
    generatedImages
  };

  try {
    const first = await executeToolCall({
      ctx,
      registry,
      toolName: 'generate_image',
      rawArgs: { prompt: 'a quiet harbor at dawn' },
      toolContext: singleCtx
    });
    assert.equal(first.ok, true);
    assert.equal(generatedImages.length, 1);

    const second = await executeToolCall({
      ctx,
      registry,
      toolName: 'generate_image',
      rawArgs: { prompt: 'a quiet harbor at dawn, second take' },
      toolContext: singleCtx
    });
    assert.equal(second.ok, false);
    assert.match(second.error || '', /Only one image can be generated per request/);
    assert.equal(generatedImages.length, 1);
  } finally {
    setPollinationsFetcherForTest(null);
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
    resetImageQuotaForTest();
    await ctx.dispose();
  }
});

test('generate_image cooldown finalizes the running activity step and records the tool error', async () => {
  resetDurableStoreForTest();
  resetImageQuotaForTest();
  const reserved = await reserveImageGenerationSlot({ uid: 'usr_harness_image_cooldown' });
  assert.equal(reserved.ok, true);

  const invokeModel: ModelInvoker = async (request) => {
    const alreadyCalled = request.messages.some((message) => message.role === 'tool');
    if (alreadyCalled) {
      return {
        text: 'Image generation is cooling down.',
        toolCalls: [],
        tokensUsed: 4,
        usedModelId: 'pryzmium/orchestrator-auto',
        activeProvider: 'gemini',
        activeModel: 'gemini-4-hydrogen'
      };
    }
    return {
      text: '',
      toolCalls: [{ name: 'generate_image', args: { prompt: 'a quiet harbor at dawn' } }],
      tokensUsed: 6,
      usedModelId: 'pryzmium/orchestrator-auto',
      activeProvider: 'gemini',
      activeModel: 'gemini-4-hydrogen'
    };
  };

  try {
    const result = await runHarnessTurn({
      uid: 'usr_harness_image_cooldown',
      requestedModelId: 'pryzmium/orchestrator-auto',
      history: [],
      userMessage: 'generate an image of a quiet harbor at dawn',
      connectedProviders: ['system'],
      chatId: 'chat_harness_image_cooldown',
      invokeModel
    });

    assert.match(result.reply, /Please wait 15 seconds/);
    assert.equal(
      result.activitySteps.some((step) => step.status === 'running' && /generating image|generate_image/i.test(`${step.title} ${step.detail || ''}`)),
      false
    );
    assert.equal(
      result.activitySteps.some((step) => step.status === 'error' && /generate_image/i.test(`${step.title} ${step.detail || ''}`)),
      true
    );
    assert.equal(result.toolTraces.some((trace) => trace.toolName === 'generate_image' && trace.status === 'error'), true);
  } finally {
    resetImageQuotaForTest();
  }
});
