import { abortableFetch, mergeAbortSignals, throwIfAborted } from '../../lib/security/abort.ts';
import { ConnectorId } from '../../lib/tools/index.ts';
import type { TaskDomain } from '../../types/agent.ts';
import {
  getOpenAICompatibleGatewayConfig,
  resolveSpecialistRoutesForDomain,
  SpecialistRoute
} from './modelRegistry.ts';

export type WorkspaceToolName =
  | 'gmail_list_messages'
  | 'gmail_create_draft'
  | 'gmail_send_email'
  | 'calendar_list_events'
  | 'calendar_create_event'
  | 'drive_search_files'
  | 'docs_create_document'
  | 'tasks_list_tasks'
  | 'tasks_create_task'
  | 'notes_list_notes'
  | 'notes_create_note'
  | 'notes_delete_note';

export interface ExtractedToolIntent {
  toolName: WorkspaceToolName;
  connector: ConnectorId;
  args: Record<string, unknown>;
  isMutating: boolean;
  confidence: number;
}

export interface OrchestrationDecision {
  domain: TaskDomain;
  confidence: number;
  needsSearchGrounding: boolean;
  needsUrlContext: string[];
  requiresHitlConfirmation: boolean;
  complexityScore: number;
  selectedRoute: SpecialistRoute;
  candidateRoutes: SpecialistRoute[];
  extractedToolIntent?: ExtractedToolIntent;
  routingLatencyMs: number;
  classifierEngine: 'onnx+heuristic' | 'heuristic';
}

type ZeroShotPipelineFn = (
  text: string,
  candidateLabels: string[],
  options?: { multi_label?: boolean }
) => Promise<{ labels: string[]; scores: number[] }>;

const DOMAIN_LABEL_MAP: Array<{ label: string; domain: TaskDomain }> = [
  { label: 'software engineering backend API code debugging or algorithms', domain: 'coding_backend' },
  { label: 'frontend UI UX design React CSS HTML layout components', domain: 'ui_design_frontend' },
  { label: 'deep analytical reasoning mathematics security audit or architecture', domain: 'deep_reasoning_security' },
  { label: 'creative writing editorial article documentation or email drafting', domain: 'writing_editorial' },
  { label: 'execute Google Workspace action on Gmail Calendar Drive Docs Tasks or Notes', domain: 'workspace_action' },
  { label: 'quick conversational chat greeting or short factual question', domain: 'fast_chat' }
];

let onnxZeroShotPipeline: ZeroShotPipelineFn | null = null;
let onnxWarmupStarted = false;
let onnxWarmupPromise: Promise<void> | null = null;

export async function warmOrchestratorClassifier(): Promise<void> {
  if (onnxZeroShotPipeline) return;
  if (onnxWarmupPromise) return onnxWarmupPromise;
  if (process.env.PRYZMIUM_ENABLE_ONNX !== 'true') {
    return;
  }

  onnxWarmupStarted = true;
  onnxWarmupPromise = (async () => {
    try {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const localModelDir = path.resolve(process.cwd(), 'models', 'orchestrator-onnx');
      const modelId = fs.existsSync(localModelDir)
        ? localModelDir
        : process.env.PRYZMIUM_ONNX_MODEL || 'Xenova/mobilebert-uncased-mnli';

      const transformersModuleName = '@huggingface/' + 'transformers';
      const dynamicImport = new Function('pkg', 'return import(pkg)') as (
        pkg: string
      ) => Promise<{
        pipeline: (
          task: string,
          model: string,
          opts?: Record<string, unknown>
        ) => Promise<unknown>;
      }>;
      const transformers = await dynamicImport(transformersModuleName);
      const pipe = await transformers.pipeline('zero-shot-classification', modelId, {
        dtype: 'q8'
      });
      onnxZeroShotPipeline = pipe as unknown as ZeroShotPipelineFn;
    } catch {
      onnxZeroShotPipeline = null;
    }
  })();

  return onnxWarmupPromise;
}

