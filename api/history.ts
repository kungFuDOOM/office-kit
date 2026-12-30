import { isBot, isOwner, unauthorized } from './_lib/auth.js';
import { database } from './_lib/db.js';
import {
  importHistory,
  lastSynced,
  markSynced,
  readHistory,
  recordDone,
  recordTask,
  recordUpdate,
  saveRepoItems,
  type RepoItem,
} from './_lib/history.js';
import { badRequest, guard, json, readBody } from './_lib/http.js';
import { syncLater } from './_lib/links.js';
import { isBotId } from './_lib/roster.js';
import { parseSeenAt } from './_lib/status.js';

const HISTORY_BODY = 3_500_000;
const SYNC_MS = 15 * 60_000;

const ownerOnly = (request: Request): boolean => isOwner(request);

export function GET(request: Request): Promise<Response> {
  return guard(async () => {
    if (!ownerOnly(request)) return unauthorized();
    const bot = new URL(request.url).searchParams.get('bot');
    if (!isBotId(bot)) return badRequest('bot is not one of the coworkers.');
    const sql = database();
    if (!sql) return json({ mode: 'demo', bot_id: bot, tasks: [], repos: [] });
    return json({ mode: 'live', ...(await readHistory(sql, bot)) });
  });
}

export function POST(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isBot(request)) return unauthorized();
    const body = await readBody(request, HISTORY_BODY);
    if (!body) return badRequest('Send a JSON object.');
    const sql = database();
    if (!sql) return json({ error: 'database_not_configured' }, 503);
    const kind = body.kind;
    if (kind === 'import') {
      const result = await importHistory(sql, body);
      return json({ ok: true, ...result });
    }
    if (kind === 'sync') {
      return syncActivity(sql, body);
    }
    if (kind === 'sync-check') {
      const last = await lastSynced(sql, 'github');
      return json({ ok: true, due: last === null || Date.now() - last >= SYNC_MS });
    }
    const id = body.bot_id;
    if (!isBotId(id)) return badRequest('bot_id is not one of the coworkers.');
    const at = body.at === undefined ? new Date() : parseSeenAt(body.at);
    if (body.at !== undefined && !at) return badRequest('at has to be an ISO 8601 time with a time zone, not in the future.');
    if (kind !== 'task' && kind !== 'update' && kind !== 'done') {
      return badRequest('kind has to be task, update, done, import, sync or sync-check.');
    }
    if (kind === 'update' && typeof body.text !== 'string' && body.shots === undefined) return badRequest('update needs text or a screenshot.');
    const when = at ?? new Date();
    const result =
      kind === 'task'
        ? await recordTask(sql, id, { summary: body.summary, project: body.project, at: when, shots: body.shots })
        : kind === 'update'
          ? await recordUpdate(sql, id, { text: body.text, at: when, shots: body.shots })
          : await recordDone(sql, id, { text: body.text, at: when, shots: body.shots });
    // Laptops on a guest floor get the news as well.
    await syncLater(sql, request);
    return json({ ok: true, ...result });
  });
}

async function syncActivity(sql: NonNullable<ReturnType<typeof database>>, body: Record<string, unknown>): Promise<Response> {
  const bots = body.bots;
  if (typeof bots !== 'object' || bots === null || Array.isArray(bots)) return badRequest('bots has to be an object.');
  let saved = 0;
  for (const [id, items] of Object.entries(bots as Record<string, unknown>)) {
    if (!isBotId(id) || !Array.isArray(items)) continue;
    const clean: RepoItem[] = [];
    for (const raw of items) {
      if (typeof raw !== 'object' || raw === null) continue;
      const item = raw as Record<string, unknown>;
      if ((item.type !== 'commit' && item.type !== 'pr') || typeof item.repo !== 'string' || typeof item.title !== 'string') continue;
      if (typeof item.url !== 'string' || typeof item.at !== 'string') continue;
      clean.push({
        type: item.type,
        repo: item.repo,
        title: item.title,
        url: item.url,
        at: item.at,
        ...(typeof item.number === 'number' ? { number: item.number } : {}),
        ...(typeof item.state === 'string' ? { state: item.state } : {}),
      });
    }
    await saveRepoItems(sql, id, clean);
    saved += 1;
  }
  await markSynced(sql, 'github');
  return json({ ok: true, saved });
}
