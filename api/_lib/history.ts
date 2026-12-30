import type { NeonQueryFunction } from '@neondatabase/serverless';
import { isBotId, OWNER } from './roster.js';
import { ensureSchema } from './schema.js';
import { stripSecrets } from './secrets.js';
import { withSchema } from './schema.js';
import { BARE_JOB_SECONDS, cleanSummary, parseSeenAt, SAME_JOB_SECONDS } from './status.js';

type Sql = NeonQueryFunction<false, false>;

export const KEEP_TASKS = 5;
export const MAX_SHOTS = 3;
export const MAX_SHOT_BYTES = 350_000;
export const MAX_TOTAL_SHOT_BYTES = 24 * 1024 * 1024;
export const MAX_UPDATES = 20;
const MAX_TEXT = 500;
const MAX_PROJECT = 80;
export interface HistoryShot {
  id: number;
  mime: string;
}

export interface HistoryUpdate {
  at: string;
  text: string;
}

export interface HistoryTask {
  id: number;
  project: string | null;
  summary: string | null;
  state: 'in_progress' | 'done';
  started_at: string;
  finished_at: string | null;
  updates: HistoryUpdate[];
  shots: HistoryShot[];
}

export interface RepoItem {
  type: 'commit' | 'pr';
  repo: string;
  title: string;
  url: string;
  at: string;
  number?: number;
  state?: string;
}

export interface BotHistory {
  bot_id: string;
  tasks: HistoryTask[];
  repos: RepoItem[];
}

const iso = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
};

