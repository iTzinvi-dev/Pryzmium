import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  generateOtpCode,
  hashOtpCode,
  isValidOtpCode,
  OTP_MAX_ATTEMPTS,
  otpHashesMatch
} from './otp.ts';
import {
  consumeOtpVerification,
  loadOtpRecord,
  resetDurableStoreForTest,
  saveOtpRecord
} from '../../server/durable-store.ts';

process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

test('OTP generation is a 6-digit code and hashing is deterministic', () => {
  const code = generateOtpCode();
  assert.equal(isValidOtpCode(code), true);
  const hash = hashOtpCode('ada@example.com', code);
  assert.equal(hash, hashOtpCode('ada@example.com', code));
  assert.equal(otpHashesMatch(hash, hashOtpCode('ada@example.com', code)), true);
  assert.equal(otpHashesMatch(hash, hashOtpCode('ada@example.com', '000000')), false);
});

test('OTP verification expires, locks after max attempts, and cannot be replayed', async () => {
  resetDurableStoreForTest();
  const email = 'ada@example.com';
  const code = '123456';
  await saveOtpRecord({
    email,
    uid: 'usr_ada',
    codeHash: hashOtpCode(email, code),
    expiresAtMs: Date.now() + 60_000,
    attempts: 0,
    createdAtMs: Date.now(),
    lastSentAtMs: Date.now()
  });

  const mismatch = await consumeOtpVerification({
    email,
    codeHash: hashOtpCode(email, '000000'),
    nowMs: Date.now(),
    maxAttempts: OTP_MAX_ATTEMPTS,
    hashesMatch: otpHashesMatch
  });
  assert.equal(mismatch, 'mismatch');

  for (let i = 0; i < OTP_MAX_ATTEMPTS - 2; i += 1) {
    await consumeOtpVerification({
      email,
      codeHash: hashOtpCode(email, '000000'),
      nowMs: Date.now(),
      maxAttempts: OTP_MAX_ATTEMPTS,
      hashesMatch: otpHashesMatch
    });
  }
  const locked = await consumeOtpVerification({
    email,
    codeHash: hashOtpCode(email, '000000'),
    nowMs: Date.now(),
    maxAttempts: OTP_MAX_ATTEMPTS,
    hashesMatch: otpHashesMatch
  });
  assert.equal(locked, 'locked');
  assert.equal(await loadOtpRecord(email), null);

  await saveOtpRecord({
    email,
    uid: 'usr_ada',
    codeHash: hashOtpCode(email, code),
    expiresAtMs: Date.now() - 1,
    attempts: 0,
    createdAtMs: Date.now() - 10_000,
    lastSentAtMs: Date.now() - 10_000
  });
  const expired = await consumeOtpVerification({
    email,
    codeHash: hashOtpCode(email, code),
    nowMs: Date.now(),
    maxAttempts: OTP_MAX_ATTEMPTS,
    hashesMatch: otpHashesMatch
  });
  assert.equal(expired, 'expired');

  await saveOtpRecord({
    email,
    uid: 'usr_ada',
    codeHash: hashOtpCode(email, code),
    expiresAtMs: Date.now() + 60_000,
    attempts: 0,
    createdAtMs: Date.now(),
    lastSentAtMs: Date.now()
  });
  const ok = await consumeOtpVerification({
    email,
    codeHash: hashOtpCode(email, code),
    nowMs: Date.now(),
    maxAttempts: OTP_MAX_ATTEMPTS,
    hashesMatch: otpHashesMatch
  });
  assert.equal(ok, 'ok');
  const replay = await consumeOtpVerification({
    email,
    codeHash: hashOtpCode(email, code),
    nowMs: Date.now(),
    maxAttempts: OTP_MAX_ATTEMPTS,
    hashesMatch: otpHashesMatch
  });
  assert.equal(replay, 'missing');
});
