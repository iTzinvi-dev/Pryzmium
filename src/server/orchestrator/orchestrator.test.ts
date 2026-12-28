import assert from 'node:assert/strict';
import test from 'node:test';
import { MODEL_ALLOWLIST } from '../../lib/models/registry.ts';
import { compressConversationContext } from './contextCompressor.ts';
import {
  DEPRECATED_MODEL_IDS,
  resolveGeminiApiModelName,
  SPECIALIST_ROUTING_TABLE
} from './modelRegistry.ts';
import { classifyAndExtractIntent, extractSafeUrlsFromText } from './nonLlmRouter.ts';

test('nonLlmRouter classifies all 6 task domains accurately under 30ms', async () => {
  const cases = [
    {
      prompt: 'Write an Express TypeScript REST API endpoint with PostgreSQL connection pooling and SQL injection guards.',
      expected: 'coding_backend'
    },
    {
      prompt: 'Build a responsive React dashboard card UI with Tailwind CSS grid, dark mode variables, and semantic HTML5.',
      expected: 'ui_design_frontend'
    },
    {
      prompt: 'Perform a threat model and cryptographic security audit on AES-256-GCM vs ChaCha20-Poly1305 nonce reuse vulnerabilities.',
      expected: 'deep_reasoning_security'
    },
    {
      prompt: 'Write a polished editorial blog article announcing our 2026 sustainability initiative with persuasive executive tone.',
      expected: 'writing_editorial'
    },
    {
      prompt: 'Check my unread Gmail inbox messages and summarize action items.',
      expected: 'workspace_action'
    },
    {
      prompt: 'Hi, good morning!',
      expected: 'fast_chat'
    }
  ] as const;

  for (const item of cases) {
    const decision = await classifyAndExtractIntent({
      userMessage: item.prompt,
      refineMutatingArgs: false
    });
    assert.equal(decision.domain, item.expected, `Failed for prompt: ${item.prompt}`);
    assert.ok(decision.routingLatencyMs < 30, `Expected <30ms routing, got ${decision.routingLatencyMs}ms`);
  }
});

test('extractSafeUrlsFromText extracts https URLs cleanly and detects 2026 search grounding intent', async () => {
  const promptWithUrl = 'Summarize breaking changes in https://react.dev/blog/2026/01/react-compiler, please.';
  const urls = extractSafeUrlsFromText(promptWithUrl);
  assert.deepEqual(urls, ['https://react.dev/blog/2026/01/react-compiler']);

  const decisionUrl = await classifyAndExtractIntent({
    userMessage: promptWithUrl,
    refineMutatingArgs: false
  });
  assert.equal(decisionUrl.needsSearchGrounding, true);
  assert.deepEqual(decisionUrl.needsUrlContext, ['https://react.dev/blog/2026/01/react-compiler']);

  const decision2026 = await classifyAndExtractIntent({
    userMessage: 'What happened with the 2026 Federal Reserve interest rate cut and CPI inflation?',
    refineMutatingArgs: false
  });
  assert.equal(decision2026.needsSearchGrounding, true);

  const pureAlgo = await classifyAndExtractIntent({
    userMessage: 'Implement binary search in TypeScript with O(log n) complexity.',
    refineMutatingArgs: false
  });
  assert.equal(pureAlgo.domain, 'coding_backend');
  assert.equal(pureAlgo.needsSearchGrounding, false);
});

test('nonLlmRouter detects mutating workspace actions and flags HITL confirmation', async () => {
  const sendMail = await classifyAndExtractIntent({
    userMessage: 'Send an email to alex@example.com titled "Q4 Sync" about meeting at 3pm',
    connectedProviders: ['system', 'gmail'],
    refineMutatingArgs: false
  });
  assert.equal(sendMail.domain, 'workspace_action');
  assert.equal(sendMail.requiresHitlConfirmation, true);
  assert.equal(sendMail.extractedToolIntent?.toolName, 'gmail_send_email');
  assert.equal(sendMail.extractedToolIntent?.args.to, 'alex@example.com');

  const readNotes = await classifyAndExtractIntent({
    userMessage: 'List my workspace notes',
    connectedProviders: ['system', 'notes'],
    refineMutatingArgs: false
  });
  assert.equal(readNotes.domain, 'workspace_action');
  assert.equal(readNotes.requiresHitlConfirmation, false);
  assert.equal(readNotes.extractedToolIntent?.toolName, 'notes_list_notes');
});