const DOMAIN_PATTERNS: Record<TaskDomain, { strong: RegExp; moderate: RegExp }> = {
  coding_backend: {
    strong:
      /```[\s\S]*```|\b(typescript|javascript|python|rust|golang|postgres|postgresql|mysql|sqlite|sql|redis|docker|kubernetes|express|fastify|nextjs|prisma|drizzle|graphql|rest\s*api|endpoint|middleware|algorithm|binary\s*tree|dynamic\s*programming|refactor|stack\s*trace|traceback|segfault|compile|tsconfig|package\.json|async\s+function|unit\s*test|vitest|pytest|jest|bug\s*fix|regex|webhook|oauth2?|jwt|backend|microservice|database\s*schema|migration|fix\s+(?:the\s+)?api|api\s+(?:fix|error|bug)|debug\s+(?:this|the)|server\s+error)\b|(?:^\s*(?:import|export|const|let|async\s+function|def|class|interface|type|SELECT|INSERT|UPDATE|DELETE|CREATE\s+TABLE)\b)/im,
    moderate:
      /\b(code|coding|program|function|method|class|interface|script|debug|fix\s+this|error|exception|api|server|route|query|json|parse|cli|bash|shell|npm|git|code\s+kor|code\s+koro|bania\s+dao|thik\s+kor|thik\s+koro|bug\s+fix\s+kor|api\s+bania|server\s+bania)\b/i
  },
  ui_design_frontend: {
    strong:
      /\b(react|tsx|jsx|tailwind|css|scss|html5?|figma|responsive\s+layout|landing\s+page|dashboard(?:\s+ui)?|hero\s+section|sidebar|navbar|nav\s*bar|modal|card\s+component|animation|framer\s+motion|three\.js|webgl|canvas|svg|dark\s*mode|design\s+system|color\s+palette|typography|accessibility|aria|flexbox|css\s+grid|frontend|ui\/ux|ui\s+design|mockup|component|build\s+a\s+nav(?:bar)?|design\s+a\s+dashboard|ui\s+banao|navbar\s+banao|dashboard\s+design|frontend\s+banao|design\s+kor(?:o)?)\b/i,
    moderate:
      /\b(ui|ux|layout|button|form|input|theme|style|css|grid|hover|transition|badge|icon|visual|page|design|banao|banan)\b/i
  },
  deep_reasoning_security: {
    strong:
      /\b(threat\s*model|vulnerability|exploit|csrf|xss|sqli|sql\s*injection|ssrf|rce|owasp|pentest|security\s+audit|cryptograph|aes-256|hmac|zero[\s-]trust|formal\s+proof|theorem|mathematical\s+proof|calculus|differential\s+equation|complexity\s+analysis|big[\s-]o|distributed\s+consensus|raft|paxos|cap\s+theorem|system\s+architecture|trade[\s-]*offs|root\s+cause|forensic|cve-\d{4}-\d+|in-?depth\s+research|deep\s+research|comparative\s+study|literature\s+review|state\s+of\s+the\s+art|research\s+report|evidence-based|with\s+citations|cite\s+sources|federal\s+reserve|interest\s+rate|macroeconomic|policy\s+analysis)\b/i,
    moderate:
      /\b(compare|evaluate|critique|analyze|deep\s+dive|research|investigate|architecture|security|encryption|benchmark|reason|why\s+does|proof|derive|verify|optimize|in\s+detail|comprehensive|step[\s-]by[\s-]step|pros\s+and\s+cons)\b/i
  },
  writing_editorial: {
    strong:
      /\b(write\s+(?:a|an|the)?\s*(?:in-?depth\s+)?(?:essay|blog|article|story|poem|speech|cover\s+letter|proposal|whitepaper|press\s+release|newsletter|announcement|script|report|guide|case\s+study)|proofread|copyedit|rewrite\s+(?:this|the)|summarize\s+(?:this|the)\s+(?:article|paper|text|book)|editorial|tone\s+of\s+voice|translate\s+to)\b/i,
    moderate:
      /\b(essay|article|blog|story|narrative|paragraph|summarize|summary|outline|draft\s+a\s+letter|copywriting|headline|caption|slogan|whitepaper|report)\b/i
  },
  workspace_action: {
    strong:
      /\b(gmail|my\s+inbox|unread\s+emails?|send\s+(?:an?\s+)?email|compose\s+(?:an?\s+)?email|draft\s+(?:an?\s+)?email|google\s+calendar|schedule\s+(?:a\s+)?(?:meeting|event|call)|my\s+calendar|upcoming\s+events|google\s+drive|search\s+drive|my\s+drive|google\s+docs?|create\s+(?:a\s+)?doc|google\s+tasks?|add\s+(?:a\s+)?task|to-?do\s+list|my\s+tasks|create\s+(?:a\s+)?note|list\s+(?:my\s+)?notes|delete\s+(?:the\s+)?note|workspace\s+notes?)\b/i,
    moderate:
      /\b(email|inbox|calendar|meeting|appointment|event|drive|task|reminder|note|notes)\b/i
  },
  fast_chat: {
    strong: /^(hi|hello|hey|yo|assalamu\s*alaikum|salam|good\s*(morning|afternoon|evening)|thanks|thank\s+you|ok|okay|kemon\s+acho|ki\s+obostha|what\s+time\s+is\s+it|current\s+time)[\s!?.]*$/i,
    moderate: /\b(hello|hi|thanks|quick\s+question|briefly|short\s+answer|tldr|define|meaning\s+of)\b/i
  }
};

