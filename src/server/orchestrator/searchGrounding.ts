import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { throwIfAborted } from '../../lib/security/abort.ts';
import { safeFetchText } from '../../lib/security/ssrf.ts';
import { wrapUntrustedToolData } from '../../lib/security/untrusted.ts';

export interface GroundedSourceItem {
  title: string;
  uri: string;
}

export interface SearchGroundingResult {
  ok: boolean;
  queries: string[];
  answer: string;
  sources: GroundedSourceItem[];
  groundedSourcesCount: number;
  compactGroundingXml: string;
  durationMs: number;
  modelUsed: string;
}

let groundingClient: GoogleGenAI | null = null;
let cachedGroundingKey = '';

function sanitizeGeminiKey(): string {
  return (process.env.GEMINI_API_KEY || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

function getGroundingClient(): GoogleGenAI {
  const apiKey = sanitizeGeminiKey();
  if (!groundingClient || cachedGroundingKey !== apiKey) {
    cachedGroundingKey = apiKey;
    groundingClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });
  }
  return groundingClient;
}

export async function safeExternalFetchUrl(
  rawUrl: string,
  abortSignal?: AbortSignal
): Promise<{
  ok: boolean;
  url: string;
  excerpt: string;
}> {
  const fetched = await safeFetchText(rawUrl, {
    timeoutMs: 5_500,
    maxBytes: 512 * 1024,
    userAgent: 'PryzmiumSafeFetch/1.0',
    abortSignal
  });
  if (!fetched.ok) {
    return { ok: false, url: fetched.url || rawUrl, excerpt: '' };
  }
  const plain = fetched.text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1800);
  return { ok: true, url: fetched.url, excerpt: plain };
}

export async function executeSearchGrounding(params: {
  query: string;
  urls?: string[];
  timeoutMs?: number;
  abortSignal?: AbortSignal;
}): Promise<SearchGroundingResult> {
  throwIfAborted(params.abortSignal);
  const start = Date.now();
  const urls = Array.isArray(params.urls) ? params.urls.slice(0, 4) : [];
  const timeoutMs = params.timeoutMs || 10_000;
  const cleanQuery = params.query.replace(/\s+/g, ' ').trim().slice(0, 320);
  const liveDateUtc = new Date().toISOString().slice(0, 10);

  if (!process.env.GEMINI_API_KEY?.trim()) {
    return {
      ok: false,
      queries: [],
      answer: '',
      sources: [],
      groundedSourcesCount: 0,
      compactGroundingXml: '',
      durationMs: Date.now() - start,
      modelUsed: 'none'
    };
  }

  const totalBudgetMs = Math.min(params.timeoutMs || 9_000, 10_000);
  const ai = getGroundingClient();
  const candidateModels = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
  const groundingTools: Array<Record<string, unknown>> = [{ googleSearch: {} }];
  if (urls.length > 0) {
    groundingTools.push({ urlContext: {} });
  }

  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
  let modelUsed = candidateModels[0];

  for (let idx = 0; idx < candidateModels.length; idx++) {
    const candidateModel = candidateModels[idx];
    throwIfAborted(params.abortSignal);
    const remainingBudgetMs = totalBudgetMs - (Date.now() - start);
    if (remainingBudgetMs < 1_500) break;
    const attemptBudgetMs =
      idx === 0 && candidateModels.length > 1
        ? Math.min(remainingBudgetMs, 4_500)
        : remainingBudgetMs;
    const thinkingConfig =
      candidateModel === 'gemini-4-hydrogen'
        ? { thinkingLevel: ThinkingLevel.LOW }
        : undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      response = await Promise.race([
        ai.models.generateContent({
          model: candidateModel,
          contents: cleanQuery,
          config: {
            tools: groundingTools,
            ...(thinkingConfig ? { thinkingConfig } : {}),
            ...(params.abortSignal ? { abortSignal: params.abortSignal } : {})
          }
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Search grounding timed out after ${attemptBudgetMs}ms`)),
            attemptBudgetMs
          );
        })
      ]);
      modelUsed = candidateModel;
      break;
    } catch (err) {
      response = null;
      const errMsg = err instanceof Error ? err.message : '';
      if (/401|403|PERMISSION_DENIED|API key/i.test(errMsg)) {
        break;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const sources: GroundedSourceItem[] = [];
  const seenUris = new Set<string>();
  const webSearchQueries: string[] = [];

  if (response) {
    const metadata = response.candidates?.[0]?.groundingMetadata as
      | {
          webSearchQueries?: string[];
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        }
      | undefined;

    if (Array.isArray(metadata?.webSearchQueries)) {
      for (const q of metadata.webSearchQueries) {
        if (typeof q === 'string' && q.trim()) {
          webSearchQueries.push(q.trim());
        }
      }
    }

    if (Array.isArray(metadata?.groundingChunks)) {
      for (const chunk of metadata.groundingChunks) {
        const uri = chunk?.web?.uri?.trim();
        if (uri && !seenUris.has(uri)) {
          seenUris.add(uri);
          sources.push({
            title: (chunk.web?.title || uri).trim(),
            uri
          });
        }
      }
    }
  }

  let urlExcerpts = '';
  if (urls.length > 0 && sources.length === 0) {
    const fetched = await Promise.all(urls.map((u) => safeExternalFetchUrl(u, params.abortSignal)));
    const validFetches = fetched.filter((item) => item.ok && item.excerpt);
    for (const item of validFetches) {
      if (!seenUris.has(item.url)) {
        seenUris.add(item.url);
        sources.push({ title: item.url, uri: item.url });
      }
    }
    urlExcerpts = validFetches
      .map((item) => `URL (${item.url}): ${item.excerpt}`)
      .join('\n\n')
      .slice(0, 2600);
  }

  const answerText = (response?.text || urlExcerpts || '').trim().slice(0, 2600);
  const topSources = sources.slice(0, 8);
  const queriesSummary = webSearchQueries.length > 0 ? webSearchQueries : [cleanQuery];

  const groundingBody =
    answerText || topSources.length > 0
      ? [
          `date=${liveDateUtc}`,
          `queries=${queriesSummary.join(' | ')}`,
          answerText ? `facts:\n${answerText}` : '',
          topSources.length > 0
            ? `sources:\n${topSources.map((s) => `- ${s.title}: ${s.uri}`).join('\n')}`
            : ''
        ]
          .filter(Boolean)
          .join('\n')
      : '';
  const compactGroundingXml = groundingBody
    ? wrapUntrustedToolData('web_grounding', groundingBody)
    : '';

  return {
    ok: Boolean(compactGroundingXml),
    queries: queriesSummary,
    answer: answerText,
    sources: topSources,
    groundedSourcesCount: topSources.length,
    compactGroundingXml,
    durationMs: Date.now() - start,
    modelUsed
  };
}
