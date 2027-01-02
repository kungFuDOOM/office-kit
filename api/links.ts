/** The owner's side of linked offices. Linked offices' tokens stay here, the browser never sees them. */
import { authRequired, isOwner, unauthorized } from './_lib/auth.js';
import { database } from './_lib/db.js';
import { parseShot } from './_lib/history.js';
import { badRequest, guard, json, readBody } from './_lib/http.js';
import {
  guestFloor,
  guestShot,
  guestTasks,
  MAX_INVITES,
  MAX_LINKS,
  newToken,
  picture,
  removeGuestFloor,
  syncLinks,
  tokenHash,
  toLink,
  type Link,
  type Sql,
} from './_lib/links.js';
import { allowsLocalLinks, callOffice, inviteCode, officeUrl, readInviteCode, type Remote } from './_lib/linkNet.js';
import { allow, callerOf, tooMany } from './_lib/rateLimit.js';
import { withSchema } from './_lib/schema.js';
import { stripSecrets } from './_lib/secrets.js';
import { cleanBots, cleanTasks, isAccessLevel, isShareLevel, oneLine } from '../src/links/types.js';

const BYPASS = /^[A-Za-z0-9_-]{8,128}$/;

const positive = (value: unknown): number | null => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const iso = (value: unknown): string | null => (value ? new Date(value as string).toISOString() : null);
const notFound = (): Response => json({ error: 'not_found' }, 404);
const failed = (status: number, message: string): Response => json({ error: 'link_failed', message }, status);

async function overview(sql: Sql): Promise<Response> {
  const invites = await withSchema(sql, () => sql`
    SELECT i.id, i.label, i.access_level, i.share_level, i.created_at, i.last_seen_at,
      f.office_name, f.share_level AS floor_level, f.updated_at AS floor_at
    FROM office_invites i LEFT JOIN office_guest_floors f ON f.invite_id = i.id
    WHERE i.revoked_at IS NULL ORDER BY i.id`);
  // Never the token or the bypass secret.
  const links = await withSchema(sql, () => sql`
    SELECT id, host_url, office_name, access_level, share_level, guest_share_level, created_at, last_synced_at, revoked
    FROM office_links ORDER BY id`);
  return json({
    mode: 'live',
    invites: invites.map((row) => ({
      id: Number(row.id),
      label: String(row.label),
      accessLevel: row.access_level,
      shareLevel: row.share_level,
      createdAt: iso(row.created_at),
      lastSeenAt: iso(row.last_seen_at),
      guestFloor: row.office_name ? { officeName: String(row.office_name), shareLevel: row.floor_level, updatedAt: iso(row.floor_at) } : null,
    })),
    links: links.map((row) => ({
      id: Number(row.id),
      url: String(row.host_url),
      officeName: String(row.office_name),
      accessLevel: row.access_level,
      shareLevel: row.share_level,
      myShareLevel: row.guest_share_level,
      createdAt: iso(row.created_at),
      lastSyncedAt: iso(row.last_synced_at),
      revoked: row.revoked === true,
    })),
  });
}

async function findLink(sql: Sql, id: number): Promise<Link | null> {
  const [row] = await withSchema(sql, () => sql`SELECT * FROM office_links WHERE id = ${id}`);
  return row ? toLink(row) : null;
}

/** A floor of a guest, out of this office's own database. */
async function showGuest(sql: Sql, id: number, query: URLSearchParams): Promise<Response> {
  const shot = query.get('shot');
  if (shot !== null) return picture(await guestShot(sql, id, positive(shot) ?? 0));
  const bot = query.get('bot');
  if (bot !== null) {
    const tasks = await guestTasks(sql, id, bot);
    return tasks ? json({ tasks }) : notFound();
  }
  const floor = await guestFloor(sql, id);
  if (!floor) return notFound();
  // History is fetched one laptop at a time.
  const bots = floor.bots.map(({ tasks: _history, ...rest }) => rest);
  return json({ floor: { officeName: floor.officeName, shareLevel: floor.shareLevel, bots } });
}

