import https from 'node:https';
import net from 'node:net';
import { resolvePublicHttpsTarget } from '../lib/security/ssrf.ts';
import {
  ImageGenLimitError,
  refundImageGenerationSlot,
  reserveImageGenerationSlot
} from './image-quota.ts';

export type ImageAspectRatio = '1:1' | '16:9' | '9:16';

export interface GeneratedImagePayload {
  imageId: string;
  prompt: string;
  aspectRatio: ImageAspectRatio;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  dataUri: string;
  provider: 'cloudflare' | 'pollinations';
}

const MAX_IMAGE_BYTES = 5_000_000;
const MAX_DATA_URI_CHARS = 7_000_000;
const MAX_CLOUDFLARE_RESPONSE_BYTES = 10_000_000;
const FETCH_TIMEOUT_MS = 25_000;
const FLUX2_TIMEOUT_MS = 18_000;
const ALLOWED_IMAGE_HOSTS = new Set(['gen.pollinations.ai', 'image.pollinations.ai']);
const FLUX2_MODEL = '@cf/black-forest-labs/flux-2-klein-9b';
const FLUX1_MODEL = '@cf/black-forest-labs/flux-1-schnell';

const ASPECT_SIZES: Record<ImageAspectRatio, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 }
};

export function normalizeImagePrompt(raw: unknown): string {
  const prompt = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (prompt.length < 1) {
    throw new Error('An image prompt is required.');
  }
  if (prompt.length > 800) {
    throw new Error('Image prompt must be 800 characters or fewer.');
  }
  return prompt;
}

export function normalizeAspectRatio(raw: unknown): ImageAspectRatio {
  if (raw === '16:9' || raw === '9:16' || raw === '1:1') return raw;
  return '1:1';
}

export function normalizeImageSteps(raw: unknown): number {
  const steps = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(steps)) return 4;
  return Math.min(8, Math.max(1, Math.round(steps)));
}

function detectImageMime(bytes: Buffer): GeneratedImagePayload['mimeType'] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function toSafeImageDataUri(bytes: Buffer): { mimeType: GeneratedImagePayload['mimeType']; dataUri: string } {
  if (bytes.length < 32) {
    throw new Error('Image provider returned an empty image.');
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('Generated image exceeded the size limit.');
  }
  const mimeType = detectImageMime(bytes);
  if (!mimeType) {
    throw new Error('Image provider returned an unsupported image type.');
  }
  const dataUri = `data:${mimeType};base64,${bytes.toString('base64')}`;
  if (dataUri.length > MAX_DATA_URI_CHARS) {
    throw new Error('Generated image exceeded the size limit.');
  }
  return { mimeType, dataUri };
}

