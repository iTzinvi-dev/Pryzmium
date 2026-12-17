import { GoogleGenAI, ThinkingLevel } from '@google/genai';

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

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host)
  );
}

export async function safeExternalFetchUrl(rawUrl: string): Promise<{
  ok: boolean;
  url: string;
  excerpt: string;
}> {
  try {
    const parsedUrl = new URL(rawUrl);
    if (parsedUrl.protocol !== 'https:') {
      return { ok: false, url: rawUrl, excerpt: '' };
    }
    if (parsedUrl.port && parsedUrl.port !== '443') {
      return { ok: false, url: rawUrl, excerpt: '' };
    }
    if (isPrivateOrBlockedHost(parsedUrl.hostname)) {
      return { ok: false, url: rawUrl, excerpt: '' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_500);
    try {
      const res = await fetch(parsedUrl.toString(), {
        signal: controller.signal,
        redirect: 'error',
        headers: { 'User-Agent': 'PryzmiumSafeFetch/1.0' }
      });
      if (!res.ok) {
        return { ok: false, url: parsedUrl.toString(), excerpt: '' };
      }
      const rawHtml = await res.text();
      const plain = rawHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1800);
      return { ok: true, url: parsedUrl.toString(), excerpt: plain };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { ok: false, url: rawUrl, excerpt: '' };
  }
}

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function executeSearchGrounding(params: {
  query: string;
  urls?: string[];
  timeoutMs?: number;
}): Promise<SearchGroundingResult> {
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
            ...(thinkingConfig ? { thinkingConfig } : {})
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
    const fetched = await Promise.all(urls.map((u) => safeExternalFetchUrl(u)));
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

  const compactGroundingXml =
    answerText || topSources.length > 0
      ? [
          `<verified_search_grounding date="${liveDateUtc}" queries="${escapeXmlAttribute(queriesSummary.join(' | '))}">`,
          answerText ? `<facts>\n${answerText}\n</facts>` : '',
          topSources.length > 0
            ? `<sources>\n${topSources.map((s) => `- ${s.title}: ${s.uri}`).join('\n')}\n</sources>`
            : '',
          `</verified_search_grounding>`
        ]
          .filter(Boolean)
          .join('\n')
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