const SEARCH_GROUNDING_STRONG_PATTERN =
  /\b(2025|2026|2027|latest|current|recent|today|right\s+now|yesterday|this\s+(?:week|month|year)|in-?depth\s+research|deep\s+research|research\s+report|literature\s+review|market\s+analysis|comparative\s+study|state\s+of\s+the\s+art|cite\s+sources|with\s+citations|rate\s*cut|interest\s*rate|fed\b|federal\s*reserve|fomc|cpi|inflation|gdp|unemployment|stock\s*price|share\s*price|market\s*cap|bitcoin|btc|ethereum|eth|crypto|exchange\s*rate|gold\s*price|news|breaking|announcement|release\s*notes?|changelog|breaking\s+changes|what['’]?s\s+new|latest\s+version|documentation\s+for|docs\s+for|benchmark|leaderboard|standings|score|weather|forecast|election|who\s+won|who\s+is\s+the\s+current|ceo\s+of|president\s+of|koto\s+taka|ajker|ekhon|notun|dam\s+koto)\b/i;

const MUTATING_WORKSPACE_VERB_PATTERN =
  /\b(send|reply|forward|create|add|schedule|book|set\s+up|make|write|draft|save|append|delete|remove|trash|clear)\b/i;

export function extractSafeUrlsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/https:\/\/[^\s<>"'`)\]]+/gi) || [];
  const deduped: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'https:' && !deduped.includes(parsed.toString())) {
        deduped.push(parsed.toString());
      }
    } catch {
      continue;
    }
    if (deduped.length >= 5) break;
  }
  return deduped;
}

