import { isOwner, unauthorized } from './_lib/auth.js';
import { database } from './_lib/db.js';
import { badRequest, guard, json, readBody } from './_lib/http.js';
import { botName, isOwnBot } from './_lib/roster.js';
import { withSchema } from './_lib/schema.js';
import { sendTaskWebhook, taskLinkReady } from './_lib/webhook.js';

const MAX_TASK = 1000;
const PER_MINUTE = 10;
const RECENT = 5;

const notOurs = (): Response => json({ error: 'not_your_bot' }, 403);

/** Owner only, with no open demo: isOwner is false as long as no passcode is set. Bot tokens do not count. */
export function POST(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isOwner(request)) return unauthorized();
    const body = await readBody(request);
    if (!body) return badRequest('Send a JSON object.');
    const { bot_id: id, task: raw } = body;
    if (typeof id !== 'string' || !id) return badRequest('bot_id is missing.');
    if (!isOwnBot(id)) return notOurs();
    // Postgres cannot store a zero byte.
    const task = typeof raw === 'string' ? raw.replaceAll('\0', '').trim() : '';
    if (!task || task.length > MAX_TASK) return badRequest(`task has to be 1 to ${MAX_TASK} characters.`);
    if (!taskLinkReady()) return json({ error: 'task_link_not_set_up' }, 503);
    const sql = database();
    if (!sql) return json({ error: 'database_not_configured' }, 503);

    // The limit counts the stored tasks, because serverless instances share no memory. Requests at the very same
    // moment could slip one or two past it, which is fine for a limit that only guards against a runaway page.
    const [row] = await withSchema(sql, async () => sql`
      INSERT INTO owner_tasks (bot_id, task)
      SELECT ${id}, ${task}
      WHERE (SELECT COUNT(*) FROM owner_tasks WHERE created_at > NOW() - interval '1 minute') < ${PER_MINUTE}::int
      RETURNING id`);
    if (!row) return json({ error: 'rate_limited' }, 429, { 'Retry-After': '60' });

    const taskId = Number(row.id);
    const { delivered, status } = await sendTaskWebhook({
      type: 'office.task',
      taskId,
      bot: botName(id),
      botId: id,
      task,
      sentAt: new Date().toISOString(),
    });
    await sql`
      UPDATE owner_tasks SET
        delivery_status = ${delivered ? 'delivered' : 'failed'},
        response_status = ${status}::int,
        delivered_at = CASE WHEN ${delivered}::boolean THEN NOW() END
      WHERE id = ${taskId}`;
    return json({ ok: true, taskId, delivered });
  });
}

/** The latest tasks for one coworker, newest first, and whether tasks can be delivered at all. */
export function GET(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isOwner(request)) return unauthorized();
    const id = new URL(request.url).searchParams.get('bot_id');
    if (!id) return badRequest('bot_id is missing.');
    if (!isOwnBot(id)) return notOurs();
    const linked = taskLinkReady();
    const sql = database();
    if (!sql) return json({ mode: 'demo', bot_id: id, linked, tasks: [] });
    const rows = await withSchema(sql, async () => sql`
      SELECT id, task, created_at, delivery_status FROM owner_tasks
      WHERE bot_id = ${id} ORDER BY created_at DESC, id DESC LIMIT ${RECENT}`);
    return json({
      mode: 'live',
      bot_id: id,
      linked,
      tasks: rows.map((row) => ({
        id: Number(row.id),
        task: String(row.task),
        created_at: new Date(row.created_at as Date | string).toISOString(),
        delivery_status: String(row.delivery_status),
      })),
    });
  });
}