/** A floor of an office this one joined, fetched from there and cleaned again on the way through. */
async function showRemote(sql: Sql, request: Request, id: number, query: URLSearchParams): Promise<Response> {
  const link = await findLink(sql, id);
  if (!link) return notFound();
  const allowLocal = allowsLocalLinks(request);
  const shot = query.get('shot');
  const bot = query.get('bot');
  if (shot !== null) {
    const number = positive(shot);
    if (!number || link.share_level !== 'full_laptops') return notFound();
    const reply = await callOffice(link, `/api/links/shot?id=${number}`, { allowLocal });
    // Only a real picture is passed on, whatever the other side calls it.
    const checked = reply?.status === 200 ? parseShot({ data: reply.bytes.toString('base64') }) : null;
    return picture(checked && { mime: checked.mime, bytes: reply!.bytes });
  }
  const path = bot === null ? '/api/links/feed' : `/api/links/feed?bot=${encodeURIComponent(bot.slice(0, 32))}`;
  const reply = await callOffice(link, path, { allowLocal });
  if (reply?.status === 401 && reply.body?.error === 'invite_invalid') {
    await sql`UPDATE office_links SET revoked = true WHERE id = ${id}`;
    return failed(410, 'That office has revoked the invite.');
  }
  const body = reply?.status === 200 ? reply.body : null;
  if (!body || !isShareLevel(body.shareLevel) || !isAccessLevel(body.accessLevel)) return failed(502, 'That office did not answer.');
  if (bot !== null) return json({ tasks: cleanTasks(body.tasks, body.shareLevel, stripSecrets) });
  const name = oneLine(body.officeName, 60) ?? link.office_name;
  if (name !== link.office_name || body.shareLevel !== link.share_level) {
    await sql`UPDATE office_links SET office_name = ${name}, share_level = ${body.shareLevel} WHERE id = ${id}`;
  }
  return json({
    floor: { officeName: name, shareLevel: body.shareLevel, accessLevel: body.accessLevel, bots: cleanBots(body.bots, body.shareLevel, stripSecrets) },
  });
}

export function GET(request: Request): Promise<Response> {
  return guard(async () => {
    const sql = database();
    const openDemo = !sql && !authRequired();
    if (!openDemo && !isOwner(request)) return unauthorized();
    if (!allow(`owner-read:${callerOf(request)}`, 240)) return tooMany();
    if (!sql) return json({ mode: 'demo', invites: [], links: [] });
    const query = new URL(request.url).searchParams;
    if (query.has('floor')) {
      const id = positive(query.get('floor'));
      return id ? showGuest(sql, id, query) : badRequest('floor has to be a number.');
    }
    if (query.has('link')) {
      const id = positive(query.get('link'));
      return id ? showRemote(sql, request, id, query) : badRequest('link has to be a number.');
    }
    if (query.get('sync') === '1') await syncLinks(sql, request).catch(() => undefined);
    return overview(sql);
  });
}

async function createInvite(sql: Sql, request: Request, body: Record<string, unknown>): Promise<Response> {
  const { label = '', accessLevel, shareLevel = 'status', hostUrl } = body;
  if (!isAccessLevel(accessLevel)) return badRequest('accessLevel has to be read_only or full.');
  if (!isShareLevel(shareLevel)) return badRequest('shareLevel has to be status, titles or full_laptops.');
  if (typeof label !== 'string' || label.length > 60) return badRequest('label has to be at most 60 characters.');
  const own = new URL(request.url).origin;
  const url = hostUrl === undefined || hostUrl === '' ? own : officeUrl(hostUrl, allowsLocalLinks(request));
  if (!url) return badRequest('hostUrl has to be the https address of this office.');
  const [count] = await withSchema(sql, () => sql`SELECT COUNT(*)::int AS n FROM office_invites WHERE revoked_at IS NULL`);
  if (Number(count?.n ?? 0) >= MAX_INVITES) return failed(409, `There are ${MAX_INVITES} active invites. Revoke one first.`);
  const token = newToken();
  const [row] = await sql`
    INSERT INTO office_invites (label, access_level, share_level, token_hash)
    VALUES (${oneLine(label, 60) ?? ''}, ${accessLevel}, ${shareLevel}, ${tokenHash(token)}) RETURNING id`;
  // The one and only time the token leaves this server.
  return json({ ok: true, id: Number(row?.id), code: inviteCode(url, token) });
}

