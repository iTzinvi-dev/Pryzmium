import assert from 'node:assert/strict';
import test from 'node:test';
import { extractOtpDigits } from './otp-input.ts';

test('OTP paste extracts a 6-digit code from clipboard text', () => {
  assert.equal(extractOtpDigits('Your Pryzmium verification code is 482913.'), '482913');
  assert.equal(extractOtpDigits('12 34-56'), '123456');
  assert.equal(extractOtpDigits('123456789'), '123456');
  assert.equal(extractOtpDigits('no code'), '');
});
