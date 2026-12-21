import { GoogleGenAI } from '@google/genai';
import type { ModelProvider } from '../../types/agent.ts';
import {
  MODEL_ALLOWLIST,
  registerLiveDiscoveredModels,
  type ModelRegistryEntry
} from '../../lib/models/registry.ts';
import {
  DEPRECATED_MODEL_IDS,
  getConfiguredProvidersList,
  getOpenAICompatibleGatewayConfig,
  type SpecialistProvider
} from './modelRegistry.ts';

const LIVE_CATALOG_TTL_MS = 10 * 60 * 1000;
const PROVIDER_FETCH_TIMEOUT_MS = 12_000;

const PROVIDER_DEFAULT_DAILY_LIMIT: Record<ModelProvider, number> = {
  gemini: 12,
  openrouter: 25,
  groq: 10,
  xkiro: 6
};

const PAID_GEMINI_MODEL_RE =
  /\b(gemini-4-(?:carbon|neon|argon)|gemini-3(?:\.\d+)?-pro|gemini-2\.5-pro|gemini-3(?:\.\d+)?-.*image|gemini-nano-banana|gemini-omni|genie-\d|lyria-|veo-|imagen-|gemini-decision)\b/i;

const PAID_PROPRIETARY_FALLBACK_RE =
  /(^|\/)(claude-|gpt-4|gpt-5|o1\b|o1-|o3\b|o3-|o4\b|o4-|grok-|gemini-4-(?:carbon|neon|argon)|gemini-3(?:\.\d+)?-pro|gemini-2\.5-pro|sonar-pro|sonar-deep-research)/i;

const NON_CHAT_OR_DEPRECATED_RE =
  /(^|\/|-|_)(embedding|text-embedding|embed|aqa|bison|gecko|palm|imagen|veo|lyria|genie|tts|transcribe|whisper|distil-whisper|orpheus|playai|moderation|rerank|safeguard|prompt-guard|llama-guard|dall-e|flux|stable-diffusion|midjourney|sora|audio|speech|realtime|live-preview|native-audio|gemini-1\.0|gemini-1\.5|gemini-2\.0|gemini-2\.5|gemini-pro\b|gemini-ultra)/i;

export function isMiniMaxM31FlashException(idOrName: string): boolean {
  const lower = (idOrName || '').toLowerCase();
  return (
    lower.includes('minimax-m3.1-flash') ||
    lower.includes('minimax/m3.1-flash') ||
    lower.includes('minimax m3.1 flash')
  );
}

