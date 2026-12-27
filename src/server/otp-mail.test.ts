import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOtpEmail, sendOtpEmail } from './otp-mail.ts';

test('OTP email puts the code in the subject and at the top of text and HTML', () => {
  const email = buildOtpEmail('482913');
  assert.equal(email.subject, 'Your Pryzmium verification code: 482913');
  assert.equal(email.text.startsWith('Your Pryzmium verification code is 482913. It expires in 10 minutes.'), true);
  assert.match(email.html, /Your Pryzmium verification code is 482913\. It expires in 10 minutes\./);
  assert.match(email.html, /4 8 2 9 1 3/);
  assert.match(email.html, /pryzmium\.tech/);
});

test('Resend failures log a sanitized status and error code', async () => {
  const previousKey = process.env.RESEND_API_KEY;
  const previousFrom = process.env.OTP_FROM_EMAIL;
  const previousFetch = globalThis.fetch;
  const errors: string[] = [];
  const originalError = console.error;
  process.env.RESEND_API_KEY = 're_test_secret_value';
  process.env.OTP_FROM_EMAIL = 'Pryzmium <noreply@example.com>';
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  };
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ name: 'validation_error', message: 'Invalid from address', statusCode: 422 }), {
      status: 422,
      headers: { 'Content-Type': 'application/json' }
    })) as typeof fetch;

  try {
    await assert.rejects(() => sendOtpEmail({ to: 'user@example.com', code: '123456' }), /Unable to send the verification email/);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /status=422/);
    assert.match(errors[0], /validation_error/);
    assert.doesNotMatch(errors[0], /re_test_secret_value/);
    assert.doesNotMatch(errors[0], /123456/);
    assert.doesNotMatch(errors[0], /user@example.com/);
  } finally {
    console.error = originalError;
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
    if (previousFrom === undefined) delete process.env.OTP_FROM_EMAIL;
    else process.env.OTP_FROM_EMAIL = previousFrom;
  }
});