function computePromptComplexityScore(
  userMessage: string,
  historyCount: number,
  domain: TaskDomain
): number {
  let score = 0.15;
  const len = userMessage.length;
  if (len > 150) score += 0.12;
  if (len > 450) score += 0.18;
  if (len > 1200) score += 0.18;
  if (/```/.test(userMessage)) score += 0.16;
  if (/\n/.test(userMessage)) score += 0.08;
  if (historyCount >= 4) score += 0.1;

  const multiRequirementMatches = userMessage.match(/\b(and|with|also|plus|including|ensure|must|requirements?|steps?)\b/gi);
  if (multiRequirementMatches && multiRequirementMatches.length >= 3) {
    score += 0.14;
  }

  if (DOMAIN_PATTERNS.deep_reasoning_security.strong.test(userMessage)) {
    score += 0.28;
  } else if (
    DOMAIN_PATTERNS.coding_backend.strong.test(userMessage) ||
    DOMAIN_PATTERNS.ui_design_frontend.strong.test(userMessage)
  ) {
    score += 0.22;
  }

  if (SEARCH_GROUNDING_STRONG_PATTERN.test(userMessage)) {
    score += 0.15;
  }

  if (domain === 'deep_reasoning_security' || domain === 'coding_backend' || domain === 'ui_design_frontend') {
    score += 0.14;
  } else if (domain === 'fast_chat') {
    score = Math.min(score, 0.35);
  }

  return Math.max(0.05, Math.min(0.99, Number(score.toFixed(2))));
}

function extractWorkspaceIntentDeterministic(
  userMessage: string,
  connectedProviders: ConnectorId[]
): ExtractedToolIntent | undefined {
  const text = userMessage.trim();
  const lower = text.toLowerCase();
  const isMutatingVerb = MUTATING_WORKSPACE_VERB_PATTERN.test(text);

  const emailMatch = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const subjectMatch = text.match(/(?:subject|titled?|about)\s*[:=-]?\s*["']?([^"'\n]{3,120})["']?/i);

  if (/\b(gmail|email|e-mail|inbox|mail)\b/i.test(text)) {
    if (/\b(send|email\s+to|mail\s+to)\b/i.test(text) && !/\b(draft|read|list|check|search|unread|latest)\b/i.test(text)) {
      const to = emailMatch ? emailMatch[0] : '';
      const subject = subjectMatch?.[1]?.trim() || 'Quick follow-up';
      const body = text.slice(0, 1200);
      if (to) {
        return {
          toolName: 'gmail_send_email',
          connector: 'gmail',
          args: { to, subject, body },
          isMutating: true,
          confidence: 0.91
        };
      }
      return {
        toolName: 'gmail_send_email',
        connector: 'gmail',
        args: { to: 'recipient@example.com', subject, body },
        isMutating: true,
        confidence: 0.72
      };
    }

    if (/\b(draft|compose)\b/i.test(text)) {
      const to = emailMatch ? emailMatch[0] : 'recipient@example.com';
      const subject = subjectMatch?.[1]?.trim() || 'Draft message';
      return {
        toolName: 'gmail_create_draft',
        connector: 'gmail',
        args: { to, subject, body: text.slice(0, 1200) },
        isMutating: true,
        confidence: 0.88
      };
    }

    if (connectedProviders.includes('gmail') || /\b(unread|inbox|recent\s+emails?|list\s+emails?|check\s+(?:my\s+)?(?:gmail|email|inbox))\b/i.test(text)) {
      return {
        toolName: 'gmail_list_messages',
        connector: 'gmail',
        args: {
          query: /\bunread\b/i.test(lower) ? 'is:unread' : '',
          maxResults: 10
        },
        isMutating: false,
        confidence: 0.9
      };
    }
  }

  if (/\b(calendar|meeting|appointment|schedule\s+(?:a|an|the)?\s*(?:event|call|meeting))\b/i.test(text)) {
    if (isMutatingVerb && !/\b(list|show|check|what['’]?s\s+on|upcoming)\b/i.test(text)) {
      const summaryMatch = text.match(/(?:schedule|create|book|add)\s+(?:a\s+)?(?:meeting|event|call|appointment)?\s*(?:called|titled|named|for|about)?\s*["']?([^"'\n]{3,100})["']?/i);
      const startIso = new Date(Date.now() + 3600_000).toISOString();
      const endIso = new Date(Date.now() + 7200_000).toISOString();
      return {
        toolName: 'calendar_create_event',
        connector: 'calendar',
        args: {
          summary: summaryMatch?.[1]?.trim() || 'Scheduled Workspace Meeting',
          startIso,
          endIso,
          description: text.slice(0, 400)
        },
        isMutating: true,
        confidence: 0.84
      };
    }
    return {
      toolName: 'calendar_list_events',
      connector: 'calendar',
      args: { maxResults: 10 },
      isMutating: false,
      confidence: 0.89
    };
  }

  if (/\b(google\s+drive|my\s+drive|drive\s+files?)\b/i.test(text)) {
    const queryMatch = text.match(/(?:find|search|look\s+for|for)\s+["']?([^"'\n]{2,80})["']?/i);
    return {
      toolName: 'drive_search_files',
      connector: 'drive',
      args: { query: queryMatch?.[1]?.trim() || '', maxResults: 10 },
      isMutating: false,
      confidence: 0.88
    };
  }

  if (/\b(google\s+doc|document)\b/i.test(text) && isMutatingVerb) {
    const titleMatch = text.match(/(?:titled|named|called|about)\s*["']?([^"'\n]{2,100})["']?/i);
    return {
      toolName: 'docs_create_document',
      connector: 'docs',
      args: {
        title: titleMatch?.[1]?.trim() || 'Untitled Workspace Document',
        initialText: text.slice(0, 1500)
      },
      isMutating: true,
      confidence: 0.85
    };
  }

  if (/\b(google\s+tasks?|to-?do|task\s+list|add\s+(?:a\s+)?task|create\s+(?:a\s+)?task)\b/i.test(text)) {
    if (isMutatingVerb && !/\b(list|show|view|check)\b/i.test(text)) {
      const taskTitle = text
        .replace(/^(?:please\s+)?(?:add|create|make|set)\s+(?:a\s+)?(?:new\s+)?(?:google\s+)?task\s*(?:to|called|titled|:)?\s*/i, '')
        .trim()
        .slice(0, 120);
      return {
        toolName: 'tasks_create_task',
        connector: 'tasks',
        args: { title: taskTitle || 'New Workspace Task' },
        isMutating: true,
        confidence: 0.87
      };
    }
    return {
      toolName: 'tasks_list_tasks',
      connector: 'tasks',
      args: { maxResults: 15 },
      isMutating: false,
      confidence: 0.87
    };
  }

  if (/\b(note|notes)\b/i.test(text) && /\b(workspace|my\s+notes?|list|show|create|add|save|delete|remove)\b/i.test(text)) {
    if (/\b(delete|remove)\b/i.test(text)) {
      const idMatch = text.match(/\b(note_[a-zA-Z0-9_-]+)\b/);
      if (idMatch) {
        return {
          toolName: 'notes_delete_note',
          connector: 'notes',
          args: { noteId: idMatch[1] },
          isMutating: true,
          confidence: 0.9
        };
      }
      return {
        toolName: 'notes_list_notes',
        connector: 'notes',
        args: {},
        isMutating: false,
        confidence: 0.8
      };
    }

    if (/\b(create|add|save|write)\b/i.test(text)) {
      const cleaned = text
        .replace(/^(?:please\s+)?(?:create|add|save|write)\s+(?:a\s+)?(?:new\s+)?note\s*(?:about|titled|called|:)?\s*/i, '')
        .trim();
      return {
        toolName: 'notes_create_note',
        connector: 'notes',
        args: {
          title: (cleaned.split(/[:.\n]/)[0] || 'Workspace Note').slice(0, 80),
          content: cleaned || text.slice(0, 800),
          tag: 'workspace'
        },
        isMutating: true,
        confidence: 0.88
      };
    }

    return {
      toolName: 'notes_list_notes',
      connector: 'notes',
      args: {},
      isMutating: false,
      confidence: 0.88
    };
  }

  return undefined;
}

async function refineMutatingArgsWithFastExtractor(
  userMessage: string,
  intent: ExtractedToolIntent,
  abortSignal?: AbortSignal
): Promise<ExtractedToolIntent> {
  if (!intent.isMutating) return intent;
  const groqCfg = getOpenAICompatibleGatewayConfig('groq');
  if (!groqCfg) return intent;
  throwIfAborted(abortSignal);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_800);
  const signal = mergeAbortSignals([controller.signal, abortSignal]);
  try {
    const schemaHint =
      intent.toolName === 'gmail_send_email' || intent.toolName === 'gmail_create_draft'
        ? '{"to":"string","subject":"string","body":"string"}'
        : intent.toolName === 'calendar_create_event'
          ? `{"summary":"string","startIso":"ISO-8601 datetime (now=${new Date().toISOString()})","endIso":"ISO-8601 datetime","description":"string"}`
          : intent.toolName === 'docs_create_document'
            ? '{"title":"string","initialText":"string"}'
            : intent.toolName === 'tasks_create_task'
              ? '{"title":"string","notes":"string"}'
              : intent.toolName === 'notes_create_note'
                ? '{"title":"string","content":"string","tag":"string"}'
                : '{"noteId":"string"}';

    const res = await abortableFetch(`${groqCfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: groqCfg.headers,
      signal,
      body: JSON.stringify({
        model: 'qwen/qwen3.8-27b',
        temperature: 0,
        max_tokens: 320,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Extract strict JSON arguments for tool "${intent.toolName}" matching schema ${schemaHint}. Output valid JSON object only.`
          },
          { role: 'user', content: userMessage.slice(0, 1500) }
        ]
      })
    });

    if (!res.ok) return intent;
    const payload = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const rawJson = payload.choices?.[0]?.message?.content?.trim();
    if (!rawJson) return intent;
    const parsedArgs = JSON.parse(rawJson) as Record<string, unknown>;
    if (parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs)) {
      return {
        ...intent,
        args: { ...intent.args, ...parsedArgs }
      };
    }
    return intent;
  } catch {
    return intent;
  } finally {
    clearTimeout(timer);
  }
}

export async function classifyAndExtractIntent(params: {
  userMessage: string;
  history?: Array<{ role: string; content: string }>;
  connectedProviders?: ConnectorId[];
  refineMutatingArgs?: boolean;
  abortSignal?: AbortSignal;
}): Promise<OrchestrationDecision> {
  throwIfAborted(params.abortSignal);
  const startedAt = performance.now();
  const prompt = (params.userMessage || '').trim();
  const history = params.history || [];
  const connectedProviders = params.connectedProviders || ['system', 'search', 'maps', 'notes'];

  if (!onnxWarmupStarted && process.env.PRYZMIUM_ENABLE_ONNX === 'true') {
    void warmOrchestratorClassifier();
  }

  const urls = extractSafeUrlsFromText(prompt);
  const scores: Record<TaskDomain, number> = {
    coding_backend: 0,
    ui_design_frontend: 0,
    deep_reasoning_security: 0,
    writing_editorial: 0,
    workspace_action: 0,
    fast_chat: 0
  };

  for (const domain of Object.keys(DOMAIN_PATTERNS) as TaskDomain[]) {
    const pattern = DOMAIN_PATTERNS[domain];
    if (pattern.strong.test(prompt)) {
      scores[domain] += 0.65;
    }
    if (pattern.moderate.test(prompt)) {
      scores[domain] += 0.28;
    }
  }

  if (prompt.length <= 45 && scores.coding_backend === 0 && scores.ui_design_frontend === 0 && scores.workspace_action === 0) {
    scores.fast_chat += 0.35;
  }

  const deterministicWorkspaceIntent = extractWorkspaceIntentDeterministic(prompt, connectedProviders);
  if (deterministicWorkspaceIntent) {
    scores.workspace_action += 0.7;
  }

  let classifierEngine: 'onnx+heuristic' | 'heuristic' = 'heuristic';
  if (onnxZeroShotPipeline && prompt.length > 0) {
    try {
      const candidateLabels = DOMAIN_LABEL_MAP.map((d) => d.label);
      const onnxRes = await Promise.race([
        onnxZeroShotPipeline(prompt.slice(0, 700), candidateLabels, { multi_label: false }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 22))
      ]);
      if (onnxRes && Array.isArray(onnxRes.labels)) {
        classifierEngine = 'onnx+heuristic';
        onnxRes.labels.forEach((lbl, idx) => {
          const match = DOMAIN_LABEL_MAP.find((d) => d.label === lbl);
          if (match) {
            scores[match.domain] += (onnxRes.scores[idx] || 0) * 0.55;
          }
        });
      }
    } catch {
      classifierEngine = 'heuristic';
    }
  }

  let topDomain: TaskDomain = 'fast_chat';
  let topScore = -1;
  let secondScore = 0;

  for (const [domain, val] of Object.entries(scores) as Array<[TaskDomain, number]>) {
    if (val > topScore) {
      secondScore = topScore > 0 ? topScore : 0;
      topScore = val;
      topDomain = domain;
    } else if (val > secondScore) {
      secondScore = val;
    }
  }

  if (topScore <= 0.15) {
    topDomain = prompt.length > 180 ? 'deep_reasoning_security' : 'fast_chat';
    topScore = 0.55;
  }

  const complexityScore = computePromptComplexityScore(prompt, history.length, topDomain);

  let extractedToolIntent =
    topDomain === 'workspace_action' || deterministicWorkspaceIntent?.isMutating
      ? deterministicWorkspaceIntent
      : undefined;

  if (extractedToolIntent?.isMutating && params.refineMutatingArgs !== false) {
    extractedToolIntent = await refineMutatingArgsWithFastExtractor(
      prompt,
      extractedToolIntent,
      params.abortSignal
    );
  }

  if (extractedToolIntent?.isMutating) {
    topDomain = 'workspace_action';
  }

  const requiresHitlConfirmation = Boolean(extractedToolIntent?.isMutating);
  const needsSearchGrounding =
    urls.length > 0 ||
    (!requiresHitlConfirmation &&
      (SEARCH_GROUNDING_STRONG_PATTERN.test(prompt) ||
        /\b(api\s+reference|npm\s+package|latest\s+docs|release\s+date|2026\s+syntax)\b/i.test(prompt)));

  let finalComplexityScore = complexityScore;
  if (
    needsSearchGrounding &&
    topDomain === 'fast_chat' &&
    !DOMAIN_PATTERNS.fast_chat.strong.test(prompt)
  ) {
    topDomain = 'deep_reasoning_security';
    finalComplexityScore = computePromptComplexityScore(prompt, history.length, topDomain);
  }

  const candidateRoutes = resolveSpecialistRoutesForDomain(topDomain, finalComplexityScore);
  const selectedRoute = candidateRoutes[0];
  const confidenceMargin = Math.max(0.5, Math.min(0.99, Number((0.55 + (topScore - secondScore) * 0.45).toFixed(2))));
  const routingLatencyMs = Math.max(1, Math.round(performance.now() - startedAt));

  return {
    domain: topDomain,
    confidence: confidenceMargin,
    needsSearchGrounding,
    needsUrlContext: urls,
    requiresHitlConfirmation,
    complexityScore: finalComplexityScore,
    selectedRoute,
    candidateRoutes,
    ...(extractedToolIntent ? { extractedToolIntent } : {}),
    routingLatencyMs,
    classifierEngine
  };
}
