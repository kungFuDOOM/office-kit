import { acknowledge } from './_lib/ack.js';
import { authRequired, isBot, isOwner, unauthorized } from './_lib/auth.js';
import { database } from './_lib/db.js';
import { badRequest, guard, isObject, json, readBody } from './_lib/http.js';
import { BOT_IDS, isBotId } from './_lib/roster.js';
import { withSchema } from './_lib/schema.js';
import { BOOST_MINUTES, clampSwarm, MAX_SWARM, OWN_ACTIONS, STALE_MINUTES, TASK_ACTION } from './_lib/status.js';
import { sendWebhook } from './_lib/webhook.js';

const ACTION = /^[a-z][\w.:-]{0,63}$/i;

export function POST(request: Request): Promise<Response> {
  return guard(async () => {
    const sql = database();
    // Without a passcode nobody can prove to be the owner, so only the harmless demo stays open to everyone.
    const openDemo = !sql && !authRequired();
    if (!openDemo && !isOwner(request) && !isBot(request)) return unauthorized();

    const body = await readBody(request);
    if (!body) return badRequest('Send a JSON object.');
    const { bot_id: id, action = 'swarm', payload = null } = body;
    if (!isBotId(id)) return badRequest('bot_id is not one of the coworkers.');
    if (typeof action !== 'string' || !ACTION.test(action) || OWN_ACTIONS.includes(action)) return badRequest('action has to be a short name.');
    if (payload !== null && !isObject(payload)) return badRequest('payload has to be an object.');
    if (!sql) return json({ ok: true, mode: 'demo', bot_id: id, swarm_level: 1, webhook_sent: false });

    // One statement, so there is never an event without its boost. Only someone at the desk has a swarm to boost, and a
    // whip is not a chat, so it does not touch the time of the last check-in. After a boost has run out, the first whip
    // starts over at 1. The new event does not count there, because every part sees the events from before.
    const rows = await withSchema(sql, () => sql`
      WITH event AS (
        INSERT INTO whip_events (bot_id, action, payload)
        VALUES (${id}, ${action}, ${payload && JSON.stringify(payload)}::jsonb)
        RETURNING id, created_at
      ), boosted AS (
        UPDATE bot_status SET swarm_level = CASE
          WHEN EXISTS (
            SELECT 1 FROM whip_events WHERE bot_id = ${id} AND action <> ${TASK_ACTION}
              AND created_at > NOW() - make_interval(mins => ${BOOST_MINUTES}::int)
          ) THEN LEAST(GREATEST(swarm_level, 0) + 1, ${MAX_SWARM}::int)
          ELSE 1
        END
        WHERE bot_id = ${id} AND status = 'working'
          AND updated_at >= NOW() - make_interval(mins => ${STALE_MINUTES}::int)
        RETURNING swarm_level
      )
      SELECT event.id, event.created_at, COALESCE((SELECT swarm_level FROM boosted), 0) AS swarm_level FROM event`);
    const whipId = Number(rows[0]?.id);
    const swarm = clampSwarm(rows[0]?.swarm_level);
    const sent = await sendWebhook({
      event: 'office.whip',
      whip_id: whipId,
      bot_id: id,
      action,
      swarm_level: swarm,
      payload,
      timestamp: new Date(rows[0]?.created_at).toISOString(),
    });
    return json({ ok: true, mode: 'live', whip_id: whipId, bot_id: id, swarm_level: swarm, webhook_sent: sent });
  });
}

/** Whips nobody has dealt with yet, oldest first. Those for somebody who is no longer here are left out. */
export function GET(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isBot(request)) return unauthorized();
    const sql = database();
    if (!sql) return json({ ok: true, mode: 'demo', events: [] });
    const rows = await withSchema(sql, () => sql`
      SELECT id, bot_id, action, payload, created_at FROM whip_events
      WHERE handled_at IS NULL AND bot_id = ANY(${BOT_IDS}::text[]) ORDER BY created_at ASC LIMIT 100`);
    return json({ ok: true, mode: 'live', events: rows.map((row) => ({ ...row, id: Number(row.id) })) });
  });
}

export const PATCH = acknowledge;