test('no deprecated models exist in active allowlist or specialist routing table', () => {
  for (const model of MODEL_ALLOWLIST) {
    assert.equal(
      DEPRECATED_MODEL_IDS.has(model.id),
      false,
      `Deprecated ID found in MODEL_ALLOWLIST: ${model.id}`
    );
    assert.equal(
      DEPRECATED_MODEL_IDS.has(model.providerModelName),
      false,
      `Deprecated providerModelName found in MODEL_ALLOWLIST: ${model.providerModelName}`
    );
  }

  for (const [domain, routes] of Object.entries(SPECIALIST_ROUTING_TABLE)) {
    for (const route of routes) {
      assert.equal(
        DEPRECATED_MODEL_IDS.has(route.model),
        false,
        `Deprecated specialist route found in ${domain}: ${route.model}`
      );
    }
  }

  assert.equal(resolveGeminiApiModelName('gemini-2.5-flash'), 'gemini-3.5-flash-lite');
  assert.equal(resolveGeminiApiModelName('gemini-2.5-pro'), 'gemini-3.8-flash');
  assert.equal(resolveGeminiApiModelName('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(resolveGeminiApiModelName('gemini-3.8-flash'), 'gemini-3.8-flash');
  assert.equal(resolveGeminiApiModelName('gemini-helium'), 'gemini-helium');

  assert.equal(MODEL_ALLOWLIST[0].id, 'pryzmium/orchestrator-auto');
  assert.equal(MODEL_ALLOWLIST[0].label, 'Pryzm 1');
  assert.equal(MODEL_ALLOWLIST[0].dailyLimit24h, 22);

  for (const model of MODEL_ALLOWLIST) {
    assert.notEqual(String(model.provider), 'omniroute');
  }
  for (const routes of Object.values(SPECIALIST_ROUTING_TABLE)) {
    for (const route of routes) {
      assert.notEqual(String(route.provider), 'omniroute');
    }
  }
});

test('nonLlmRouter routes short UI and backend prompts instead of fast_chat', async () => {
  const cases = [
    { prompt: 'build a navbar', expected: 'ui_design_frontend' },
    { prompt: 'design a dashboard', expected: 'ui_design_frontend' },
    { prompt: 'navbar banao', expected: 'ui_design_frontend' },
    { prompt: 'fix API', expected: 'coding_backend' },
    { prompt: 'API thik kor', expected: 'coding_backend' }
  ] as const;

  for (const item of cases) {
    const decision = await classifyAndExtractIntent({
      userMessage: item.prompt,
      refineMutatingArgs: false
    });
    assert.equal(decision.domain, item.expected, `Failed for prompt: ${item.prompt}`);
    assert.notEqual(decision.domain, 'fast_chat');
  }
});

test('compressConversationContext keeps 10 coding turns and 8000-char tool output', () => {
  const toolOutput = `function renderDashboard() {\n${'const row = true;\n'.repeat(500)}}`;
  assert.equal(toolOutput.length > 8000, true);
  const messages = [
    { role: 'user' as const, content: 'Old coding question 1' },
    { role: 'assistant' as const, content: 'Old coding reply 1' },
    { role: 'user' as const, content: 'Old coding question 2' },
    { role: 'assistant' as const, content: 'Old coding reply 2' },
    { role: 'user' as const, content: 'Turn 3' },
    { role: 'assistant' as const, content: 'Turn 4' },
    { role: 'user' as const, content: 'Turn 5' },
    { role: 'assistant' as const, content: 'Turn 6' },
    { role: 'user' as const, content: 'Turn 7' },
    { role: 'tool' as const, content: toolOutput, toolName: 'read' },
    { role: 'user' as const, content: 'Turn 9' },
    { role: 'assistant' as const, content: 'Turn 10' },
    { role: 'user' as const, content: 'Turn 11' },
    { role: 'assistant' as const, content: 'Turn 12' }
  ];

  const compressed = compressConversationContext(messages, { domain: 'coding_backend' });
  assert.equal(compressed.compressedTurnsCount, 4);
  assert.equal(compressed.messages.at(-1)?.content, 'Turn 12');
  const keptTool = compressed.messages.find((message) => message.role === 'tool');
  assert.ok(keptTool);
  assert.equal(keptTool.content.length > 3200, true);
  assert.equal(keptTool.content.length <= 8100, true);
  assert.match(keptTool.content, /trimmed for cross-gateway TPM efficiency/);
});

test('compressConversationContext compacts older turns and untrusted tool bloat while retaining last 6 turns', () => {
  const longToolDump = `<untrusted_tool_data tool="gmail_list_messages">${'X'.repeat(4000)}</untrusted_tool_data>`;
  const messages = [
    { role: 'user' as const, content: 'Old user question 1' },
    { role: 'assistant' as const, content: `Old assistant reply 1 ${longToolDump}` },
    { role: 'user' as const, content: 'Old user question 2' },
    { role: 'assistant' as const, content: 'Old assistant reply 2' },
    { role: 'user' as const, content: 'Recent turn 1' },
    { role: 'assistant' as const, content: 'Recent turn 2' },
    { role: 'user' as const, content: 'Recent turn 3' },
    { role: 'assistant' as const, content: 'Recent turn 4' },
    { role: 'user' as const, content: 'Recent turn 5' },
    { role: 'assistant' as const, content: 'Recent turn 6' }
  ];

  const compressed = compressConversationContext(messages, { keepRecentTurns: 6 });
  assert.equal(compressed.compressedTurnsCount, 4);
  assert.ok(compressed.savedChars > 3500);
  assert.equal(compressed.messages.length, 7);
  assert.match(compressed.messages[0].content, /\[Earlier Context Summary \(4 turns compressed\)\]/);
  assert.doesNotMatch(compressed.messages[0].content, /<untrusted_tool_data/);
  assert.equal(compressed.messages[6].content, 'Recent turn 6');
});

test('Pryzm 1 auto orchestrator is not blocked when Gemini reaches its 12-request daily cap', async () => {
  const { checkAndConsumeRateLimit, PRYZM_DAILY_LIMIT_24H, resetUserQuotaRecord } = await import(
    '../../lib/security/ratelimit.ts'
  );
  const testUid = 'test_pryzm1_quota_isolation';
  resetUserQuotaRecord(testUid);

  try {
    for (let i = 0; i < 4; i++) {
      const gemCheck = checkAndConsumeRateLimit(testUid, 'gemini-4-hydrogen', 100);
      assert.equal(gemCheck.allowed, true);
    }
    const autoCheck = checkAndConsumeRateLimit(testUid, 'pryzmium/orchestrator-auto', 100);
    assert.equal(autoCheck.allowed, true);
    assert.equal(autoCheck.modelLimit24h, PRYZM_DAILY_LIMIT_24H);
    assert.equal(autoCheck.remainingModel24h, PRYZM_DAILY_LIMIT_24H - 5);
    assert.equal(PRYZM_DAILY_LIMIT_24H, 22);
    assert.equal(autoCheck.providerCountsToday.gemini, 4);
  } finally {
    resetUserQuotaRecord(testUid);
  }
});

test('getAllowlistedModel distinguishes Pryzm 1 auto router from direct gemini-4-hydrogen', async () => {
  const { getAllowlistedModel } = await import('../../lib/models/registry.ts');
  const pryzm1 = getAllowlistedModel('pryzmium/orchestrator-auto');
  assert.equal(pryzm1.label, 'Pryzm 1');
  assert.equal(pryzm1.isAutoOrchestrator, true);

  const pryzmAlias = getAllowlistedModel('pryzm-1');
  assert.equal(pryzmAlias.id, 'pryzmium/orchestrator-auto');

  const geminiDirect = getAllowlistedModel('gemini-4-hydrogen');
  assert.equal(geminiDirect.id, 'gemini-4-hydrogen');
  assert.notEqual(geminiDirect.isAutoOrchestrator, true);

  const geminiFlash = getAllowlistedModel('gemini-3.8-flash');
  assert.equal(geminiFlash.id, 'gemini-3.8-flash');
  assert.equal(geminiFlash.providerModelName, 'gemini-3.8-flash');
  assert.notEqual(geminiFlash.isAutoOrchestrator, true);

  const qwenCoder = getAllowlistedModel('xkiro/qwen/qwen3-coder-plus:free');
  assert.equal(qwenCoder.provider, 'xkiro');
  assert.equal(qwenCoder.providerModelName, 'qwen/qwen3-coder-plus:free');
});

test('gateway allowlist and specialist table exclude stale dead 2025/2026 upstream slugs', () => {
  const deadSlugs = new Set([
    'poolside/laguna-s-2.1:free',
    'openrouter/poolside/laguna-s-2.1:free',
    'liquid/lfm-2.5-2.6b:free',
    'cohere/north-mini-code:free',
    'openrouter/cohere/north-mini-code:free',
    'mistralai/mistral-large-4-0',
    'xkiro/mistralai/mistral-large-4-0',
    'meituan/longcat-2.0'
  ]);

  for (const model of MODEL_ALLOWLIST) {
    assert.equal(deadSlugs.has(model.id), false, `Dead slug in MODEL_ALLOWLIST id: ${model.id}`);
    assert.equal(
      deadSlugs.has(model.providerModelName),
      false,
      `Dead slug in MODEL_ALLOWLIST providerModelName: ${model.providerModelName}`
    );
  }

  for (const [domain, routes] of Object.entries(SPECIALIST_ROUTING_TABLE)) {
    for (const route of routes) {
      assert.equal(deadSlugs.has(route.model), false, `Dead slug in ${domain}: ${route.model}`);
    }
  }
});

test('getOpenAICompatibleGatewayConfig strips surrounding quotes and formats Bearer auth headers', async () => {
  const { getOpenAICompatibleGatewayConfig } = await import('./modelRegistry.ts');
  const prevKeys = {
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    GAMA_API_KEY: process.env.GAMA_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    BETA_API_KEY: process.env.BETA_API_KEY,
    XKIRO_API_KEY: process.env.XKIRO_API_KEY,
    ALPHA_API_KEY: process.env.ALPHA_API_KEY
  };

  try {
    process.env.OPENROUTER_API_KEY = '  "sk-or-test-key-123"  ';
    delete process.env.GAMA_API_KEY;
    process.env.GROQ_API_KEY = " 'gsk_test_key_456' ";
    delete process.env.BETA_API_KEY;
    process.env.XKIRO_API_KEY = ' "xk-test-key-789" ';
    delete process.env.ALPHA_API_KEY;

    const orCfg = getOpenAICompatibleGatewayConfig('openrouter');
    assert.ok(orCfg);
    assert.equal(orCfg.apiKey, 'sk-or-test-key-123');
    assert.equal(orCfg.headers.Authorization, 'Bearer sk-or-test-key-123');
    assert.equal(orCfg.baseUrl, 'https://openrouter.ai/api/v1');

    const groqCfg = getOpenAICompatibleGatewayConfig('groq');
    assert.ok(groqCfg);
    assert.equal(groqCfg.apiKey, 'gsk_test_key_456');
    assert.equal(groqCfg.headers.Authorization, 'Bearer gsk_test_key_456');
    assert.equal(groqCfg.baseUrl, 'https://api.groq.com/openai/v1');

    const xkiroCfg = getOpenAICompatibleGatewayConfig('xkiro');
    assert.ok(xkiroCfg);
    assert.equal(xkiroCfg.apiKey, 'xk-test-key-789');
    assert.equal(xkiroCfg.headers.Authorization, 'Bearer xk-test-key-789');
    assert.equal(xkiroCfg.baseUrl, 'https://xkiro.com/v1');
  } finally {
    for (const [k, v] of Object.entries(prevKeys)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }
});

test('nonLlmRouter activates search grounding for in-depth research and comparative benchmarks', async () => {
  const decision = await classifyAndExtractIntent({
    userMessage: 'Produce an in-depth research report with citations comparing the 2026 AI agent frameworks and latency benchmarks.',
    refineMutatingArgs: false
  });
  assert.equal(decision.needsSearchGrounding, true);
  assert.equal(decision.domain, 'deep_reasoning_security');
  assert.ok(decision.complexityScore >= 0.7);
});

test('nonLlmRouter routes concise 2026 citation queries to deep_reasoning_security and upstream 401 errors normalize to 502', async () => {
  const decision = await classifyAndExtractIntent({
    userMessage: 'What is the latest 2026 Federal Reserve interest rate? Cite sources.',
    refineMutatingArgs: false
  });
  assert.equal(decision.needsSearchGrounding, true);
  assert.equal(decision.domain, 'deep_reasoning_security');

  const { normalizeToAppError } = await import('../../lib/security/errors.ts');
  const normalized = normalizeToAppError(
    new Error('Specialist orchestrator exhausted all routes: HTTP 401 on openrouter/test')
  );
  assert.equal(normalized.statusCode, 502);
  assert.equal(normalized.code, 'UPSTREAM_PROVIDER_ERROR');
});

test('activityStore manages temporary run memory with per-UID isolation and step upsert', async () => {
  const {
    createTemporaryActivityRun,
    upsertActivityRunStep,
    finalizeTemporaryActivityRun,
    getTemporaryActivityRunForUser,
    listTemporaryActivityRunsForChat
  } = await import('./activityStore.ts');

  const run = createTemporaryActivityRun({
    uid: 'user_alpha_123',
    chatId: 'chat_01',
    requestedModelId: 'pryzmium/orchestrator-auto',
    runId: 'run_test_isolation_01'
  });

  assert.equal(run.runId, 'run_test_isolation_01');
  assert.equal(run.status, 'running');
  assert.equal(run.steps.length, 0);

  upsertActivityRunStep(
    run.runId,
    {
      id: 'route_1',
      phase: 'routing',
      status: 'running',
      title: 'Analyzing intent…',
      timestampMs: Date.now()
    },
    'pryzmium/orchestrator-auto'
  );

  upsertActivityRunStep(
    run.runId,
    {
      id: 'route_1',
      phase: 'routing',
      status: 'done',
      title: 'Routed to coding_backend',
      durationMs: 4,
      timestampMs: Date.now()
    },
    'gemini-4-hydrogen'
  );

  upsertActivityRunStep(
    run.runId,
    {
      id: 'think_1',
      phase: 'thinking',
      status: 'done',
      title: 'Thought with Gemini 4 Hydrogen',
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      thinkingExcerpt: 'Checking TypeScript types and async control flow.',
      durationMs: 820,
      timestampMs: Date.now()
    },
    'gemini-4-hydrogen'
  );

  finalizeTemporaryActivityRun(run.runId, 'completed', {
    activeModelId: 'gemini-4-hydrogen',
    thinkingSummary: 'Checking TypeScript types and async control flow.'
  });

  const ownerFetch = getTemporaryActivityRunForUser(run.runId, 'user_alpha_123');
  assert.ok(ownerFetch);
  assert.equal(ownerFetch.status, 'completed');
  assert.equal(ownerFetch.steps.length, 2);
  assert.equal(ownerFetch.steps[0]?.status, 'done');
  assert.equal(ownerFetch.steps[1]?.thinkingExcerpt, 'Checking TypeScript types and async control flow.');
  assert.equal(ownerFetch.activeModelId, 'gemini-4-hydrogen');

  const otherUserFetch = getTemporaryActivityRunForUser(run.runId, 'user_other_999');
  assert.equal(otherUserFetch, null);

  const chatRunsOwner = listTemporaryActivityRunsForChat('chat_01', 'user_alpha_123');
  assert.equal(chatRunsOwner.length, 1);
  assert.equal(chatRunsOwner[0]?.runId, 'run_test_isolation_01');
  assert.equal(listTemporaryActivityRunsForChat('chat_01', 'user_other_999').length, 0);
  assert.equal(listTemporaryActivityRunsForChat('chat_other', 'user_alpha_123').length, 0);
});

test('liveModelCatalog hides (xKiro)/(Free) tags and filters paid models except MiniMax M3.1 Flash', async () => {
  const {
    filterDiscoveredProviderModels,
    getCachedLiveModelCatalog,
    sanitizeModelDisplayLabel
  } = await import('./liveModelCatalog.ts');

  for (const model of [...MODEL_ALLOWLIST, ...getCachedLiveModelCatalog()]) {
    assert.equal(
      /\((?:xkiro|free)\)|via\s+xkiro/i.test(model.label),
      false,
      `Forbidden tag in model label: ${model.label}`
    );
    assert.equal(
      /\((?:xkiro|free)\)|via\s+xkiro/i.test(model.bestFor),
      false,
      `Forbidden tag in model bestFor: ${model.bestFor}`
    );
  }

  assert.equal(sanitizeModelDisplayLabel('Qwen 3.8 27B (Free)'), 'Qwen 3.8 27B');
  assert.equal(sanitizeModelDisplayLabel('Gemini 3.8 Flash (xKiro)'), 'Gemini 3.8 Flash');

  const geminiModels = filterDiscoveredProviderModels('gemini', [
    { name: 'models/gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', supportedActions: ['generateContent'], inputTokenLimit: 1000000 },
    { name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', supportedActions: ['generateContent'], inputTokenLimit: 1000000 },
    { name: 'models/gemini-4-carbon', displayName: 'Gemini 4 Carbon', supportedActions: ['generateContent'], inputTokenLimit: 1000000 },
    { name: 'models/gemini-embedding-2', displayName: 'Gemini Embedding 2', supportedActions: ['embedContent'] }
  ]);
  assert.deepEqual(
    geminiModels.map((m) => m.id),
    ['gemini-4-hydrogen']
  );

  const openRouterModels = filterDiscoveredProviderModels('openrouter', [
    { id: 'google/gemma-4-31b-it:free', name: 'Google Gemma 4 31B (free)', context_length: 131072, pricing: { prompt: '0', completion: '0' } },
    { id: 'anthropic/claude-4.5-sonnet', name: 'Claude 4.5 Sonnet', context_length: 200000, pricing: { prompt: '0.000003', completion: '0.000015' } },
    { id: 'minimax/minimax-m3.1-flash', name: 'MiniMax M3.1 Flash', context_length: 1000000, pricing: { prompt: '0.0000002', completion: '0.0000008' } }
  ]);
  assert.deepEqual(
    openRouterModels.map((m) => m.id),
    ['openrouter/google/gemma-4-31b-it:free', 'openrouter/minimax/minimax-m3.1-flash']
  );
  assert.equal(openRouterModels[0]?.label, 'Gemma 4 31B');
  assert.equal(openRouterModels[1]?.label, 'MiniMax M3.1 Flash');

  const xkiroModels = filterDiscoveredProviderModels('xkiro', [
    { id: 'qwen/qwen3.8-max:free', display_name: 'Qwen3.8 Max (Free)', context_length: 1000000, access_tier: 'free', pricing: { input: 0, output: 0 } },
    { id: 'google/gemini-3.1-pro', display_name: 'Gemini 3.1 Pro', context_length: 1000000, access_tier: 'paid', pricing: { input: 2, output: 8 } },
    { id: 'minimax/minimax-m3.1-flash', display_name: 'MiniMax M3.1 Flash', context_length: 1000000, access_tier: 'paid', pricing: { input: 0.15, output: 0.6 } }
  ]);
  assert.deepEqual(
    xkiroModels.map((m) => m.id),
    ['xkiro/qwen/qwen3.8-max:free', 'xkiro/minimax/minimax-m3.1-flash']
  );
  assert.equal(xkiroModels[0]?.label, 'Qwen3.8 Max');
  assert.equal(xkiroModels[1]?.label, 'MiniMax M3.1 Flash');
});
