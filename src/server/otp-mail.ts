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

export function buildOtpEmail(code: string): { subject: string; text: string; html: string } {
  const safeCode = code.replace(/\D/g, '').slice(0, 6);
  const lead = `Your Pryzmium verification code is ${safeCode}. It expires in 10 minutes.`;
  const spacedCode = safeCode.split('').join(' ');
  return {
    subject: `Your Pryzmium verification code: ${safeCode}`,
    text: `${lead} If you did not request this, you can ignore this email.`,
    html: `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:0;background:#f4f4f2;color:#171717;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f2;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e4e4e0;border-radius:16px;">
            <tr>
              <td style="padding:28px 28px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.6;color:#171717;">
                ${lead}
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px 0;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:1.3;color:#171717;">
                Pryzmium
              </td>
            </tr>
            <tr>
              <td style="padding:20px 28px 8px;">
                <div style="background:#171717;color:#f7f7f5;border-radius:12px;padding:18px 12px;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:28px;letter-spacing:0.28em;line-height:1.2;">
                  ${spacedCode}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:8px 28px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;line-height:1.6;color:#52524e;">
                This code expires in 10 minutes. If you did not request it, you can ignore this email.
              </td>
            </tr>
            <tr>
              <td style="padding:24px 28px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:12px;line-height:1.5;color:#73736e;">
                pryzmium.tech
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
  };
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
      ...buildOtpEmail(params.code)
    })
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    console.error(`[otp] Resend rejected the verification email (${sanitizeResendError(response.status, body)}).`);
    throw new Error('Unable to send the verification email right now.');
  }
}
