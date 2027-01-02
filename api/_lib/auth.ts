import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { json } from './http.js';

export const SESSION_COOKIE = 'office_session';
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

/** Empty counts as not set. */
type SecretName = 'OFFICE_OWNER_PASSCODE' | 'OFFICE_SESSION_SECRET' | 'OFFICE_BOT_TOKEN';
const secret = (name: SecretName): string | null => process.env[name] || null;

export const authRequired = (): boolean => secret('OFFICE_OWNER_PASSCODE') !== null;

/** Hashing first makes both sides equally long, so not even the length leaks through the timing. */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string): Buffer => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

const sign = (expires: string, key: string): string =>
  createHmac('sha256', key).update(`office-session:${expires}`).digest('hex');

/** The time it runs out, in seconds, and a signature over that time. */
export function createSession(key: string, now = Date.now()): string {
  const expires = String(Math.floor(now / 1000) + SESSION_SECONDS);
  return `${expires}.${sign(expires, key)}`;
}

export function validSession(value: string, key: string, now = Date.now()): boolean {
  const match = /^(\d{1,12})\.([0-9a-f]{64})$/.exec(value);
  if (!match?.[1] || !match[2]) return false;
  return safeEqual(match[2], sign(match[1], key)) && Number(match[1]) > now / 1000;
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export function isLocal(request: Request): boolean {
  const host = request.headers.get('host') ?? new URL(request.url).host;
  return /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host);
}

/** An empty value takes the cookie away. */
export function sessionCookie(request: Request, value: string): string {
  const age = value ? SESSION_SECONDS : 0;
  const secure = isLocal(request) ? '' : '; Secure';
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure}`;
}

/**
 * Signs the session cookie. It needs both values, so changing either one signs everybody out, and somebody who knows
 * only the passcode cannot make a cookie. Null means no session can exist.
 */
function sessionKey(): string | null {
  const key = secret('OFFICE_SESSION_SECRET');
  const passcode = secret('OFFICE_OWNER_PASSCODE');
  return key !== null && passcode !== null ? createHmac('sha256', key).update(passcode).digest('hex') : null;
}

export const canSignSessions = (): boolean => sessionKey() !== null;

export function checkPasscode(passcode: string): boolean {
  const key = secret('OFFICE_OWNER_PASSCODE');
  return key !== null && safeEqual(passcode, key);
}

/** The signed cookie for a new session. Only call this after checking the passcode. */
export function newSessionCookie(request: Request): string {
  const key = sessionKey();
  return sessionCookie(request, key === null ? '' : createSession(key));
}

export function isOwner(request: Request): boolean {
  const key = sessionKey();
  const cookie = readCookie(request, SESSION_COOKIE);
  return key !== null && cookie !== null && validSession(cookie, key);
}

export function isBot(request: Request): boolean {
  const token = secret('OFFICE_BOT_TOKEN');
  const sent = /^Bearer +(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  return token !== null && sent !== undefined && safeEqual(sent, token);
}

/** `authRequired` tells the game whether asking for the passcode would help. */
export function unauthorized(): Response {
  return json({ error: 'unauthorized', authRequired: authRequired() }, 401);
}