export function cleanText(value: unknown, max = MAX_TEXT): string | null {
  if (typeof value !== 'string') return null;
  const line = stripSecrets(value)
    .replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return null;
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 3).join('').trimEnd()}...` : line;
}

export function parseShot(raw: unknown): { mime: string; b64: string; size: number } | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { mime, data } = raw as { mime?: unknown; data?: unknown };
  if (typeof data !== 'string' || data.length < 8 || data.length > Math.ceil(MAX_SHOT_BYTES * 1.4)) return null;
  const b64 = data.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(b64)) return null;
  let bytes: Buffer;
  try {
    bytes = Buffer.from(b64, 'base64');
  } catch {
    return null;
  }
  if (bytes.length === 0 || bytes.length > MAX_SHOT_BYTES) return null;
  const head = bytes.subarray(0, 12);
  const kind =
    head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
      ? 'image/jpeg'
      : head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
        ? 'image/png'
        : head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP'
          ? 'image/webp'
          : null;
  if (!kind) return null;
  if (typeof mime === 'string' && mime !== kind) return null;
  return { mime: kind, b64, size: bytes.length };
}

async function latestTask(sql: Sql, botId: string): Promise<{ id: number; state: string; started_at: Date | string; finished_at: Date | string | null; summary: string | null } | null> {
  const [row] = await sql`
    SELECT id, state, started_at, finished_at, summary FROM work_tasks
    WHERE bot_id = ${botId} ORDER BY started_at DESC, id DESC LIMIT 1`;
  return row
    ? {
        id: Number(row.id),
        state: String(row.state),
        started_at: row.started_at as Date | string,
        finished_at: (row.finished_at as Date | string | null) ?? null,
        summary: (row.summary as string | null) ?? null,
      }
    : null;
}

function sameJob(
  latest: { state: string; started_at: Date | string; finished_at: Date | string | null; summary: string | null },
  at: Date,
  summary: string | null,
): boolean {
  const started = new Date(latest.started_at).getTime();
  if (latest.state === 'done') {
    const finished = latest.finished_at ? new Date(latest.finished_at).getTime() : started;
    const retry = Math.abs(at.getTime() - started) < 1000;
    if (!retry && at.getTime() > finished) return false;
  }
  const gap = Math.abs(at.getTime() - started) / 1000;
  const bothBare = !latest.summary && !summary;
  const window = bothBare ? BARE_JOB_SECONDS : SAME_JOB_SECONDS;
  if (gap >= window) return false;
  if (latest.summary && summary && latest.summary !== summary) return false;
  return true;
}

async function trimTasks(sql: Sql, botId: string): Promise<void> {
  await sql`
    DELETE FROM work_tasks WHERE id IN (
      SELECT t.id FROM work_tasks t
      WHERE t.bot_id = ${botId}
        AND t.summary IS NULL
        AND NOT EXISTS (SELECT 1 FROM work_updates u WHERE u.task_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM work_shots s WHERE s.task_id = t.id)
      ORDER BY t.started_at DESC, t.id DESC OFFSET 1
    )`;
  await sql`
    DELETE FROM work_tasks WHERE id IN (
      SELECT t.id FROM work_tasks t
      WHERE t.bot_id = ${botId}
        AND (
          t.summary IS NOT NULL
          OR EXISTS (SELECT 1 FROM work_updates u WHERE u.task_id = t.id)
          OR EXISTS (SELECT 1 FROM work_shots s WHERE s.task_id = t.id)
        )
      ORDER BY t.started_at DESC, t.id DESC OFFSET ${KEEP_TASKS}
    )`;
}

async function trimShots(sql: Sql): Promise<void> {
  const [row] = await sql`SELECT COALESCE(SUM(byte_size), 0) AS total FROM work_shots`;
  let total = Number(row?.total ?? 0);
  while (total > MAX_TOTAL_SHOT_BYTES) {
    const [oldest] = await sql`SELECT id, byte_size FROM work_shots ORDER BY created_at ASC, id ASC LIMIT 1`;
    if (!oldest) break;
    await sql`DELETE FROM work_shots WHERE id = ${Number(oldest.id)}`;
    total -= Number(oldest.byte_size);
  }
}

async function addShots(
  sql: Sql,
  botId: string,
  taskId: number,
  shots: unknown,
  sourcePrefix: string,
): Promise<number> {
  if (!Array.isArray(shots) || shots.length === 0) return 0;
  const parsed = shots.slice(0, MAX_SHOTS).map(parseShot).filter((shot) => shot !== null);
  let added = 0;
  for (const [i, shot] of parsed.entries()) {
    const key = `${sourcePrefix}:shot:${i}:${shot.size}`;
    const existing = await sql`SELECT id FROM work_shots WHERE bot_id = ${botId} AND source_key = ${key}`;
    if (existing.length > 0) continue;
    const count = await sql`SELECT COUNT(*)::int AS n FROM work_shots WHERE task_id = ${taskId}`;
    if (Number(count[0]?.n ?? 0) >= MAX_SHOTS) {
      await sql`
        DELETE FROM work_shots WHERE id = (
          SELECT id FROM work_shots WHERE task_id = ${taskId} ORDER BY created_at ASC, id ASC LIMIT 1
        )`;
    }
    await sql`
      INSERT INTO work_shots (task_id, bot_id, mime, bytes, byte_size, source_key)
      VALUES (${taskId}, ${botId}, ${shot.mime}, decode(${shot.b64}, 'base64'), ${shot.size}, ${key})
      ON CONFLICT (bot_id, source_key) DO NOTHING`;
    added += 1;
  }
  if (added > 0) await trimShots(sql);
  return added;
}

/** Opens a task, or fills in the one from the same job. Never checks the bot in. */
export async function recordTask(
  sql: Sql,
  botId: string,
  input: { summary?: unknown; project?: unknown; at?: Date; shots?: unknown; source_key?: string },
): Promise<{ task_id: number; created: boolean }> {
  await ensureSchema(sql);
  const at = input.at ?? new Date();
  const summary = typeof input.summary === 'string' ? cleanSummary(stripSecrets(input.summary)) : cleanText(input.summary, 280);
  const project = cleanText(input.project, MAX_PROJECT);
  const latest = await latestTask(sql, botId);
  if (latest && sameJob(latest, at, summary)) {
    if (summary && !latest.summary) {
      await sql`UPDATE work_tasks SET summary = ${summary} WHERE id = ${latest.id} AND summary IS NULL`;
    }
    if (project) await sql`UPDATE work_tasks SET project = COALESCE(project, ${project}) WHERE id = ${latest.id}`;
    await addShots(sql, botId, latest.id, input.shots, input.source_key ?? `task:${latest.id}:${at.toISOString()}`);
    return { task_id: latest.id, created: false };
  }
  const key = input.source_key ?? null;
  const [row] = await sql`
    INSERT INTO work_tasks (bot_id, project, summary, state, started_at, source_key)
    VALUES (${botId}, ${project}, ${summary}, 'in_progress', ${at.toISOString()}::timestamptz, ${key})
    ON CONFLICT (bot_id, source_key) DO UPDATE SET
      summary = COALESCE(work_tasks.summary, EXCLUDED.summary),
      project = COALESCE(work_tasks.project, EXCLUDED.project)
    RETURNING id`;
  const taskId = Number(row?.id);
  await addShots(sql, botId, taskId, input.shots, key ?? `task:${taskId}`);
  await trimTasks(sql, botId);
  return { task_id: taskId, created: true };
}

async function attachTask(sql: Sql, botId: string, at: Date, hint: string | null): Promise<number> {
  const latest = await latestTask(sql, botId);
  if (latest && latest.state === 'in_progress') return latest.id;
  if (latest) return latest.id;
  const created = await recordTask(sql, botId, { summary: hint, at, source_key: `open:${botId}:${at.toISOString()}` });
  return created.task_id;
}

export async function recordUpdate(
  sql: Sql,
  botId: string,
  input: { text?: unknown; at?: Date; shots?: unknown; source_key?: string },
): Promise<{ task_id: number }> {
  await ensureSchema(sql);
  const at = input.at ?? new Date();
  const text = cleanText(input.text);
  const taskId = await attachTask(sql, botId, at, text);
  if (text) {
    const key = input.source_key ?? `update:${botId}:${at.toISOString()}:${text}`;
    await sql`
      INSERT INTO work_updates (task_id, bot_id, body, at, source_key)
      VALUES (${taskId}, ${botId}, ${text}, ${at.toISOString()}::timestamptz, ${key})
      ON CONFLICT (bot_id, source_key) DO NOTHING`;
    await sql`
      DELETE FROM work_updates WHERE id IN (
        SELECT id FROM work_updates WHERE task_id = ${taskId}
        ORDER BY at DESC, id DESC OFFSET ${MAX_UPDATES}
      )`;
  }
  await addShots(sql, botId, taskId, input.shots, input.source_key ?? `update:${taskId}:${at.toISOString()}`);
  return { task_id: taskId };
}

export async function recordDone(
  sql: Sql,
  botId: string,
  input: { text?: unknown; at?: Date; shots?: unknown },
): Promise<{ task_id: number | null }> {
  await ensureSchema(sql);
  const at = input.at ?? new Date();
  const text = cleanText(input.text);
  const latest = await latestTask(sql, botId);
  let taskId = latest?.id ?? null;
  if (!latest) {
    const created = await recordTask(sql, botId, { summary: text, at, source_key: `done-open:${botId}:${at.toISOString()}` });
    taskId = created.task_id;
  }
  if (text) await recordUpdate(sql, botId, { text, at, shots: input.shots, source_key: `done:${botId}:${at.toISOString()}` });
  else if (taskId) await addShots(sql, botId, taskId, input.shots, `done:${taskId}:${at.toISOString()}`);
  if (taskId) {
    await sql`
      UPDATE work_tasks SET state = 'done', finished_at = COALESCE(finished_at, ${at.toISOString()}::timestamptz)
      WHERE id = ${taskId}`;
  }
  return { task_id: taskId };
}

export async function importHistory(sql: Sql, payload: unknown): Promise<{ imported: number; unknown: string[] }> {
  await ensureSchema(sql);
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return { imported: 0, unknown: [] };
  const bots = (payload as { bots?: unknown }).bots;
  if (typeof bots !== 'object' || bots === null || Array.isArray(bots)) return { imported: 0, unknown: [] };
  let imported = 0;
  const unknown: string[] = [];
  for (const [name, value] of Object.entries(bots as Record<string, unknown>)) {
    const botId = name;
    if (!isBotId(botId)) {
      unknown.push(name);
      continue;
    }
    if (typeof value !== 'object' || value === null) continue;
    const tasks = (value as { tasks?: unknown }).tasks;
    if (!Array.isArray(tasks)) continue;
    for (const raw of tasks) {
      if (typeof raw !== 'object' || raw === null) continue;
      const task = raw as Record<string, unknown>;
      const started = parseSeenAt(task.started_at) ?? (typeof task.started_at === 'string' ? new Date(task.started_at) : null);
      if (!started || Number.isNaN(started.getTime())) continue;
      const state = task.state === 'done' ? 'done' : 'in_progress';
      const summary = typeof task.summary === 'string' ? cleanSummary(stripSecrets(task.summary)) : null;
      const project = cleanText(task.project, MAX_PROJECT);
      const key = `import:${botId}:${started.toISOString()}`;
      const [row] = await sql`
        INSERT INTO work_tasks (bot_id, project, summary, state, started_at, finished_at, source_key)
        VALUES (
          ${botId}, ${project}, ${summary}, ${state}, ${started.toISOString()}::timestamptz,
          ${state === 'done' ? started.toISOString() : null}::timestamptz, ${key}
        )
        ON CONFLICT (bot_id, source_key) DO UPDATE SET
          summary = COALESCE(EXCLUDED.summary, work_tasks.summary),
          project = COALESCE(EXCLUDED.project, work_tasks.project),
          state = CASE WHEN work_tasks.state = 'done' THEN 'done' ELSE EXCLUDED.state END,
          finished_at = CASE
            WHEN work_tasks.state = 'done' OR EXCLUDED.state = 'done'
              THEN COALESCE(work_tasks.finished_at, EXCLUDED.finished_at, work_tasks.started_at)
            ELSE NULL
          END
        RETURNING id`;
      const taskId = Number(row?.id);
      const updates = Array.isArray(task.updates) ? task.updates : [];
      for (const item of updates) {
        if (typeof item !== 'object' || item === null) continue;
        const update = item as Record<string, unknown>;
        const at = parseSeenAt(update.at) ?? (typeof update.at === 'string' ? new Date(String(update.at)) : started);
        const text = cleanText(update.text);
        if (!text || !at || Number.isNaN(at.getTime())) continue;
        const updateKey = `import:${botId}:${taskId}:${at.toISOString()}:${text}`;
        await sql`
          INSERT INTO work_updates (task_id, bot_id, body, at, source_key)
          VALUES (${taskId}, ${botId}, ${text}, ${at.toISOString()}::timestamptz, ${updateKey})
          ON CONFLICT (bot_id, source_key) DO NOTHING`;
      }
      const shots = Array.isArray(task.shots) ? task.shots : [];
      await addShots(sql, botId, taskId, shots, `${key}:shots`);
      imported += 1;
      await trimTasks(sql, botId);
    }
  }
  return { imported, unknown };
}

export async function saveRepoItems(sql: Sql, botId: string, items: readonly RepoItem[]): Promise<void> {
  await ensureSchema(sql);
  await sql`DELETE FROM repo_items WHERE bot_id = ${botId}`;
  const pulls = items.filter((item) => item.type === 'pr').slice(0, 12);
  const commits = items.filter((item) => item.type === 'commit').slice(0, 18);
  for (const item of [...pulls, ...commits]) {
    const title = cleanText(item.title, 160);
    if (!title || !OWNER || !item.url.startsWith(`https://github.com/${OWNER}/`)) continue;
    await sql`
      INSERT INTO repo_items (bot_id, kind, repo, title, url, at, number, state)
      VALUES (${botId}, ${item.type}, ${item.repo}, ${title}, ${item.url}, ${item.at}::timestamptz, ${item.number ?? null}, ${item.state ?? null})
      ON CONFLICT (bot_id, url) DO UPDATE SET title = EXCLUDED.title, at = EXCLUDED.at, state = EXCLUDED.state`;
  }
}

