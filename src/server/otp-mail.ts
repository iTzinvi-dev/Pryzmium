import { isProductionRuntime } from './durable-store.ts';

export function isOtpMailConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim() && (process.env.OTP_FROM_EMAIL || '').trim());
}

export function shouldExposeTestOtp(): boolean {
  return !isProductionRuntime() && (process.env.PRYZMIUM_OTP_TEST_EXPOSE === '1' || process.env.NODE_ENV === 'test');
}

function sanitizeResendError(status: number, body: string): string {
  let name = '';
  let message = '';
  try {
    const parsed = JSON.parse(body) as { name?: unknown; message?: unknown; statusCode?: unknown };
    if (typeof parsed.name === 'string') name = parsed.name.slice(0, 80);
    if (typeof parsed.message === 'string') message = parsed.message.slice(0, 160);
    if (!name && (typeof parsed.statusCode === 'number' || typeof parsed.statusCode === 'string')) {
      name = String(parsed.statusCode).slice(0, 40);
    }
  } catch {
    // Keep the status-only log when the provider body is not JSON.
  }
  const detail = [name, message].filter(Boolean).join(': ');
  return detail ? `status=${status} ${detail}` : `status=${status}`;
}

export async function sendOtpEmail(params: { to: string; code: string }): Promise<void> {
  if (!isOtpMailConfigured()) {
    if (isProductionRuntime()) {
      console.error('[otp] RESEND_API_KEY or OTP_FROM_EMAIL is missing in production.');
      throw new Error('RESEND_API_KEY and OTP_FROM_EMAIL are required to send verification codes in production.');
    }
    if (shouldExposeTestOtp()) {
      return;
    }
    console.info(`[otp] Verification code for ${params.to} is available only in non-production test mode.`);
    return;
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${(process.env.RESEND_API_KEY || '').trim()}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: (process.env.OTP_FROM_EMAIL || '').trim(),
      to: [params.to],
      subject: 'Your Pryzmium verification code',
      text: `Your Pryzmium verification code is ${params.code}. It expires in 10 minutes. If you did not request this, you can ignore this email.`
    })
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    console.error(`[otp] Resend rejected the verification email (${sanitizeResendError(response.status, body)}).`);
    throw new Error('Unable to send the verification email right now.');
  }
}
