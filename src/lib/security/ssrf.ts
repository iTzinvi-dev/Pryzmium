import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 512 * 1024;

const BLOCKED_HOST_EXACT = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog'
]);

export function normalizeHostname(rawHost: string): string {
  let host = rawHost.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  while (host.endsWith('.')) {
    host = host.slice(0, -1);
  }
  return host;
}

function ipv4ToParts(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets;
}

function embeddedIpv4(high: number, low: number): string {
  return `${(high >> 8) & 255}.${high & 255}.${(low >> 8) & 255}.${low & 255}`;
}

function ipv6Hextets(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  if (lower.includes('.')) return null;
  const halves = lower.split('::');
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const groups = side.split(':');
    const nums: number[] = [];
    for (const group of groups) {
      if (!group || !/^[0-9a-f]{1,4}$/.test(group)) return null;
      nums.push(Number.parseInt(group, 16));
    }
    return nums;
  };
  const left = parseSide(halves[0] || '');
  const right = halves.length === 2 ? parseSide(halves[1] || '') : [];
  if (!left || !right) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

function mappedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const rest = lower.slice(7);
    if (net.isIP(rest) === 4) return rest;
    const parts = rest.split(':');
    if (parts.length === 2 && /^[0-9a-f]{1,4}$/.test(parts[0]) && /^[0-9a-f]{1,4}$/.test(parts[1])) {
      return embeddedIpv4(Number.parseInt(parts[0], 16), Number.parseInt(parts[1], 16));
    }
  }
  const hextets = ipv6Hextets(lower);
  if (!hextets) return null;
  const isV4Mapped =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0 &&
    hextets[5] === 0xffff;
  if (!isV4Mapped) return null;
  return embeddedIpv4(hextets[6], hextets[7]);
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  const mapped = mappedIpv4(ip);
  if (mapped) return isBlockedIpAddress(mapped);

  if (net.isIP(ip) === 4) {
    const octets = ipv4ToParts(ip);
    if (!octets) return true;
    const [a, b, c] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && c === 2) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIP(ip) !== 6) return true;
  const hextets = ipv6Hextets(ip);
  if (!hextets) return true;
  const allZero = hextets.every((part) => part === 0);
  if (allZero) return true;
  if (hextets.slice(0, 7).every((part) => part === 0) && hextets[7] === 1) return true;
  const first = hextets[0];
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if (first === 0x2001 && hextets[1] === 0x0db8) return true;
  if (hextets[0] === 0x0064 && hextets[1] === 0xff9b) {
    return isBlockedIpAddress(embeddedIpv4(hextets[6], hextets[7]));
  }
  return false;
}

export function isBlockedHostname(rawHost: string): boolean {
  const host = normalizeHostname(rawHost);
  if (!host) return true;
  if (BLOCKED_HOST_EXACT.has(host)) return true;
  if (
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal') ||
    host.endsWith('.intranet')
  ) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return isBlockedIpAddress(host);
  }
  return false;
}

export interface PublicHttpsTarget {
  url: URL;
  hostname: string;
  addresses: string[];
}

export async function resolvePublicHttpsTarget(rawUrl: string): Promise<PublicHttpsTarget> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are blocked.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Non-standard HTTPS ports are blocked.');
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (isBlockedHostname(hostname)) {
    throw new Error('Blocked host.');
  }

  let addresses: string[];
  if (net.isIP(hostname) !== 0) {
    addresses = [hostname];
  } else {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(hostname, { all: true, verbatim: true });
    } catch {
      throw new Error('Host could not be resolved.');
    }
    addresses = records.map((record) => record.address).filter(Boolean);
    if (addresses.length === 0) {
      throw new Error('Host could not be resolved.');
    }
    if (addresses.some((address) => isBlockedIpAddress(address))) {
      throw new Error('Host resolves to a blocked address.');
    }
  }

  if (addresses.some((address) => isBlockedIpAddress(address))) {
    throw new Error('Blocked address.');
  }

  return { url: parsed, hostname, addresses };
}

export async function safeFetchText(
  rawUrl: string,
  options?: { timeoutMs?: number; maxBytes?: number; userAgent?: string; abortSignal?: AbortSignal }
): Promise<{ ok: boolean; status: number; text: string; url: string; error?: string }> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const userAgent = options?.userAgent || 'PryzmiumSafeFetch/1.0';
  const abortSignal = options?.abortSignal;

  let target: PublicHttpsTarget;
  try {
    target = await resolvePublicHttpsTarget(rawUrl);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      text: '',
      url: rawUrl,
      error: err instanceof Error ? err.message : 'Blocked URL.'
    };
  }

  const ip = target.addresses[0];
  const hostnameIsIp = net.isIP(target.hostname) !== 0;
  const path = `${target.url.pathname || '/'}${target.url.search}`;

  if (abortSignal?.aborted) {
    return {
      ok: false,
      status: 0,
      text: '',
      url: rawUrl,
      error: 'Fetch aborted.'
    };
  }

  return new Promise((resolve) => {
    const req = https.request(
      {
        host: ip,
        servername: hostnameIsIp ? undefined : target.hostname,
        method: 'GET',
        path,
        timeout: timeoutMs,
        rejectUnauthorized: true,
        headers: {
          Host: hostnameIsIp ? ip : target.hostname,
          'User-Agent': userAgent,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8'
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({
            ok: false,
            status,
            text: '',
            url: target.url.toString(),
            error: 'Redirects are blocked.'
          });
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          resolve({
            ok: false,
            status,
            text: '',
            url: target.url.toString(),
            error: `HTTP ${status} when fetching URL.`
          });
          return;
        }

        const chunks: Buffer[] = [];
        let received = 0;
        let settled = false;
        const finish = (result: { ok: boolean; status: number; text: string; url: string; error?: string }) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };

        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > maxBytes) {
            req.destroy();
            res.destroy();
            finish({
              ok: false,
              status,
              text: '',
              url: target.url.toString(),
              error: 'Response exceeded the size limit.'
            });
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          finish({
            ok: true,
            status,
            text: Buffer.concat(chunks).toString('utf8'),
            url: target.url.toString()
          });
        });
        res.on('error', () => {
          finish({
            ok: false,
            status,
            text: '',
            url: target.url.toString(),
            error: 'Response read failed.'
          });
        });
      }
    );

    const onAbort = () => {
      req.destroy();
      resolve({
        ok: false,
        status: 0,
        text: '',
        url: target.url.toString(),
        error: 'Fetch aborted.'
      });
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });

    req.on('timeout', () => {
      req.destroy();
      resolve({
        ok: false,
        status: 0,
        text: '',
        url: target.url.toString(),
        error: 'Fetch timed out.'
      });
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      abortSignal?.removeEventListener('abort', onAbort);
      resolve({
        ok: false,
        status: 0,
        text: '',
        url: target.url.toString(),
        error: err.message || 'Unable to fetch webpage.'
      });
    });
    req.end();
  });
}
