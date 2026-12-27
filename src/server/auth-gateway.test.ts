import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';

process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.AUTH_STORE_PATH = path.join(os.tmpdir(), `pryzmium-auth-${process.pid}-${Date.now()}.json`);
process.env.TRUST_PROXY_HOPS = '0';
process.env.AI_GLOBAL_KILL_SWITCH = '';
process.env.PRYZMIUM_OTP_TEST_EXPOSE = '1';

const { app } = (await import('../../server.ts')) as { app: Express };

function listen(expressApp: Express): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function request(
  server: http.Server,
  method: string,
  urlPath: string,
  body?: unknown,
  cookie?: string
): Promise<{ status: number; setCookie: string; json: Record<string, unknown> }> {
  const address = server.address() as AddressInfo;
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: address.port,
        path: urlPath,
        method,
        headers: {
          Host: `127.0.0.1:${address.port}`,
          Origin: `http://127.0.0.1:${address.port}`,
          'Content-Type': 'application/json',
          'User-Agent': 'pryzmium-test',
          ...(cookie ? { Cookie: cookie } : {}),
          ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk as Buffer));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            json = {};
          }
          const setCookieHeader = res.headers['set-cookie'];
          const setCookie = Array.isArray(setCookieHeader)
            ? setCookieHeader.join(';')
            : setCookieHeader || '';
          resolve({ status: res.statusCode || 0, setCookie, json });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function cookiePair(setCookie: string): string {
  const match = setCookie.match(/vektor_session=[^;]+/);
  return match ? match[0] : '';
}

test('login does not create accounts, sessions stay in cookies, and shares cannot be overwritten', async () => {
  const server = await listen(app);
  try {
    const unknown = await request(server, 'POST', '/api/auth/login', {
      email: 'nobody@example.com',
      password: 'correct-horse'
    });
    assert.equal(unknown.status, 401);
    assert.equal(cookiePair(unknown.setCookie), '');

    const stillUnknown = await request(server, 'POST', '/api/auth/login', {
      email: 'nobody@example.com',
      password: 'correct-horse'
    });
    assert.equal(stillUnknown.status, 401);

    const registered = await request(server, 'POST', '/api/auth/register', {
      email: 'ada@example.com',
      password: 'correct-horse',
      displayName: 'Ada'
    });
    assert.equal(registered.status, 200);
    assert.equal(registered.json.sessionToken, undefined);
    assert.match(registered.setCookie, /HttpOnly/);
    assert.match(registered.setCookie, /SameSite=Strict/);
    const adaCookie = cookiePair(registered.setCookie);
    assert.ok(adaCookie);

    const blockedShare = await request(
      server,
      'POST',
      '/api/shares',
      {
        chatId: 'chat_ada_1',
        title: 'Ada private notes',
        modelId: 'pryzm-1',
        modelLabel: 'Pryzm 1',
        authorName: 'Ada',
        messages: [{ messageId: 'm1', role: 'user', content: 'secret plan', modelId: 'pryzm-1' }]
      },
      adaCookie
    );
    assert.equal(blockedShare.status, 403);
    assert.equal(blockedShare.json.code, 'EMAIL_NOT_VERIFIED');

    const adaOtp = await request(
      server,
      'POST',
      '/api/auth/otp/request',
      { email: 'ada@example.com' },
      adaCookie
    );
    assert.equal(adaOtp.status, 200);
    const adaOtpAgain = await request(
      server,
      'POST',
      '/api/auth/otp/request',
      { email: 'ada@example.com' },
      adaCookie
    );
    assert.equal(adaOtpAgain.status, 429);
    const adaCode = String(adaOtp.json.testOtp || '');
    assert.match(adaCode, /^\d{6}$/);
    const adaVerified = await request(
      server,
      'POST',
      '/api/auth/otp/verify',
      { email: 'ada@example.com', code: adaCode },
      adaCookie
    );
    assert.equal(adaVerified.status, 200);
    const verifiedAdaCookie = cookiePair(adaVerified.setCookie) || adaCookie;

    const wrongPassword = await request(server, 'POST', '/api/auth/login', {
      email: 'ada@example.com',
      password: 'wrong-password'
    });
    assert.equal(wrongPassword.status, 401);

    const adaUser = registered.json.user as { uid: string };
    const share = await request(
      server,
      'POST',
      '/api/shares',
      {
        shareId: 'shr_guessable',
        chatId: 'chat_ada_1',
        title: 'Ada private notes',
        modelId: 'pryzm-1',
        modelLabel: 'Pryzm 1',
        authorName: 'Ada',
        messages: [{ messageId: 'm1', role: 'user', content: 'secret plan', modelId: 'pryzm-1' }]
      },
      verifiedAdaCookie
    );
    assert.equal(share.status, 200);
    const shareId = String(share.json.shareId || '');
    assert.match(shareId, /^shr_[a-f0-9]{32}$/);
    assert.notEqual(shareId, 'shr_guessable');

    const other = await request(server, 'POST', '/api/auth/register', {
      email: 'bob@example.com',
      password: 'another-horse',
      displayName: 'Bob'
    });
    assert.equal(other.status, 200);
    const bobCookie = cookiePair(other.setCookie);
    const bobOtp = await request(
      server,
      'POST',
      '/api/auth/otp/request',
      { email: 'bob@example.com' },
      bobCookie
    );
    assert.equal(bobOtp.status, 200);
    const bobVerified = await request(
      server,
      'POST',
      '/api/auth/otp/verify',
      { email: 'bob@example.com', code: String(bobOtp.json.testOtp || '') },
      bobCookie
    );
    assert.equal(bobVerified.status, 200);
    const verifiedBobCookie = cookiePair(bobVerified.setCookie) || bobCookie;
    const overwrite = await request(
      server,
      'POST',
      '/api/shares',
      {
        shareId,
        chatId: 'chat_ada_1',
        title: 'Bob replaced this',
        modelId: 'pryzm-1',
        modelLabel: 'Pryzm 1',
        authorName: 'Bob',
        messages: [{ messageId: 'm2', role: 'user', content: 'pwned', modelId: 'pryzm-1' }]
      },
      verifiedBobCookie
    );
    assert.equal(overwrite.status, 200);
    assert.notEqual(overwrite.json.shareId, shareId);

    const fetched = await request(server, 'GET', `/api/shares/${shareId}`);
    assert.equal(fetched.status, 200);
    const fetchedShare = fetched.json.share as { title?: string; ownerUid?: string };
    assert.equal(fetchedShare.title, 'Ada private notes');
    assert.equal(fetchedShare.ownerUid, undefined);

    const quota = await request(
      server,
      'POST',
      '/api/quota/reset',
      { uid: adaUser.uid },
      verifiedAdaCookie
    );
    assert.equal(quota.status, 403);

    const leakedStore = await request(server, 'GET', '/.data/auth-accounts.json');
    assert.equal(leakedStore.status, 404);
    const leakedEnv = await request(server, 'GET', '/.env');
    assert.equal(leakedEnv.status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});
