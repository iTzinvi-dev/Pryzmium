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
  assert.throws(() => toSafeImageDataUri(Buffer.alloc(600_001, 0xff)), /size limit/);
  assert.throws(() => toSafeImageDataUri(Buffer.alloc(40, 0x11)), /unsupported image type/);
});

test('generate_image uses a mocked Cloudflare response', async () => {
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = 'acct_test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf_test_token';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.match(String(input), /api\.cloudflare\.com\/client\/v4\/accounts\/acct_test\/ai\/run\/@cf\/black-forest-labs\/flux-1-schnell/);
    return new Response(JSON.stringify({ success: true, result: { image: JPEG_BYTES.toString('base64') } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }) as typeof fetch;

  try {
    const image = await generateImage({ prompt: 'a small brass compass', aspectRatio: '1:1', steps: 4 });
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
