import { isProductionRuntime } from './durable-store.ts';

export function isOtpMailConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim() && (process.env.OTP_FROM_EMAIL || '').trim());
}

export function shouldExposeTestOtp(): boolean {
  return !isProductionRuntime() && (process.env.PRYZMIUM_OTP_TEST_EXPOSE === '1' || process.env.NODE_ENV === 'test');
}

export async function sendOtpEmail(params: { to: string; code: string }): Promise<void> {
  if (!isOtpMailConfigured()) {
    if (isProductionRuntime()) {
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
    throw new Error('Unable to send the verification email right now.');
  }
}
