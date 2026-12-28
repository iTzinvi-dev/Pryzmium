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
  return {
    subject: `Your Pryzmium verification code: ${safeCode}`,
    text: `${lead} If you did not request this, you can ignore this email.`,
    html: `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:0;background:#0a0a0a;color:#f5f5f5;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${lead}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:420px;">
            <tr>
              <td style="padding:0 4px 16px;font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:1.3;color:#f5f5f5;">
                Pryzmium
              </td>
            </tr>
            <tr>
              <td style="background:#111111;border:1px solid #262626;border-radius:16px;padding:24px 20px;">
                <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:16px;line-height:1.4;font-weight:600;color:#f5f5f5;">
                  Verification code
                </div>
                <div style="padding-top:8px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;line-height:1.6;color:#a3a3a3;">
                  This code expires in 10 minutes and can be used only once.
                </div>
                <div style="padding-top:20px;text-align:center;white-space:nowrap;font-size:32px;font-weight:700;letter-spacing:4px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;line-height:1.2;color:#fafafa;">
                  ${safeCode}
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding-top:12px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#111111;border:1px solid #262626;border-radius:12px;">
                  <tr>
                    <td style="padding:14px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;line-height:1.6;color:#a3a3a3;">
                      Didn't request this? You can safely ignore this email.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 4px 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:12px;line-height:1.5;color:#737373;">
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
