export const OTP_LENGTH = 6;

export function extractOtpDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, OTP_LENGTH);
}

export function applyOtpDigits(
  current: string[],
  startIndex: number,
  raw: string
): { digits: string[]; focusIndex: number } {
  const incoming = extractOtpDigits(raw);
  const digits = Array.from({ length: OTP_LENGTH }, (_, index) => current[index] || '');
  if (!incoming) {
    return { digits, focusIndex: Math.max(0, Math.min(startIndex, OTP_LENGTH - 1)) };
  }

  const origin = incoming.length === OTP_LENGTH ? 0 : Math.max(0, Math.min(startIndex, OTP_LENGTH - 1));
  for (let offset = 0; offset < incoming.length && origin + offset < OTP_LENGTH; offset += 1) {
    digits[origin + offset] = incoming[offset];
  }

  const lastFilled = Math.min(origin + incoming.length - 1, OTP_LENGTH - 1);
  return { digits, focusIndex: lastFilled };
}