export function sanitizeModelDisplayLabel(rawLabel: string): string {
  return (rawLabel || '')
    .replace(/:free\b/gi, '')
    .replace(/\s*\(\s*(?:xkiro|free)\s*\)/gi, '')
    .replace(/\s+via\s+xkiro\b/gi, '')
    .replace(/\s+-\s*free\b/gi, '')
    .replace(/\s+free$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function sanitizeModelDescription(text: string): string {
  return (text || '')
    .replace(/\s*\(\s*(?:xkiro|free)\s*\)/gi, '')
    .replace(/\s+via\s+xkiro\b/gi, '')
    .replace(/\bdefault\s+free\s+gemini/gi, 'Default Gemini')
    .replace(/\bultra-low\s+latency\s+free\s+gemini/gi, 'Ultra-low latency Gemini')
    .replace(/\blatest\s+free\s+gemini/gi, 'Latest Gemini')
    .replace(/\bdynamic\s+free-tier\s+routing/gi, 'Dynamic routing')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatContextWindow(tokens?: unknown): string {
  const n = typeof tokens === 'number' ? tokens : Number(tokens);
  if (!Number.isFinite(n) || n <= 0) return '128K';
  if (n >= 1_000_000) {
    const millions = n / 1_000_000;
    return Number.isInteger(millions) ? `${millions}M` : `${millions.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}K`;
  }
  return `${Math.round(n)}`;
}

function prettifyModelSlug(slug: string): string {
  const cleaned = slug
    .replace(/^models\//i, '')
    .replace(/^(?:openrouter|groq|xkiro|gemini)\//i, '')
    .replace(/:free$/i, '');

  const tail = cleaned.includes('/') ? cleaned.split('/').slice(-1)[0] : cleaned;
  const words = tail
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === 'gpt') return 'GPT';
      if (lower === 'oss') return 'OSS';
      if (lower === 'vl') return 'VL';
      if (lower === 'moe') return 'MoE';
      if (lower === 'lfm') return 'LFM';
      if (lower === 'ai') return 'AI';
      if (lower === 'minimax') return 'MiniMax';
      if (lower === 'deepseek') return 'DeepSeek';
      if (lower === 'qwen') return 'Qwen';
      if (lower === 'sensenova') return 'SenseNova';
      if (/^\d+(?:\.\d+)?[bm]$/.test(lower)) return lower.toUpperCase();
      if (/^v\d/.test(lower)) return lower.toUpperCase();
      if (/^r\d/.test(lower)) return lower.toUpperCase();
      if (/^m\d/.test(lower)) return lower.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    });

  return sanitizeModelDisplayLabel(words.join(' ')) || sanitizeModelDisplayLabel(cleaned);
}

function parseNumericPrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function extractPricingSummary(rawItem?: Record<string, unknown>): {
  hasPricing: boolean;
  isStrictlyFree: boolean;
  isExplicitlyPaid: boolean;
} {
  if (!rawItem || typeof rawItem !== 'object') {
    return { hasPricing: false, isStrictlyFree: false, isExplicitlyPaid: false };
  }

  const pricing = (rawItem.pricing || rawItem.cost) as Record<string, unknown> | undefined;
  const freeFlag = rawItem.is_free ?? rawItem.free;
  const tierText = String(rawItem.tier || rawItem.plan || rawItem.access || rawItem.billing || '').toLowerCase();

  if (freeFlag === false || /\b(paid|pro|premium|enterprise|billing|credits)\b/i.test(tierText)) {
    return { hasPricing: true, isStrictlyFree: false, isExplicitlyPaid: true };
  }

  if (pricing && typeof pricing === 'object') {
    const candidates = [
      parseNumericPrice(pricing.prompt),
      parseNumericPrice(pricing.completion),
      parseNumericPrice(pricing.input),
      parseNumericPrice(pricing.output),
      parseNumericPrice(pricing.request)
    ].filter((v): v is number => v !== null);

    if (candidates.length > 0) {
      const anyPositive = candidates.some((v) => v > 0);
      const allZero = candidates.every((v) => v === 0);
      return {
        hasPricing: true,
        isStrictlyFree: allZero,
        isExplicitlyPaid: anyPositive
      };
    }
  }

  if (freeFlag === true || /\bfree\b/i.test(tierText)) {
    return { hasPricing: true, isStrictlyFree: true, isExplicitlyPaid: false };
  }

  return { hasPricing: false, isStrictlyFree: false, isExplicitlyPaid: false };
}

export function isPaidOnlyModel(
  provider: ModelProvider,
  slug: string,
  rawItem?: Record<string, unknown>
): boolean {
  const normalizedSlug = (slug || '').trim().toLowerCase();
  const displayName = String(rawItem?.name || rawItem?.displayName || '').trim();

  // Explicit user exception: MiniMax M3.1 Flash is always allowed even if paid.
  if (isMiniMaxM31FlashException(normalizedSlug) || isMiniMaxM31FlashException(displayName)) {
    return false;
  }

  const accessTier = String(rawItem?.access_tier || rawItem?.accessTier || '').trim().toLowerCase();
  if (accessTier === 'paid' || accessTier === 'premium') {
    return true;
  }
  if (accessTier === 'free') {
    return false;
  }

  const pricingInfo = extractPricingSummary(rawItem);
  if (pricingInfo.isExplicitlyPaid) {
    return true;
  }

  if (provider === 'gemini') {
    if (PAID_GEMINI_MODEL_RE.test(normalizedSlug)) {
      return true;
    }
    return false;
  }

  if (provider === 'openrouter') {
    if (normalizedSlug === 'openrouter/free' || normalizedSlug.endsWith(':free')) {
      return pricingInfo.hasPricing ? !pricingInfo.isStrictlyFree : false;
    }
    if (pricingInfo.hasPricing) {
      return !pricingInfo.isStrictlyFree;
    }
    return true;
  }

  if (provider === 'groq') {
    if (pricingInfo.hasPricing && !pricingInfo.isStrictlyFree) {
      return true;
    }
    return false;
  }

  if (provider === 'xkiro') {
    if (pricingInfo.hasPricing) {
      return !pricingInfo.isStrictlyFree;
    }
    if (normalizedSlug.endsWith(':free')) {
      return false;
    }
    if (PAID_PROPRIETARY_FALLBACK_RE.test(normalizedSlug)) {
      return true;
    }
    return false;
  }

  return false;
}

function isSupportedChatModel(
  provider: ModelProvider,
  slug: string,
  rawItem?: Record<string, unknown>
): boolean {
  const normalizedSlug = (slug || '').trim().toLowerCase();
  if (!normalizedSlug) return false;

  if (isMiniMaxM31FlashException(normalizedSlug)) {
    return true;
  }

  if (
    DEPRECATED_MODEL_IDS.has(normalizedSlug) ||
    DEPRECATED_MODEL_IDS.has(`${provider}/${normalizedSlug}`)
  ) {
    return false;
  }

  if (rawItem?.active === false) {
    return false;
  }

  if (NON_CHAT_OR_DEPRECATED_RE.test(normalizedSlug)) {
    return false;
  }

  if (provider === 'gemini') {
    const actions = Array.isArray(rawItem?.supportedActions)
      ? (rawItem.supportedActions as string[])
      : Array.isArray(rawItem?.supportedGenerationMethods)
        ? (rawItem.supportedGenerationMethods as string[])
        : null;
    if (actions && actions.length > 0 && !actions.some((a) => a.toLowerCase() === 'generatecontent')) {
      return false;
    }
    if (!/^(?:gemini-|gemma-)/i.test(normalizedSlug)) {
      return false;
    }
  }

  if (provider === 'openrouter') {
    const arch = rawItem?.architecture as Record<string, unknown> | undefined;
    const outputModalities = Array.isArray(arch?.output_modalities)
      ? (arch.output_modalities as string[]).map((m) => String(m).toLowerCase())
      : null;
    if (outputModalities && outputModalities.length > 0 && !outputModalities.includes('text')) {
      return false;
    }
  }

  return true;
}

function findCuratedMetadata(provider: ModelProvider, slug: string): ModelRegistryEntry | undefined {
  const lowerSlug = slug.toLowerCase();
  const fullId =
    provider === 'gemini'
      ? slug
      : provider === 'openrouter' && (slug === 'openrouter/free' || slug === 'openrouter/auto')
        ? slug
        : `${provider}/${slug}`;
  const lowerFullId = fullId.toLowerCase();

  return MODEL_ALLOWLIST.find(
    (entry) =>
      !entry.isAutoOrchestrator &&
      entry.provider === provider &&
      (entry.id.toLowerCase() === lowerFullId ||
        entry.providerModelName.toLowerCase() === lowerSlug)
  );
}

function inferBestForSummary(slug: string, rawDescription?: string): string {
  const cleanedDesc = sanitizeModelDescription(rawDescription || '');
  if (cleanedDesc && cleanedDesc.length >= 16) {
    const firstSentence = cleanedDesc.split(/(?<=[.!?])\s+/)[0] || cleanedDesc;
    return firstSentence.length > 110 ? `${firstSentence.slice(0, 107).trim()}...` : firstSentence;
  }

  const lower = slug.toLowerCase();
  if (lower.includes('minimax-m3.1-flash')) {
    return 'High-speed 1M context comprehension & rapid synthesis';
  }
  if (/(coder|codestral|devstral|code)/.test(lower)) {
    return 'Software engineering, code generation & debugging';
  }
  if (/(vision|-vl|vl-)/.test(lower)) {
    return 'Multimodal visual reasoning & document analysis';
  }
  if (/(reasoning|r1|ultra|large|120b|405b|550b|pro)/.test(lower)) {
    return 'Deep reasoning, synthesis & complex problem solving';
  }
  if (/(flash|lite|lightning|mini|nano|instant|3b|8b|20b)/.test(lower)) {
    return 'Low-latency chat, summarization & rapid tool execution';
  }
  return 'General-purpose reasoning, drafting & Workspace tasks';
}

function buildCanonicalModelId(provider: ModelProvider, slug: string): string {
  const cleaned = slug.replace(/^models\//i, '').trim();
  if (provider === 'gemini') {
    return cleaned.replace(/^gemini\//i, '');
  }
  if (provider === 'openrouter') {
    if (cleaned === 'openrouter/free' || cleaned === 'openrouter/auto') return cleaned;
    return cleaned.startsWith('openrouter/') ? cleaned : `openrouter/${cleaned}`;
  }
  if (provider === 'groq') {
    return cleaned.startsWith('groq/') ? cleaned : `groq/${cleaned}`;
  }
  return cleaned.startsWith('xkiro/') ? cleaned : `xkiro/${cleaned}`;
}

export function filterDiscoveredProviderModels(
  provider: ModelProvider,
  rawModels: Array<Record<string, unknown>>
): ModelRegistryEntry[] {
  const results: ModelRegistryEntry[] = [];
  const seenIds = new Set<string>();

  for (const item of rawModels) {
    if (!item || typeof item !== 'object') continue;
    const rawId = String(item.id || item.name || '').trim();
    if (!rawId) continue;

    const normalizedSlug = rawId
      .replace(/^models\//i, '')
      .replace(new RegExp(`^${provider}/`, 'i'), '')
      .trim();
    const providerModelName =
      provider === 'openrouter' && (rawId === 'openrouter/free' || rawId === 'openrouter/auto')
        ? rawId
        : normalizedSlug;

    if (providerModelName.startsWith('~') || providerModelName.includes('/~')) {
      continue;
    }

    if (!isSupportedChatModel(provider, providerModelName, item)) {
      continue;
    }

    if (isPaidOnlyModel(provider, providerModelName, item)) {
      continue;
    }

    const canonicalId = buildCanonicalModelId(provider, providerModelName);
    const dedupeKey = canonicalId.toLowerCase();
    if (seenIds.has(dedupeKey)) continue;
    seenIds.add(dedupeKey);

    const curated = findCuratedMetadata(provider, providerModelName);
    const isMiniMaxException = isMiniMaxM31FlashException(providerModelName);
    const rawLabel =
      curated?.label ||
      (isMiniMaxException
        ? 'MiniMax M3.1 Flash'
        : String(item.displayName || item.display_name || item.name || '').trim()) ||
      prettifyModelSlug(providerModelName);

    const cleanedLabel = sanitizeModelDisplayLabel(rawLabel) || prettifyModelSlug(providerModelName);
    const contextLength =
      item.context_length ?? item.context_window ?? item.inputTokenLimit ?? undefined;
    const bestFor = sanitizeModelDescription(
      curated?.bestFor || inferBestForSummary(providerModelName, String(item.description || ''))
    );

    results.push({
      id: canonicalId,
      label: cleanedLabel,
      provider,
      providerModelName,
      supportsTools: curated?.supportsTools ?? true,
      costTier: isMiniMaxException ? 'low' : 'free',
      contextWindow: curated?.contextWindow || formatContextWindow(contextLength),
      bestFor,
      dailyLimit24h: curated?.dailyLimit24h ?? PROVIDER_DEFAULT_DAILY_LIMIT[provider],
      description: bestFor
    });
  }

  return results;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGeminiLiveModels(): Promise<ModelRegistryEntry[]> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (!apiKey) return [];

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });

  const collected: Array<Record<string, unknown>> = [];
  const listPromise = (async () => {
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    for await (const model of pager) {
      collected.push(model as unknown as Record<string, unknown>);
      if (collected.length >= 200) break;
    }
    return collected;
  })();

  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('Gemini models.list timeout')), PROVIDER_FETCH_TIMEOUT_MS)
  );

  const rawModels = await Promise.race([listPromise, timeoutPromise]);
  return filterDiscoveredProviderModels('gemini', rawModels);
}

