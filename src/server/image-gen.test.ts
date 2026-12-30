import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateImage,
  normalizeImagePrompt,
  setPollinationsFetcherForTest,
  toSafeImageDataUri
} from './image-gen.ts';
import { resetDurableStoreForTest } from './durable-store.ts';
import { reserveImageGenerationSlot, resetImageQuotaForTest } from './image-quota.ts';

const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
]);

function jsonImageResponse(bytes = JPEG_BYTES): Response {
  return new Response(JSON.stringify({ success: true, result: { image: bytes.toString('base64') } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

test('generate_image rejects an empty prompt and oversized image bytes', () => {
  assert.throws(() => normalizeImagePrompt('   '), /prompt is required/);
  assert.throws(() => toSafeImageDataUri(Buffer.alloc(5_000_001, 0xff)), /size limit/);
  assert.throws(() => toSafeImageDataUri(Buffer.alloc(40, 0x11)), /unsupported image type/);
});

test('generate_image uses FLUX.1 schnell by default', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousModel = process.env.CLOUDFLARE_IMAGE_MODEL;
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = '  "acct_test"  ';
  process.env.CLOUDFLARE_API_TOKEN = "  'cf_test_token'  ";
  delete process.env.CLOUDFLARE_IMAGE_MODEL;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.match(String(input), /api\.cloudflare\.com\/client\/v4\/accounts\/acct_test\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell/);
    assert.equal(init?.method, 'POST');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer cf_test_token');
    assert.equal(headers.get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(String(init?.body || '')), {
      prompt: 'a small brass compass',
      steps: 4
    });
    return jsonImageResponse();
  }) as typeof fetch;

  try {
    const image = await generateImage({ prompt: 'a small brass compass', aspectRatio: '16:9', steps: 4 });
    assert.equal(image.provider, 'cloudflare');
    assert.equal(image.mimeType, 'image/jpeg');
    assert.equal(image.dataUri.startsWith('data:image/jpeg;base64,'), true);
    assert.equal(image.prompt, 'a small brass compass');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
    if (previousModel === undefined) delete process.env.CLOUDFLARE_IMAGE_MODEL;
    else process.env.CLOUDFLARE_IMAGE_MODEL = previousModel;
  }
});

test('generate_image falls back from FLUX.2 klein to FLUX.1 schnell', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousModel = process.env.CLOUDFLARE_IMAGE_MODEL;
  const previousFetch = globalThis.fetch;
  const urls: string[] = [];
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct_test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf_test_token';
  process.env.CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-2-klein-9b';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (url.includes('flux-2-klein-9b')) {
      return new Response(JSON.stringify({ success: false, errors: [{ code: 5007, message: 'No such model' }] }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    assert.match(url, /flux-1-schnell/);
    assert.deepEqual(JSON.parse(String(init?.body || '')), {
      prompt: 'a small brass compass',
      steps: 4
    });
    return jsonImageResponse();
  }) as typeof fetch;

  try {
    const image = await generateImage({ prompt: 'a small brass compass', steps: 4 });
    assert.equal(image.provider, 'cloudflare');
    assert.equal(urls.length, 2);
    assert.match(urls[0], /flux-2-klein-9b/);
    assert.match(urls[1], /flux-1-schnell/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
    if (previousModel === undefined) delete process.env.CLOUDFLARE_IMAGE_MODEL;
    else process.env.CLOUDFLARE_IMAGE_MODEL = previousModel;
  }
});

test('generate_image logs a sanitized Cloudflare 400 without the API token', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousFetch = globalThis.fetch;
  const errors: string[] = [];
  const originalError = console.error;
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct_test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf_secret_token';
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  };
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: false, errors: [{ code: 5004, message: 'Additional properties not allowed' }] }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch;

  try {
    await assert.rejects(
      () => generateImage({ prompt: 'a small brass compass', steps: 4 }),
      /Cloudflare image generation failed with HTTP 400/
    );
    assert.equal(errors.some((line) => /status=400/.test(line)), true);
    assert.equal(errors.some((line) => /5004/.test(line)), true);
    assert.equal(errors.some((line) => /Additional properties not allowed/.test(line)), true);
    assert.equal(errors.some((line) => /cf_secret_token/.test(line)), false);
  } finally {
    console.error = originalError;
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
  }
});

test('generate_image accepts a realistic 1.5 MB Cloudflare base64 response', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct_test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf_test_token';
  const decoded = Buffer.alloc(1_200_000, 0x22);
  decoded[0] = 0xff;
  decoded[1] = 0xd8;
  decoded[2] = 0xff;
  const imageBase64 = decoded.toString('base64');
  assert.equal(imageBase64.length > 1_500_000, true);
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: true, result: { image: imageBase64 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch;

  try {
    const image = await generateImage({ prompt: 'a large studio portrait', steps: 4 });
    assert.equal(image.provider, 'cloudflare');
    assert.equal(image.mimeType, 'image/jpeg');
    assert.equal(image.dataUri.length > 1_500_000, true);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
  }
});

test('generate_image falls back to Pollinations when Cloudflare is not configured', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_API_TOKEN;
  setPollinationsFetcherForTest(async ({ prompt, aspectRatio }) => {
    assert.equal(prompt, 'night harbor');
    assert.equal(aspectRatio, '16:9');
    return JPEG_BYTES;
  });
  try {
    const image = await generateImage({ prompt: 'night harbor', aspectRatio: '16:9' });
    assert.equal(image.provider, 'pollinations');
    assert.equal(image.dataUri.startsWith('data:image/jpeg;base64,'), true);
  } finally {
    setPollinationsFetcherForTest(null);
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
  }
});

test('generate_image refunds a reserved quota slot when Cloudflare fails', async () => {
  resetDurableStoreForTest();
  resetImageQuotaForTest();
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct_test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf_test_token';
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: false, errors: [{ message: 'upstream failed' }] }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch;

  try {
    await assert.rejects(
      () => generateImage({ prompt: 'a failing skyline', uid: 'usr_refund' }),
      /Cloudflare image generation failed/
    );
    const retry = await reserveImageGenerationSlot({ uid: 'usr_refund' });
    assert.equal(retry.ok, true);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
    resetImageQuotaForTest();
  }
});

test('FLUX.2 invalid payload and abort both fall back to FLUX.1 schnell', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct_test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf_test_token';
  process.env.CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-2-klein-9b';

  const runCase = async (kleinResponse: () => Response | Promise<Response>) => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('flux-2-klein-9b')) return kleinResponse();
      assert.match(url, /flux-1-schnell/);
      return jsonImageResponse();
    }) as typeof fetch;
    const image = await generateImage({ prompt: 'a small brass compass', steps: 4 });
    assert.equal(image.mimeType, 'image/jpeg');
    assert.equal(urls.length, 2);
    assert.match(urls[1], /flux-1-schnell/);
  };

  try {
    await runCase(
      () =>
        new Response(JSON.stringify({ success: true, result: { unexpected: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
    );
    await runCase(() => {
      throw new DOMException('This operation was aborted', 'AbortError');
    });

    const binaryUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      binaryUrls.push(String(input));
      return new Response(JPEG_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' }
      });
    }) as typeof fetch;
    const binaryImage = await generateImage({ prompt: 'a small brass compass', steps: 4 });
    assert.equal(binaryImage.mimeType, 'image/jpeg');
    assert.equal(binaryUrls.length, 1);
    assert.match(binaryUrls[0], /flux-2-klein-9b/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
    delete process.env.CLOUDFLARE_IMAGE_MODEL;
  }
});