function readCloudflareEnv(name: 'CLOUDFLARE_ACCOUNT_ID' | 'CLOUDFLARE_API_TOKEN'): string {
  let value = (process.env[name] || '').trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function cloudflareConfigured(): boolean {
  return Boolean(readCloudflareEnv('CLOUDFLARE_ACCOUNT_ID') && readCloudflareEnv('CLOUDFLARE_API_TOKEN'));
}

function sanitizeCloudflareError(status: number, body: string): string {
  let code = '';
  let message = '';
  try {
    const parsed = JSON.parse(body) as {
      errors?: Array<{ code?: unknown; message?: unknown }>;
      error?: { code?: unknown; message?: unknown };
    };
    const first = parsed.errors?.[0] || parsed.error;
    if (first && (typeof first.code === 'string' || typeof first.code === 'number')) {
      code = String(first.code).slice(0, 40);
    }
    if (first && typeof first.message === 'string') {
      message = first.message.slice(0, 180);
    }
  } catch {
    // Keep the status-only log when Cloudflare does not return JSON.
  }
  const detail = [code, message].filter(Boolean).join(': ');
  return detail ? `status=${status} ${detail}` : `status=${status}`;
}

async function readResponseBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) {
    const fallback = Buffer.from(await response.arrayBuffer());
    if (fallback.length > maxBytes) throw new Error('Generated image exceeded the size limit.');
    return fallback;
  }
  const chunks: Buffer[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    received += chunk.length;
    if (received > maxBytes) {
      await reader.cancel();
      throw new Error('Generated image exceeded the size limit.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decodeBase64Image(value: string): Buffer {
  const trimmed = value.trim();
  const payload = trimmed.startsWith('data:image/') ? trimmed.slice(trimmed.indexOf(',') + 1) : trimmed;
  if (!payload) {
    throw new Error('Cloudflare image generation returned no image.');
  }
  return Buffer.from(payload, 'base64');
}

function extractCloudflareImageField(parsed: {
  success?: boolean;
  image?: unknown;
  result?: unknown;
  errors?: Array<{ message?: string }>;
}): string {
  if (parsed.success === false) {
    throw new Error(parsed.errors?.[0]?.message || 'Cloudflare image generation returned no image.');
  }
  if (typeof parsed.image === 'string' && parsed.image) return parsed.image;
  if (typeof parsed.result === 'string' && parsed.result) return parsed.result;
  if (parsed.result && typeof parsed.result === 'object') {
    const result = parsed.result as { image?: unknown; images?: unknown };
    if (typeof result.image === 'string' && result.image) return result.image;
    if (Array.isArray(result.images) && typeof result.images[0] === 'string' && result.images[0]) {
      return result.images[0];
    }
  }
  throw new Error(parsed.errors?.[0]?.message || 'Cloudflare image generation returned no image.');
}

async function parseCloudflareImageResponse(response: Response, bytes: Buffer): Promise<Buffer> {
  if (!response.ok) {
    const detail = sanitizeCloudflareError(response.status, bytes.toString('utf8'));
    console.error(`[generate_image] Cloudflare rejected the request (${detail}).`);
    throw new Error(`Cloudflare image generation failed with HTTP ${response.status}.`);
  }
  if (detectImageMime(bytes)) {
    return bytes;
  }
  const contentType = response.headers.get('content-type') || '';
  const text = bytes.toString('utf8').trim();
  if (contentType.includes('application/json') || text.startsWith('{')) {
    const parsed = JSON.parse(text) as {
      success?: boolean;
      image?: unknown;
      result?: unknown;
      errors?: Array<{ message?: string }>;
    };
    return decodeBase64Image(extractCloudflareImageField(parsed));
  }
  throw new Error('Cloudflare image generation returned an unsupported image payload.');
}

async function postCloudflareModel(params: {
  model: string;
  headers: Record<string, string>;
  body: BodyInit;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
}): Promise<Buffer> {
  const accountId = readCloudflareEnv('CLOUDFLARE_ACCOUNT_ID');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs || FETCH_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  params.abortSignal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${params.model}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${readCloudflareEnv('CLOUDFLARE_API_TOKEN')}`,
          ...params.headers
        },
        body: params.body,
        signal: controller.signal,
        redirect: 'error'
      }
    );
    const bytes = await readResponseBytes(response, MAX_CLOUDFLARE_RESPONSE_BYTES);
    return parseCloudflareImageResponse(response, bytes);
  } finally {
    clearTimeout(timer);
    params.abortSignal?.removeEventListener('abort', onAbort);
  }
}

async function generateWithFlux2Klein(params: {
  prompt: string;
  aspectRatio: ImageAspectRatio;
  abortSignal?: AbortSignal;
}): Promise<Buffer> {
  const size = ASPECT_SIZES[params.aspectRatio];
  const form = new FormData();
  form.append('prompt', params.prompt);
  form.append('width', String(size.width));
  form.append('height', String(size.height));
  const serialized = new Response(form);
  const contentType = serialized.headers.get('content-type');
  if (!contentType) {
    throw new Error('Cloudflare image generation could not serialize the FLUX.2 request.');
  }
  return postCloudflareModel({
    model: readCloudflareImageModel(),
    headers: { 'Content-Type': contentType },
    body: Buffer.from(await serialized.arrayBuffer()),
    abortSignal: params.abortSignal,
    timeoutMs: FLUX2_TIMEOUT_MS
  });
}

async function generateWithFlux1Schnell(params: {
  prompt: string;
  steps: number;
  abortSignal?: AbortSignal;
}): Promise<Buffer> {
  return postCloudflareModel({
    model: FLUX1_MODEL,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: params.prompt,
      steps: params.steps
    }),
    abortSignal: params.abortSignal
  });
}

function readCloudflareImageModel(): string {
  const override = (process.env.CLOUDFLARE_IMAGE_MODEL || '').trim().replace(/^["']|["']$/g, '');
  if (!override) return FLUX1_MODEL;
  return override.startsWith('@cf/') ? override : `@cf/${override.replace(/^\/+/, '')}`;
}

function usesFlux2Request(model: string): boolean {
  return model.includes('flux-2');
}

async function generateWithCloudflare(params: {
  prompt: string;
  aspectRatio: ImageAspectRatio;
  steps: number;
  abortSignal?: AbortSignal;
}): Promise<Buffer> {
  const model = readCloudflareImageModel();
  const runPrimary = async (): Promise<Buffer> => {
    if (usesFlux2Request(model)) {
      return generateWithFlux2Klein({
        prompt: params.prompt,
        aspectRatio: params.aspectRatio,
        abortSignal: params.abortSignal
      });
    }
    if (model === FLUX1_MODEL) {
      return generateWithFlux1Schnell({
        prompt: params.prompt,
        steps: params.steps,
        abortSignal: params.abortSignal
      });
    }
    return postCloudflareModel({
      model,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: params.prompt,
        steps: params.steps
      }),
      abortSignal: params.abortSignal
    });
  };

  try {
    const bytes = await runPrimary();
    toSafeImageDataUri(bytes);
    return bytes;
  } catch (error) {
    if (params.abortSignal?.aborted) throw error;
    if (model === FLUX1_MODEL) throw error;
    const reason = error instanceof Error ? error.message : 'Cloudflare image generation failed.';
    console.error(`[generate_image] ${model} failed (${reason.slice(0, 180)}); falling back to FLUX.1 schnell.`);
    const fallback = await generateWithFlux1Schnell({
      prompt: params.prompt,
      steps: params.steps,
      abortSignal: params.abortSignal
    });
    toSafeImageDataUri(fallback);
    return fallback;
  }
}

async function fetchAllowedImageBytes(
  rawUrl: string,
  headers: Record<string, string>,
  abortSignal?: AbortSignal
): Promise<Buffer> {
  const target = await resolvePublicHttpsTarget(rawUrl);
  if (!ALLOWED_IMAGE_HOSTS.has(target.hostname)) {
    throw new Error('Image host is not allowed.');
  }
  const ip = target.addresses[0];
  const hostnameIsIp = net.isIP(target.hostname) !== 0;
  const path = `${target.url.pathname || '/'}${target.url.search}`;

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: ip,
        servername: hostnameIsIp ? undefined : target.hostname,
        method: 'GET',
        path,
        timeout: FETCH_TIMEOUT_MS,
        rejectUnauthorized: true,
        headers: {
          Host: hostnameIsIp ? ip : target.hostname,
          Accept: 'image/jpeg,image/png,image/webp',
          'User-Agent': 'PryzmiumImageFetch/1.0',
          ...headers
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new Error('Image redirects are blocked.'));
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(
            new Error(
              status === 402
                ? 'Image provider rate limit reached. Retry shortly, or set CLOUDFLARE_API_TOKEN or POLLINATIONS_API_KEY.'
                : `Image provider failed with HTTP ${status}.`
            )
          );
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;
        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_IMAGE_BYTES) {
            req.destroy();
            res.destroy();
            reject(new Error('Generated image exceeded the size limit.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', () => reject(new Error('Image response read failed.')));
      }
    );
    const onAbort = () => {
      req.destroy();
      reject(new Error('Image generation was aborted.'));
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Image generation timed out.'));
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

let pollinationsFetcher = fetchPollinationsImage;

export function setPollinationsFetcherForTest(
  fetcher: ((params: { prompt: string; aspectRatio: ImageAspectRatio; abortSignal?: AbortSignal }) => Promise<Buffer>) | null
): void {
  pollinationsFetcher = fetcher || fetchPollinationsImage;
}

async function fetchPollinationsImage(params: {
  prompt: string;
  aspectRatio: ImageAspectRatio;
  abortSignal?: AbortSignal;
}): Promise<Buffer> {
  const size = ASPECT_SIZES[params.aspectRatio];
  const encoded = encodeURIComponent(params.prompt);
  const apiKey = (process.env.POLLINATIONS_API_KEY || '').trim();
  const url = apiKey
    ? `https://gen.pollinations.ai/image/${encoded}?width=${size.width}&height=${size.height}&nologo=true`
    : `https://image.pollinations.ai/prompt/${encoded}?width=${size.width}&height=${size.height}&nologo=true`;
  const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  return fetchAllowedImageBytes(url, headers, params.abortSignal);
}

export async function generateImage(params: {
  prompt: unknown;
  aspectRatio?: unknown;
  steps?: unknown;
  abortSignal?: AbortSignal;
  uid?: string;
  skipCooldown?: boolean;
}): Promise<GeneratedImagePayload> {
  const prompt = normalizeImagePrompt(params.prompt);
  const aspectRatio = normalizeAspectRatio(params.aspectRatio);
  const steps = normalizeImageSteps(params.steps);
  const uid = typeof params.uid === 'string' ? params.uid.trim() : '';
  let reservationId = '';
  if (uid) {
    const reserved = await reserveImageGenerationSlot({ uid, skipCooldown: params.skipCooldown === true });
    if (!reserved.ok) {
      throw new ImageGenLimitError(reserved.code, reserved.message);
    }
    reservationId = reserved.reservation.reservationId;
  }

  try {
    const provider = cloudflareConfigured() ? 'cloudflare' : 'pollinations';
    const bytes =
      provider === 'cloudflare'
        ? await generateWithCloudflare({ prompt, aspectRatio, steps, abortSignal: params.abortSignal })
        : await pollinationsFetcher({ prompt, aspectRatio, abortSignal: params.abortSignal });
    const safe = toSafeImageDataUri(bytes);
    return {
      imageId: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      prompt,
      aspectRatio,
      mimeType: safe.mimeType,
      dataUri: safe.dataUri,
      provider
    };
  } catch (error) {
    if (uid && reservationId) {
      await refundImageGenerationSlot({ uid, reservationId });
    }
    throw error;
  }
}