export async function readHistory(sql: Sql, botId: string): Promise<BotHistory> {
  return withSchema(sql, () => readHistoryRows(sql, botId));
}

async function readHistoryRows(sql: Sql, botId: string): Promise<BotHistory> {
  const tasks = await sql`
    SELECT id, project, summary, state, started_at, finished_at FROM work_tasks t
    WHERE t.bot_id = ${botId}
      AND (
        t.summary IS NOT NULL
        OR EXISTS (SELECT 1 FROM work_updates u WHERE u.task_id = t.id)
        OR EXISTS (SELECT 1 FROM work_shots s WHERE s.task_id = t.id)
        OR t.id = (
          SELECT b.id FROM work_tasks b
          WHERE b.bot_id = ${botId}
            AND b.summary IS NULL
            AND NOT EXISTS (SELECT 1 FROM work_updates u WHERE u.task_id = b.id)
            AND NOT EXISTS (SELECT 1 FROM work_shots s WHERE s.task_id = b.id)
          ORDER BY b.started_at DESC, b.id DESC LIMIT 1
        )
      )
    ORDER BY t.started_at DESC, t.id DESC
    LIMIT ${KEEP_TASKS + 1}`;
  const ids = tasks.map((row) => Number(row.id));
  const updates = ids.length
    ? await sql`SELECT task_id, body, at FROM work_updates WHERE task_id = ANY(${ids}::bigint[]) ORDER BY at ASC, id ASC`
    : [];
  const shots = ids.length
    ? await sql`SELECT id, task_id, mime FROM work_shots WHERE task_id = ANY(${ids}::bigint[]) ORDER BY created_at ASC, id ASC`
    : [];
  const pulls = await sql`
    SELECT kind, repo, title, url, at, number, state FROM repo_items
    WHERE bot_id = ${botId} AND kind = 'pr' ORDER BY at DESC LIMIT 12`;
  const commits = await sql`
    SELECT kind, repo, title, url, at, number, state FROM repo_items
    WHERE bot_id = ${botId} AND kind = 'commit' ORDER BY at DESC LIMIT 18`;
  const repos = [...pulls, ...commits].sort((a, b) => Date.parse(String(b.at)) - Date.parse(String(a.at)));
  return {
    bot_id: botId,
    tasks: tasks.map((row) => toTask(row, updates, shots)),
    repos: repos.map((row) => ({
      type: row.kind === 'pr' ? 'pr' : 'commit',
      repo: String(row.repo),
      title: String(row.title),
      url: String(row.url),
      at: iso(row.at as Date | string) ?? '',
      ...(row.number ? { number: Number(row.number) } : {}),
      ...(row.state ? { state: String(row.state) } : {}),
    })),
  };
}

