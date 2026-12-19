const BLOCKED_PREFIXES = ['/.data', '/.git', '/.env'];
const BLOCKED_EXACT = new Set(['/server.ts', '/server.js', '/.env', '/.env.example']);

export function isBlockedPublicPath(rawPath: string): boolean {
  let decoded = rawPath || '/';
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return true;
  }
  const normalized = decoded.replace(/\\/g, '/').split('?')[0] || '/';
  if (normalized.includes('\0') || normalized.includes('..')) {
    return true;
  }
  if (BLOCKED_EXACT.has(normalized)) {
    return true;
  }
  return BLOCKED_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`) || normalized.startsWith(`${prefix}.`));
}