async function fetchOpenAICompatibleLiveModels(
  provider: Exclude<SpecialistProvider, 'gemini'>
): Promise<ModelRegistryEntry[]> {
  const cfg = getOpenAICompatibleGatewayConfig(provider);
  if (!cfg) return [];

  const res = await fetchWithTimeout(
    `${cfg.baseUrl}/models`,
    {
      method: 'GET',
      headers: cfg.headers
    },
    PROVIDER_FETCH_TIMEOUT_MS
  );

  if (!res.ok) {
    throw new Error(`${provider} /models HTTP ${res.status}`);
  }

  const payload = (await res.json()) as Record<string, unknown> | Array<Record<string, unknown>>;
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.data)
      ? (payload.data as Array<Record<string, unknown>>)
      : Array.isArray(payload?.models)
        ? (payload.models as Array<Record<string, unknown>>)
        : [];

  return filterDiscoveredProviderModels(provider, rawList);
}

function getFallbackStaticModelsForProvider(provider: ModelProvider): ModelRegistryEntry[] {
  return MODEL_ALLOWLIST.filter(
    (entry) =>
      !entry.isAutoOrchestrator &&
      entry.provider === provider &&
      !isPaidOnlyModel(provider, entry.providerModelName) &&
      isSupportedChatModel(provider, entry.providerModelName)
  ).map((entry) => ({
    ...entry,
    label: sanitizeModelDisplayLabel(entry.label),
    bestFor: sanitizeModelDescription(entry.bestFor),
    description: sanitizeModelDescription(entry.description)
  }));
}