/**
 * The latest tasks of many coworkers in three queries, for showing a whole floor to a linked office. Tasks without a
 * title, an update or a screenshot are left out.
 */
export async function readRecentTasks(sql: Sql, botIds: readonly string[]): Promise<Map<string, HistoryTask[]>> {
  return withSchema(sql, async () => {
    const tasks = await sql`
      SELECT id, bot_id, project, summary, state, started_at, finished_at FROM (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY bot_id ORDER BY started_at DESC, id DESC) AS place
        FROM work_tasks t
        WHERE bot_id = ANY(${botIds}::text[]) AND (
          t.summary IS NOT NULL
          OR EXISTS (SELECT 1 FROM work_updates u WHERE u.task_id = t.id)
          OR EXISTS (SELECT 1 FROM work_shots s WHERE s.task_id = t.id)
        )
      ) AS ranked
      WHERE place <= ${KEEP_TASKS}
      ORDER BY started_at DESC, id DESC`;
    const ids = tasks.map((row) => Number(row.id));
    const updates = ids.length
      ? await sql`SELECT task_id, body, at FROM work_updates WHERE task_id = ANY(${ids}::bigint[]) ORDER BY at ASC, id ASC`
      : [];
    const shots = ids.length
      ? await sql`SELECT id, task_id, mime FROM work_shots WHERE task_id = ANY(${ids}::bigint[]) ORDER BY created_at ASC, id ASC`
      : [];
    const byBot = new Map<string, HistoryTask[]>();
    for (const row of tasks) {
      const bot = String(row.bot_id);
      byBot.set(bot, [...(byBot.get(bot) ?? []), toTask(row, updates, shots)]);
    }
    return byBot;
  });
}

