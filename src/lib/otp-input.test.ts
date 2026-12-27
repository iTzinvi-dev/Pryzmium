import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOtpDigits, extractOtpDigits } from './otp-input.ts';

test('OTP paste extracts digits and fills every box from a 6-digit code', () => {
  assert.equal(extractOtpDigits('12 34-56'), '123456');
  const filled = applyOtpDigits(['', '', '', '', '', ''], 3, '123456');
  assert.deepEqual(filled.digits, ['1', '2', '3', '4', '5', '6']);
  assert.equal(filled.focusIndex, 5);
});

test('partial OTP paste starts at the focused box and focuses the last filled digit', () => {
  const filled = applyOtpDigits(['1', '', '', '', '', ''], 2, '98');
  assert.deepEqual(filled.digits, ['1', '', '9', '8', '', '']);
  assert.equal(filled.focusIndex, 3);
});
