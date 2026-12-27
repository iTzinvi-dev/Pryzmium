import crypto from 'node:crypto';
import { getOtpHmacKey } from './crypto.ts';

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_EMAIL_WINDOW_MS = 15 * 60 * 1000;
export const OTP_EMAIL_MAX_REQUESTS = 5;
export const OTP_IP_WINDOW_MS = 15 * 60 * 1000;
export const OTP_IP_MAX_REQUESTS = 10;

export function generateOtpCode(): string {
  const value = crypto.randomInt(0, 1_000_000);
  return value.toString().padStart(OTP_LENGTH, '0');
}

export function hashOtpCode(email: string, code: string): string {
  return crypto
    .createHmac('sha256', getOtpHmacKey())
    .update(`${email.trim().toLowerCase()}:${code.trim()}`, 'utf8')
    .digest('hex');
}

export function otpHashesMatch(expectedHash: string, actualHash: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(expectedHash) || !/^[0-9a-f]{64}$/i.test(actualHash)) {
    return false;
  }
  const expected = Buffer.from(expectedHash, 'hex');
  const actual = Buffer.from(actualHash, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function isValidOtpCode(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

export function isValidEmailAddress(email: string): boolean {
  const clean = email.trim().toLowerCase();
  return clean.length >= 3 && clean.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}
