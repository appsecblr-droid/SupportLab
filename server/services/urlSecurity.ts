import dns from 'node:dns/promises';
import net from 'node:net';

export const DEFAULT_ALLOWED_HOSTS = [
  'docs.microfocus.com',
  'www.microfocus.com',
  'dlm.microfocus.com',
  'www.opentext.com',
  'docs.opentext.com',
  'admhelp.microfocus.com',
];

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024; // 8 MB
const FETCH_TIMEOUT_MS = 18000;

export function isPrivateOrReservedIp(ip: string): boolean {
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (ipVersion === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (normalized.startsWith('::ffff:')) {
      const mappedV4 = normalized.replace('::ffff:', '');
      return isPrivateOrReservedIp(mappedV4);
    }
    return false;
  }

  return true;
}

export interface ValidatedUrlResult {
  normalizedUrl: string;
  host: string;
  resolvedAddresses: string[];
}

export async function validateAndResolveApprovedUrl(
  rawUrl: string,
  allowedHosts: string[]
): Promise<ValidatedUrlResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format. Provide a full HTTPS URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS URLs are permitted for public documentation ingestion.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    net.isIP(host) !== 0
  ) {
    throw new Error(`Host "${host}" is blocked by network safety policy.`);
  }

  const normalizedAllowed = new Set(
    [...DEFAULT_ALLOWED_HOSTS, ...allowedHosts].map((h) => h.trim().toLowerCase()).filter(Boolean)
  );

  if (!normalizedAllowed.has(host)) {
    throw new Error(
      `Host "${host}" is not on this product pack's approved documentation host allowlist (${Array.from(normalizedAllowed).join(', ')}).`
    );
  }

  // Strip fragment for canonical storage
  parsed.hash = '';

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Unable to resolve DNS for approved host "${host}". Check network access or upload the public PDF directly.`);
  }

  if (!records || records.length === 0) {
    throw new Error(`DNS resolution returned no addresses for "${host}".`);
  }

  const addresses = records.map((r) => r.address);
  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr)) {
      throw new Error(`Resolved address for "${host}" falls inside a blocked private, loopback, or link-local range.`);
    }
  }

  return {
    normalizedUrl: parsed.toString(),
    host,
    resolvedAddresses: addresses,
  };
}

export interface SafeFetchResult {
  finalUrl: string;
  host: string;
  contentType: string;
  statusCode: number;
  buffer: Buffer;
}

export async function safeFetchApprovedDocument(
  rawUrl: string,
  allowedHosts: string[]
): Promise<SafeFetchResult> {
  let currentUrl = rawUrl;
  let redirects = 0;

  while (redirects <= MAX_REDIRECTS) {
    const validated = await validateAndResolveApprovedUrl(currentUrl, allowedHosts);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(validated.normalizedUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'SupportLab-PublicDocs-Prototype/1.0 (bounded single-document fetch)',
          Accept: 'application/pdf, text/html, application/xhtml+xml;q=0.9, */*;q=0.1',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`HTTP ${response.status} redirect without a Location header.`);
        }
        redirects += 1;
        if (redirects > MAX_REDIRECTS) {
          throw new Error(`Exceeded maximum allowed redirects (${MAX_REDIRECTS}).`);
        }
        currentUrl = new URL(location, validated.normalizedUrl).toString();
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `Access denied (HTTP ${response.status}) for ${validated.host}. SupportLab never bypasses authentication. If this is a public PDF blocked from automated fetch, download it manually and use Upload Public PDF.`
        );
      }

      if (!response.ok) {
        throw new Error(`Upstream server returned HTTP ${response.status} (${response.statusText || 'Error'}).`);
      }

      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader && Number(contentLengthHeader) > MAX_RESPONSE_BYTES) {
        throw new Error(`Document exceeds maximum allowed size of ${MAX_RESPONSE_BYTES / (1024 * 1024)} MB.`);
      }

      const reader = response.body?.getReader();
      if (!reader) {
        const arrBuf = await response.arrayBuffer();
        if (arrBuf.byteLength > MAX_RESPONSE_BYTES) {
          throw new Error(`Document exceeds maximum allowed size of ${MAX_RESPONSE_BYTES / (1024 * 1024)} MB.`);
        }
        return {
          finalUrl: validated.normalizedUrl,
          host: validated.host,
          contentType: response.headers.get('content-type') || 'application/octet-stream',
          statusCode: response.status,
          buffer: Buffer.from(arrBuf),
        };
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            await reader.cancel();
            throw new Error(`Document exceeded maximum allowed size of ${MAX_RESPONSE_BYTES / (1024 * 1024)} MB while streaming.`);
          }
          chunks.push(value);
        }
      }

      return {
        finalUrl: validated.normalizedUrl,
        host: validated.host,
        contentType: response.headers.get('content-type') || 'application/octet-stream',
        statusCode: response.status,
        buffer: Buffer.concat(chunks),
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`Request timed out after ${FETCH_TIMEOUT_MS / 1000}s while fetching ${validated.host}.`);
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error('Redirect limit exceeded.');
}
