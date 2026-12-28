import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateImage,
  normalizeImagePrompt,
  setPollinationsFetcherForTest,
  toSafeImageDataUri
} from './image-gen.ts';

const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
]);

test('generate_image rejects an empty prompt and oversized image bytes', () => {
  assert.throws(() => normalizeImagePrompt('   '), /prompt is required/);
  assert.throws(() => toSafeImageDataUri(Buffer.alloc(5_000_001, 0xff)), /size limit/);
  assert.throws(() => toSafeImageDataUri(Buffer.alloc(40, 0x11)), /unsupported image type/);
});

test('generate_image uses a mocked Cloudflare response', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = '  "acct_test"  ';
  process.env.CLOUDFLARE_API_TOKEN = "  'cf_test_token'  ";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.match(String(input), /api\.cloudflare\.com\/client\/v4\/accounts\/acct_test\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell/);
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body || '')), {
      prompt: 'a small brass compass',
      steps: 4
    });
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer cf_test_token');
    return new Response(JSON.stringify({ success: true, result: { image: JPEG_BYTES.toString('base64') } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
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
    assert.equal(errors.length, 1);
    assert.match(errors[0], /status=400/);
    assert.match(errors[0], /5004/);
    assert.match(errors[0], /Additional properties not allowed/);
    assert.doesNotMatch(errors[0], /cf_secret_token/);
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
