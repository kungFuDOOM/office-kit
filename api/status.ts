import { authRequired, isBot, isOwner, unauthorized } from './_lib/auth.js';
import { database } from './_lib/db.js';
import { badRequest, guard, json, readBody } from './_lib/http.js';
import { recordDone, recordTask } from './_lib/history.js';
import { syncLater } from './_lib/links.js';
import { isBotId } from './_lib/roster.js';
import { withSchema } from './_lib/schema.js';
import { stripSecrets } from './_lib/secrets.js';
import {
  BOOST_MINUTES,
  cleanSummary,
  CLOCK_SKEW_MS,
  LEVEL_ACTION,
  liveStatus,
  MAX_SWARM,
  officeStatus,
  parseSeenAt,
  SAME_JOB_SECONDS,
  STALE_MINUTES,
  TASK_ACTION,
  TASK_DEBOUNCE_SECONDS,
  TASK_SHOW_MINUTES,
  type BotRow,
} from './_lib/status.js';

/** `acceptsSeenAt` tells the command line helper that this server knows what to do with a time from the past. */
const ABOUT = { staleAfterMinutes: STALE_MINUTES, acceptsSeenAt: true };

export function GET(request: Request): Promise<Response> {
  return guard(async () => {
    if (authRequired() && !isOwner(request) && !isBot(request)) return unauthorized();
    const sql = database();
    if (!sql) return json({ mode: 'demo', ...ABOUT, bots: officeStatus([]) });
    const owner = isOwner(request);
    const rows = await withSchema(sql, () => sql`
      SELECT bot_id, status, task_summary, swarm_level, updated_at, task_id, boosted_at FROM bot_status
      LEFT JOIN (
        SELECT bot_id, MAX(id) AS task_id FROM whip_events
        WHERE action = ${TASK_ACTION} AND created_at > NOW() - make_interval(mins => ${TASK_SHOW_MINUTES}::int)
        GROUP BY bot_id
      ) AS tasks USING (bot_id)
      LEFT JOIN (
        SELECT bot_id, MAX(created_at) AS boosted_at FROM whip_events
        WHERE action <> ${TASK_ACTION} AND created_at > NOW() - make_interval(mins => ${BOOST_MINUTES}::int)
        GROUP BY bot_id
      ) AS boosts USING (bot_id)`);
    const bots = officeStatus(rows as BotRow[]);
    if (!owner) {
      for (const bot of Object.values(bots)) bot.task_summary = null;
    }
    return json({ mode: 'live', ...ABOUT, bots });
  });
}

export function POST(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isBot(request)) return unauthorized();
    const body = await readBody(request);
    if (!body) return badRequest('Send a JSON object.');
    const { bot_id: id, status, task_summary: summary, swarm_level: swarm, seen_at: seen, new_task: newTask = false } = body;
    if (!isBotId(id)) return badRequest('bot_id is not one of the coworkers.');
    if (body.done !== undefined) return finishJob(request, id, body);
    if (status !== 'working' && status !== 'idle') return badRequest('status has to be working or idle.');
    if (summary !== undefined && summary !== null && typeof summary !== 'string') {
      return badRequest('task_summary has to be text or null.');
    }
    if (swarm !== undefined && !(Number.isInteger(swarm) && (swarm as number) >= 0 && (swarm as number) <= MAX_SWARM)) {
      return badRequest(`swarm_level has to be a whole number from 0 to ${MAX_SWARM}.`);
    }
    const seenAt = seen === undefined ? null : parseSeenAt(seen);
    if (seen !== undefined && (!seenAt || status !== 'working')) {
      return badRequest('seen_at has to be an ISO 8601 time with a time zone, not in the future, and goes with working.');
    }
    if (typeof newTask !== 'boolean' || (newTask && status !== 'working')) {
      return badRequest('new_task has to be true or false, and goes with working.');
    }
    const sql = database();
    if (!sql) return json({ error: 'database_not_configured' }, 503);

    // A coworker who checks in without a new summary or level keeps the old one, until the job is done. A chat or
    // a new task says nothing about that job, so the old summary would only be out of date.
    const keepSummary = summary === undefined && status === 'working' && !seenAt && !newTask;
    const keepSwarm = swarm === undefined && status === 'working';
    const task = newTask ? null : typeof summary === 'string' ? cleanSummary(stripSecrets(summary)) : null;
    const level = typeof swarm === 'number' ? swarm : 0;
    const at = seenAt?.toISOString() ?? null;
    const rows = await withSchema(sql, () => sql`
      WITH saved AS (
        INSERT INTO bot_status (bot_id, status, task_summary, swarm_level, updated_at)
        VALUES (${id}, ${status}, ${task}, ${level}, COALESCE(${at}::timestamptz, NOW()))
        ON CONFLICT (bot_id) DO UPDATE SET
          status = EXCLUDED.status,
          task_summary = CASE WHEN ${keepSummary}::boolean THEN bot_status.task_summary ELSE EXCLUDED.task_summary END,
          swarm_level = CASE
            WHEN NOT ${keepSwarm}::boolean THEN EXCLUDED.swarm_level
            WHEN bot_status.updated_at < NOW() - make_interval(mins => ${STALE_MINUTES}::int) THEN 0
            ELSE bot_status.swarm_level
          END,
          updated_at = EXCLUDED.updated_at
        WHERE ${at}::timestamptz IS NULL OR bot_status.updated_at < EXCLUDED.updated_at
        RETURNING bot_id, status, task_summary, swarm_level, updated_at
      ), marked AS (
        INSERT INTO whip_events (bot_id, action, handled_at)
        SELECT bot_id, ${LEVEL_ACTION}::text, NOW() FROM saved WHERE ${level}::int > 0
        RETURNING created_at
      )
      SELECT saved.*, COALESCE(
        (SELECT created_at FROM marked),
        (SELECT MAX(created_at) FROM whip_events WHERE bot_id = ${id} AND action <> ${TASK_ACTION})
      ) AS boosted_at FROM saved`);
    // No row back means there was a newer check-in already, and that one stays.
    const applied = rows.length > 0;
    const [row] = applied
      ? rows
      : await sql`
          SELECT bot_id, status, task_summary, swarm_level, updated_at, (
            SELECT MAX(created_at) FROM whip_events WHERE bot_id = ${id} AND action <> ${TASK_ACTION}
          ) AS boosted_at FROM bot_status WHERE bot_id = ${id}`;
    const news = newTask ? await saveTask(sql, id, seenAt ?? new Date(), swarm === undefined) : null;
    if (newTask) {
      try {
        await recordTask(sql, id, { summary: typeof summary === 'string' ? summary : null, at: seenAt ?? new Date() });
      } catch {
        // A check-in still counts when history tables are not ready yet.
      }
    }
    const bot = liveStatus(row as BotRow);
    // Linked offices that show these coworkers on a guest floor hear about it too.
    await syncLater(sql, request);
    return json({
      ok: true,
      applied,
      new_task: news?.shown ?? false,
      bot: { bot_id: id, ...bot, ...(newTask ? { task_summary: null } : {}), ...(news?.cleared ? { swarm_level: 0 } : {}) },
    });
  });
}