async function join(sql: Sql, request: Request, body: Record<string, unknown>): Promise<Response> {
  const { code, shareLevel = 'status', bypass = '' } = body;
  if (!isShareLevel(shareLevel)) return badRequest('shareLevel has to be status, titles or full_laptops.');
  if (typeof bypass !== 'string' || (bypass.trim() && !BYPASS.test(bypass.trim()))) return badRequest('The bypass secret does not look right.');
  const invite = readInviteCode(code);
  if (!invite) return badRequest('That is not an office invite code.');
  const allowLocal = allowsLocalLinks(request);
  const url = officeUrl(invite.url, allowLocal);
  if (!url) return badRequest('The invite points to an address this office will not call. It has to be a public https address.');
  const [count] = await withSchema(sql, () => sql`SELECT COUNT(*)::int AS n FROM office_links WHERE host_url <> ${url}`);
  if (Number(count?.n ?? 0) >= MAX_LINKS) return failed(409, `There are ${MAX_LINKS} linked offices. Unlink one first.`);

  const remote: Remote = { host_url: url, token: invite.token, bypass_secret: bypass.trim() || null };
  const reply = await callOffice(remote, '/api/links/feed', { allowLocal });
  if (reply?.status === 401 && reply.body?.error === 'invite_invalid') return failed(400, 'That invite is not valid any more.');
  const about = reply?.status === 200 ? reply.body : null;
  if (!about || !isAccessLevel(about.accessLevel) || !isShareLevel(about.shareLevel)) {
    return failed(502, 'That office did not answer. If it has Vercel Deployment Protection on, add its bypass secret under Advanced.');
  }
  const name = oneLine(about.officeName, 60) ?? 'Linked office';
  const [row] = await sql`
    INSERT INTO office_links (host_url, token, bypass_secret, office_name, access_level, share_level, guest_share_level)
    VALUES (${url}, ${invite.token}, ${remote.bypass_secret}, ${name}, ${about.accessLevel}, ${about.shareLevel}, ${shareLevel})
    ON CONFLICT (host_url, token) DO UPDATE SET
      bypass_secret = EXCLUDED.bypass_secret, office_name = EXCLUDED.office_name, share_level = EXCLUDED.share_level,
      guest_share_level = EXCLUDED.guest_share_level, revoked = false
    RETURNING id`;
  const id = Number(row?.id);
  // A newer code from the same office replaces the older link, so it is not listed twice.
  const older = await sql`SELECT * FROM office_links WHERE host_url = ${url} AND id <> ${id}`;
  for (const link of older.map(toLink)) await dropLink(sql, link, allowLocal);
  if (about.accessLevel === 'full') await syncLinks(sql, request, id).catch(() => undefined);
  return json({ ok: true, id, officeName: name, accessLevel: about.accessLevel, shareLevel: about.shareLevel });
}

async function revoke(sql: Sql, id: number): Promise<Response> {
  const rows = await withSchema(sql, () => sql`
    UPDATE office_invites SET revoked_at = NOW() WHERE id = ${id} AND revoked_at IS NULL RETURNING id`);
  await removeGuestFloor(sql, id);
  return rows.length > 0 ? json({ ok: true }) : notFound();
}

async function unlink(sql: Sql, request: Request, id: number): Promise<Response> {
  const link = await findLink(sql, id);
  if (!link) return notFound();
  return json({ ok: true, hostTold: await dropLink(sql, link, allowsLocalLinks(request)) });
}

/** The local link goes whether or not the other office hears about it. True when it did. */
async function dropLink(sql: Sql, link: Link, allowLocal: boolean): Promise<boolean> {
  const reply = await callOffice(link, '/api/links/feed', { method: 'DELETE', timeout: 3000, allowLocal });
  await sql`DELETE FROM office_links WHERE id = ${link.id}`;
  return reply?.status === 200;
}

export function POST(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isOwner(request)) return unauthorized();
    if (!allow(`owner-write:${callerOf(request)}`, 30)) return tooMany();
    const body = await readBody(request);
    if (!body) return badRequest('Send a JSON object.');
    const sql = database();
    if (!sql) return json({ error: 'database_not_configured' }, 503);
    if (body.action === 'create') return createInvite(sql, request, body);
    if (body.action === 'join') return join(sql, request, body);
    if (body.action === 'revoke' || body.action === 'unlink') {
      const id = positive(body.id);
      if (!id) return badRequest('id has to be a number.');
      return body.action === 'revoke' ? revoke(sql, id) : unlink(sql, request, id);
    }
    return badRequest('action has to be create, join, revoke or unlink.');
  });
}
