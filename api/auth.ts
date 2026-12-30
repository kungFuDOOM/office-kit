import { authRequired, canSignSessions, checkPasscode, isOwner, newSessionCookie, sessionCookie } from './_lib/auth.js';
import { json, readBody } from './_lib/http.js';

export function GET(request: Request): Response {
  const required = authRequired();
  return json({ authRequired: required, authenticated: !required || isOwner(request) });
}

export async function POST(request: Request): Promise<Response> {
  // Nothing to unlock, and nothing to sign a cookie with.
  if (!authRequired()) return json({ ok: true, authenticated: true });
  const passcode = (await readBody(request))?.passcode;
  if (typeof passcode !== 'string' || !checkPasscode(passcode)) {
    return json({ ok: false, authenticated: false, error: 'wrong_passcode' }, 401);
  }
  if (!canSignSessions()) {
    return json({ ok: false, authenticated: false, error: 'session_secret_not_configured' }, 503);
  }
  return json({ ok: true, authenticated: true }, 200, { 'Set-Cookie': newSessionCookie(request) });
}

export function DELETE(request: Request): Response {
  return json({ ok: true, authenticated: !authRequired() }, 200, { 'Set-Cookie': sessionCookie(request, '') });
}
