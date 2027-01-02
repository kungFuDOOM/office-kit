/** Called by linked offices, never by browsers. The invite token is the only way in. */
import { database } from '../_lib/db.js';
import { badRequest, guard, json, readBody } from '../_lib/http.js';
import {
  inviteFor,
  MAX_FLOOR_BODY,
  MAX_SHOT_BODY,
  officeName,
  ownFloor,
  ownTasks,
  removeGuestFloor,
  saveGuestFloor,
  saveGuestShot,
  type Invite,
  type Sql,
} from '../_lib/links.js';
import { allow, callerOf, tooMany } from '../_lib/rateLimit.js';

async function withInvite(request: Request, run: (sql: Sql, invite: Invite) => Promise<Response>): Promise<Response> {
  return guard(async () => {
    if (!allow(`feed-ip:${callerOf(request)}`, 600)) return tooMany();
    const sql = database();
    if (!sql) return json({ error: 'database_not_configured' }, 503);
    const invite = await inviteFor(sql, request);
    if (!invite) {
      // Guessing gets much less room than a friend does.
      if (!allow(`feed-bad:${callerOf(request)}`, 20)) return tooMany();
      return json({ error: 'invite_invalid' }, 401);
    }
    if (!allow(`feed:${invite.id}`, 240)) return tooMany();
    return run(sql, invite);
  });
}

export function GET(request: Request): Promise<Response> {
  return withInvite(request, async (sql, invite) => {
    const about = { ok: true, officeName: officeName(), accessLevel: invite.access_level, shareLevel: invite.share_level };
    const bot = new URL(request.url).searchParams.get('bot');
    if (bot !== null) return json({ ...about, bot_id: bot.slice(0, 32), tasks: await ownTasks(sql, bot, invite.share_level) });
    return json({ ...about, bots: await ownFloor(sql, invite.share_level) });
  });
}

export function POST(request: Request): Promise<Response> {
  return withInvite(request, async (sql, invite) => {
    if (invite.access_level !== 'full') return json({ error: 'read_only_invite' }, 403);
    const body = await readBody(request, Math.max(MAX_FLOOR_BODY, MAX_SHOT_BODY));
    if (!body) return badRequest('Send a JSON object of a reasonable size.');
    if (body.shot !== undefined) {
      return (await saveGuestShot(sql, invite.id, body.shot)) ? json({ ok: true }) : badRequest('That screenshot is not wanted.');
    }
    if (!Array.isArray(body.bots) || body.bots.length > 30) return badRequest('bots has to be a list of at most 30 coworkers.');
    const need = await saveGuestFloor(sql, invite.id, body);
    return need ? json({ ok: true, need }) : json({ error: 'invite_invalid' }, 401);
  });
}

/** The guest unlinked, so its floor goes right away. */
export function DELETE(request: Request): Promise<Response> {
  return withInvite(request, async (sql, invite) => {
    await removeGuestFloor(sql, invite.id);
    return json({ ok: true });
  });
}