/**
 * A job is over, and its boost with it. This is no check-in: whether and until when the coworker is at the desk stays
 * exactly as it was. A boost from after `done_at` belongs to the next job, for a message that was held up on the way.
 */
async function finishJob(request: Request, id: string, { done, done_at: time, ...rest }: Record<string, unknown>): Promise<Response> {
  const at = time === undefined ? new Date() : parseSeenAt(time);
  if (done !== true || Object.keys(rest).some((key) => key !== 'bot_id')) {
    return badRequest('done has to be true, and goes with nothing but bot_id and done_at.');
  }
  if (!at) return badRequest('done_at has to be an ISO 8601 time with a time zone, not in the future.');
  const sql = database();
  if (!sql) return json({ error: 'database_not_configured' }, 503);
  const rows = await withSchema(sql, () => sql`
    UPDATE bot_status SET swarm_level = 0
    WHERE bot_id = ${id} AND swarm_level > 0 AND NOT EXISTS (
      SELECT 1 FROM whip_events
      WHERE bot_id = ${id} AND action <> ${TASK_ACTION} AND created_at > ${at.toISOString()}::timestamptz
    )
    RETURNING bot_id`);
  try {
    await recordDone(sql, id, { at });
  } catch {
    // Clearing the boost still counts when history tables are not ready yet.
  }
  await syncLater(sql, request);
  return json({ ok: true, bot_id: id, cleared: rows.length > 0 });
}

/**
 * Lets the game react to a new task, and ends the boost of the job before it. Not for a task from the past: one that is
 * sent again later only counts as a check-in. `shown` is false when there is nothing new to show. Whips stay as they
 * are, handled or not, because clearing a boost only changes the level.
 */
async function saveTask(
  sql: NonNullable<ReturnType<typeof database>>,
  id: string,
  at: Date,
  endsBoost: boolean,
): Promise<{ shown: boolean; cleared: boolean }> {
  if (Date.now() - at.getTime() > CLOCK_SKEW_MS) return { shown: false, cleared: false };
  const time = at.toISOString();
  // Every part of one statement sees the events from before it, so the new task never counts as its own duplicate.
  const [row] = await sql`
    WITH event AS (
      INSERT INTO whip_events (bot_id, action, created_at, handled_at)
      SELECT ${id}::text, ${TASK_ACTION}::text, ${time}::timestamptz, NOW()
      WHERE NOT EXISTS (
        SELECT 1 FROM whip_events WHERE bot_id = ${id} AND action = ${TASK_ACTION}
          AND ABS(EXTRACT(EPOCH FROM created_at - ${time}::timestamptz)) < ${TASK_DEBOUNCE_SECONDS}::int
      )
      RETURNING id
    ), cleared AS (
      UPDATE bot_status SET swarm_level = 0
      WHERE bot_id = ${id} AND swarm_level > 0 AND ${endsBoost}::boolean AND NOT EXISTS (
        SELECT 1 FROM whip_events WHERE bot_id = ${id} AND (
          (action = ${TASK_ACTION} AND ABS(EXTRACT(EPOCH FROM created_at - ${time}::timestamptz)) < ${SAME_JOB_SECONDS}::int)
          OR (action <> ${TASK_ACTION} AND created_at > ${time}::timestamptz)
        )
      )
      RETURNING bot_id
    )
    SELECT EXISTS (SELECT 1 FROM event) AS shown, EXISTS (SELECT 1 FROM cleared) AS cleared`;
  return { shown: row?.shown === true, cleared: row?.cleared === true };
}
