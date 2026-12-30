import { json } from './http.js';

/**
 * A sliding window per key, kept in memory. Every instance counts for itself, so this slows down abuse and runaway
 * loops, it is no exact quota.
 */
const MAX_KEYS = 5000;
const hits = new Map<string, number[]>();

export function allow(key: string, limit: number, windowMs = 60_000, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((at) => at > now - windowMs);
  const ok = recent.length < limit;
  if (ok) recent.push(now);
  // Freshly used keys go to the back, so the ones dropped are those quiet the longest.
  hits.delete(key);
  hits.set(key, recent);
  if (hits.size > MAX_KEYS) hits.delete(hits.keys().next().value!);
  return ok;
}

export const tooMany = (): Response => json({ error: 'rate_limited' }, 429, { 'Retry-After': '60' });

/** Vercel puts the caller first in this header. */
export const callerOf = (request: Request): string =>
  (request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim().slice(0, 64);

export const resetRateLimits = (): void => hits.clear();