type Row = Record<string, unknown>;

function toTask(row: Row, updates: readonly Row[], shots: readonly Row[]): HistoryTask {
  const id = Number(row.id);
  return {
    id,
    project: (row.project as string | null) ?? null,
    summary: (row.summary as string | null) ?? null,
    state: row.state === 'done' ? 'done' : 'in_progress',
    started_at: iso(row.started_at as Date | string) ?? new Date().toISOString(),
    finished_at: iso(row.finished_at as Date | string | null),
    updates: updates
      .filter((item) => Number(item.task_id) === id)
      .map((item) => ({ at: iso(item.at as Date | string) ?? '', text: String(item.body) })),
    shots: shots.filter((item) => Number(item.task_id) === id).map((item) => ({ id: Number(item.id), mime: String(item.mime) })),
  };
}

export async function readShot(sql: Sql, id: number): Promise<{ mime: string; bytes: Buffer } | null> {
  return withSchema(sql, () => readShotRow(sql, id));
}

async function readShotRow(sql: Sql, id: number): Promise<{ mime: string; bytes: Buffer } | null> {
  const [row] = await sql`SELECT mime, encode(bytes, 'base64') AS data FROM work_shots WHERE id = ${id}`;
  if (!row || typeof row.data !== 'string') return null;
  return { mime: String(row.mime), bytes: Buffer.from(row.data, 'base64') };
}

export function historyBotId(value: unknown): string | null {
  return isBotId(value) ? value : null;
}

export async function markSynced(sql: Sql, key: string): Promise<void> {
  await ensureSchema(sql);
  await sql`
    INSERT INTO office_sync (key, at) VALUES (${key}, NOW())
    ON CONFLICT (key) DO UPDATE SET at = NOW()`;
}

export async function lastSynced(sql: Sql, key: string): Promise<number | null> {
  return withSchema(sql, async () => {
    const [row] = await sql`SELECT at FROM office_sync WHERE key = ${key}`;
    return row ? new Date(row.at as Date | string).getTime() : null;
  });
}