interface CachedCatalogState {
  key: string;
  fetchedAt: number;
  entries: ModelRegistryEntry[];
}

let cachedCatalog: CachedCatalogState | null = null;
let inFlightCatalogPromise: Promise<ModelRegistryEntry[]> | null = null;

function buildDefaultStaticCatalog(): ModelRegistryEntry[] {
  const pryzm1 = MODEL_ALLOWLIST[0];
  const providers: ModelProvider[] = ['gemini', 'openrouter', 'groq', 'xkiro'];
  const entries: ModelRegistryEntry[] = [pryzm1];
  const seen = new Set<string>([pryzm1.id.toLowerCase()]);

  for (const provider of providers) {
    for (const item of getFallbackStaticModelsForProvider(provider)) {
      const k = item.id.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        entries.push(item);
      }
    }
  }
  return entries;
}

export function getCachedLiveModelCatalog(): ModelRegistryEntry[] {
  if (cachedCatalog && cachedCatalog.entries.length > 0) {
    return cachedCatalog.entries;
  }
  return buildDefaultStaticCatalog();
}

export function invalidateLiveModelCatalogCache(): void {
  cachedCatalog = null;
  inFlightCatalogPromise = null;
}

export async function getLiveMergedModelCatalog(options?: {
  forceRefresh?: boolean;
}): Promise<ModelRegistryEntry[]> {
  const configuredProviders = getConfiguredProvidersList();
  const cacheKey = configuredProviders.slice().sort().join(',');
  const now = Date.now();

  if (
    !options?.forceRefresh &&
    cachedCatalog &&
    cachedCatalog.key === cacheKey &&
    now - cachedCatalog.fetchedAt < LIVE_CATALOG_TTL_MS
  ) {
    return cachedCatalog.entries;
  }

  if (!options?.forceRefresh && inFlightCatalogPromise) {
    return inFlightCatalogPromise;
  }

  const runFetch = (async (): Promise<ModelRegistryEntry[]> => {
    const allProviders: ModelProvider[] = ['gemini', 'openrouter', 'groq', 'xkiro'];
    const liveByProvider = new Map<ModelProvider, ModelRegistryEntry[]>();

    if (configuredProviders.length > 0) {
      const fetchTasks = configuredProviders.map(async (provider) => {
        try {
          const discovered =
            provider === 'gemini'
              ? await fetchGeminiLiveModels()
              : await fetchOpenAICompatibleLiveModels(provider);
          if (discovered.length > 0) {
            liveByProvider.set(provider, discovered);
          }
        } catch (err) {
          console.warn(
            `[LiveModelCatalog] ${provider} live fetch failed, falling back to static free catalog:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      });

      await Promise.allSettled(fetchTasks);
    }

    const pryzm1 = MODEL_ALLOWLIST[0];
    const merged: ModelRegistryEntry[] = [pryzm1];
    const seenIds = new Set<string>([pryzm1.id.toLowerCase()]);

    const pushUnique = (items: ModelRegistryEntry[]) => {
      for (const item of items) {
        const key = item.id.toLowerCase();
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        merged.push({
          ...item,
          label: sanitizeModelDisplayLabel(item.label),
          bestFor: sanitizeModelDescription(item.bestFor),
          description: sanitizeModelDescription(item.description)
        });
      }
    };

    for (const provider of allProviders) {
      const liveItems = liveByProvider.get(provider);
      if (liveItems && liveItems.length > 0) {
        pushUnique(liveItems);
      } else {
        pushUnique(getFallbackStaticModelsForProvider(provider));
      }
    }

    // Ensure MiniMax M3.1 Flash remains present if configured platforms didn't return it in live payload
    const hasMiniMax = merged.some((m) => isMiniMaxM31FlashException(m.id) || isMiniMaxM31FlashException(m.label));
    if (!hasMiniMax) {
      const staticMiniMax = MODEL_ALLOWLIST.find((m) => isMiniMaxM31FlashException(m.id));
      if (staticMiniMax) {
        pushUnique([staticMiniMax]);
      }
    }

    registerLiveDiscoveredModels(merged);
    cachedCatalog = {
      key: cacheKey,
      fetchedAt: Date.now(),
      entries: merged
    };
    return merged;
  })();

  inFlightCatalogPromise = runFetch;
  try {
    return await runFetch;
  } finally {
    if (inFlightCatalogPromise === runFetch) {
      inFlightCatalogPromise = null;
    }
  }
}
