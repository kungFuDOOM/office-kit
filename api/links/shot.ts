/** One screenshot for a linked office, only when its invite shares full laptops. */
import { database } from '../_lib/db.js';
import { badRequest, guard, json } from '../_lib/http.js';
import { readShot } from '../_lib/history.js';
import { inviteFor, picture } from '../_lib/links.js';
import { allow, callerOf, tooMany } from '../_lib/rateLimit.js';

export function GET(request: Request): Promise<Response> {
  return guard(async () => {
    if (!allow(`shot-ip:${callerOf(request)}`, 120)) return tooMany();
    const sql = database();
    if (!sql) return json({ error: 'not_found' }, 404);
    const invite = await inviteFor(sql, request);
    if (!invite) return json({ error: 'invite_invalid' }, 401);
    if (invite.share_level !== 'full_laptops') return json({ error: 'not_shared' }, 403);
    const id = Number(new URL(request.url).searchParams.get('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return badRequest('id has to be a screenshot number.');
    return picture(await readShot(sql, id));
  });
}
