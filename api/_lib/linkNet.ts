/** Talking to another office: which addresses are fine to call, and calling them without being led elsewhere. */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isLocal } from './auth.js';

export const INVITE_PREFIX = 'office-link:v1:';
const MAX_CODE = 1000;
const MAX_REPLY = 3_000_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Plain http and loopback addresses are for trying two offices on one machine. */
export const allowsLocalLinks = (request: Request): boolean =>
  process.env.OFFICE_ALLOW_LOCAL_LINKS === '1' || isLocal(request);

type Reach = 'public' | 'loopback' | 'private';

function reachOfAddress(address: string): Reach {
  if (isIP(address) === 4) {
    const [a = 0, b = 0] = address.split('.').map(Number);
    if (a === 127) return 'loopback';
    const closed =
      a === 0 || a === 10 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
    return closed ? 'private' : 'public';
  }
  // Of IPv6 only global unicast is let through, which leaves out ::1, mapped IPv4, link local and unique local.
  // 2002: carries an IPv4 address inside, which could be a private one.
  return /^[23][0-9a-f]{3}:/i.test(address) && !/^2002:/.test(address) ? 'public' : 'private';
}

function reachOfName(host: string): Reach {
  const bare = host.replace(/^\[|\]$/g, '');
  if (isIP(bare)) return reachOfAddress(bare);
  if (bare === 'localhost') return 'loopback';
  return !bare.includes('.') || /\.(?:local|localhost|internal|lan|home\.arpa)$/.test(bare) ? 'private' : 'public';
}

/** The origin of another office, or null when it is not an address this server may call. */
export function officeUrl(value: unknown, allowLocal: boolean): string | null {
  if (typeof value !== 'string' || value.length > 300) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const reach = reachOfName(host);
  if (reach === 'private') return null;
  if (reach === 'loopback') {
    const known = host === 'localhost' || host === '127.0.0.1';
    return allowLocal && known && (url.protocol === 'http:' || url.protocol === 'https:') ? url.origin : null;
  }
  return url.protocol === 'https:' ? url.origin : null;
}

/** A public name can still point inside. A name that does not resolve is left for the request itself to fail on. */
async function resolvesInside(origin: string): Promise<boolean> {
  const host = new URL(origin).hostname;
  if (reachOfName(host) === 'loopback' || isIP(host.replace(/^\[|\]$/g, ''))) return false;
  try {
    const found = await lookup(host, { all: true });
    return found.some(({ address }) => reachOfAddress(address) !== 'public');
  } catch {
    return false;
  }
}

export const inviteCode = (url: string, token: string): string =>
  `${INVITE_PREFIX}${Buffer.from(JSON.stringify({ url, token })).toString('base64url')}`;

export function readInviteCode(value: unknown): { url: string; token: string } | null {
  if (typeof value !== 'string' || value.length > MAX_CODE) return null;
  const code = value.replace(/\s+/g, '');
  if (!code.startsWith(INVITE_PREFIX)) return null;
  try {
    const data = JSON.parse(Buffer.from(code.slice(INVITE_PREFIX.length), 'base64url').toString('utf8')) as Record<string, unknown>;
    const { url, token } = data;
    return typeof url === 'string' && typeof token === 'string' && TOKEN.test(token) ? { url, token } : null;
  } catch {
    return null;
  }
}

/** What it takes to call one linked office. */
export interface Remote {
  host_url: string;
  token: string;
  /** Only ever sent to `host_url`. */
  bypass_secret: string | null;
}

export interface RemoteReply {
  status: number;
  type: string;
  bytes: Buffer;
  /** Null when the reply is not a JSON object. */
  body: Record<string, unknown> | null;
}

/** Null when the other office cannot be reached, answers too much, or tries to send the caller somewhere else. */
export async function callOffice(
  remote: Remote,
  path: string,
  options: { method?: string; body?: unknown; timeout?: number; allowLocal: boolean },
): Promise<RemoteReply | null> {
  const { method = 'GET', body, timeout = 5000, allowLocal } = options;
  const origin = officeUrl(remote.host_url, allowLocal);
  if (!origin || (await resolvesInside(origin))) return null;
  try {
    const response = await fetch(`${origin}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: {
        Authorization: `Bearer ${remote.token}`,
        ...(remote.bypass_secret ? { 'x-vercel-protection-bypass': remote.bypass_secret } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (Number(response.headers.get('content-length') ?? 0) > MAX_REPLY) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_REPLY) return null;
    const type = response.headers.get('content-type') ?? '';
    let parsed: unknown = null;
    if (type.includes('json')) parsed = JSON.parse(bytes.toString('utf8'));
    const object = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
    return { status: response.status, type, bytes, body: object ? (parsed as Record<string, unknown>) : null };
  } catch {
    return null;
  }
}
