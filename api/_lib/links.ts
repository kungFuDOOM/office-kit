/** Linked offices: what this office shows others, what it keeps about guests, and keeping guest floors current. */
import { createHash, randomBytes } from 'node:crypto';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import { waitUntil } from '@vercel/functions';
import { CONFIG } from '../../src/config/office.js';
import {
  cleanBots,
  cleanTasks,
  isAccessLevel,
  isShareLevel,
  oneLine,
  type AccessLevel,
  type FloorBot,
  type FloorTask,
  type ShareLevel,
} from '../../src/links/types.js';
import { MAX_SHOT_BYTES, parseShot, readRecentTasks, readShot } from './history.js';
import { json } from './http.js';
import { allowsLocalLinks, callOffice, type Remote } from './linkNet.js';
import { BOT_IDS } from './roster.js';
import { withSchema } from './schema.js';
import { stripSecrets } from './secrets.js';
import { BOOST_MINUTES, officeStatus, STALE_MINUTES, TASK_ACTION, type BotRow } from './status.js';

export type Sql = NeonQueryFunction<false, false>;

export const MAX_INVITES = 20;
export const MAX_LINKS = 10;
/** A guest floor with all its history. */
export const MAX_FLOOR_BODY = 1_500_000;
/** One screenshot in base64, and a little around it. */
export const MAX_SHOT_BODY = Math.ceil(MAX_SHOT_BYTES * 1.4) + 1000;
const MAX_GUEST_SHOTS = 30;
/** Screenshots sent along with one sync. The rest follow with the next ones. */
const SHOTS_PER_SYNC = 3;
const SYNC_TIMEOUT = 3000;
const PUSHED_UPDATES = 8;

export const officeName = (): string => oneLine(CONFIG.officeName, 60) ?? 'Office';
export const newToken = (): string => randomBytes(32).toString('base64url');
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

export interface Invite {
  id: number;
  label: string;
  access_level: AccessLevel;
  share_level: ShareLevel;
}

/** The invite this request holds the key to, or null. Revoked ones are as good as never made. */
export async function inviteFor(sql: Sql, request: Request): Promise<Invite | null> {
  const token = /^Bearer +([A-Za-z0-9_-]{43})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return null;
  const hash = tokenHash(token);
  const [row] = await withSchema(sql, () => sql`
    UPDATE office_invites SET last_seen_at = NOW() WHERE token_hash = ${hash} AND revoked_at IS NULL
    RETURNING id, label, access_level, share_level`);
  if (!row || !isAccessLevel(row.access_level) || !isShareLevel(row.share_level)) return null;
  return { id: Number(row.id), label: String(row.label), access_level: row.access_level, share_level: row.share_level };
}

/** This office's coworkers, with nothing the share level leaves out. History comes separately. */
export async function ownFloor(sql: Sql, level: ShareLevel): Promise<FloorBot[]> {
  const rows = await withSchema(sql, () => sql`
    SELECT bot_id, status, task_summary, swarm_level, updated_at, boosted_at FROM bot_status
    LEFT JOIN (
      SELECT bot_id, MAX(created_at) AS boosted_at FROM whip_events
      WHERE action <> ${TASK_ACTION} AND created_at > NOW() - make_interval(mins => ${BOOST_MINUTES}::int)
      GROUP BY bot_id
    ) AS boosts USING (bot_id)`);
  const status = officeStatus(rows as BotRow[]);
  return cleanBots(
    CONFIG.coworkers.map(({ id, name, role, sprite }) => ({ ...status[id], id, name, role, sprite })),
    level,
    stripSecrets,
  );
}

/** One coworker's tasks as far as the share level goes. */
export async function ownTasks(sql: Sql, botId: string, level: ShareLevel): Promise<FloorTask[]> {
  if (level === 'status' || !BOT_IDS.includes(botId)) return [];
  return cleanTasks((await readRecentTasks(sql, [botId])).get(botId), level, stripSecrets);
}

/** The whole floor with history, the way it is pushed to a host. */
async function snapshot(sql: Sql, level: ShareLevel): Promise<FloorBot[]> {
  const bots = await ownFloor(sql, level);
  if (level === 'status') return bots;
  const history = await readRecentTasks(sql, bots.map((bot) => bot.id));
  let shots = 0;
  for (const bot of bots) {
    bot.tasks = cleanTasks(history.get(bot.id), level, stripSecrets);
    let shown = false;
    for (const task of bot.tasks) {
      task.updates = task.updates.slice(-PUSHED_UPDATES);
      // One task's screenshots per coworker, the newest, and not more than a host keeps.
      if (shown || shots >= MAX_GUEST_SHOTS) task.shots = [];
      else task.shots = task.shots.slice(-(MAX_GUEST_SHOTS - shots));
      if (task.shots.length > 0) shown = true;
      shots += task.shots.length;
    }
  }
  // Very chatty teams lose older tasks before they lose the whole push.
  for (let keep = 3; keep > 0 && JSON.stringify(bots).length > MAX_FLOOR_BODY - 1000; keep--) {
    for (const bot of bots) bot.tasks = bot.tasks?.slice(0, keep);
  }
  return bots;
}

/** Stores what a guest pushed, and says which screenshots are still to come. Null when the invite is gone. */
export async function saveGuestFloor(sql: Sql, inviteId: number, body: Record<string, unknown>): Promise<number[] | null> {
  const level = isShareLevel(body.shareLevel) ? body.shareLevel : 'status';
  const name = oneLine(body.officeName, 60, stripSecrets) ?? 'Guest office';
  const bots = cleanBots(body.bots, level, stripSecrets);
  // Checked again inside the statement, so a floor cannot come back after a revoke that happened just now.
  const saved = await withSchema(sql, () => sql`
    INSERT INTO office_guest_floors (invite_id, office_name, share_level, bots, updated_at)
    SELECT id, ${name}::text, ${level}::text, ${JSON.stringify(bots)}::jsonb, NOW() FROM office_invites
    WHERE id = ${inviteId} AND revoked_at IS NULL AND access_level = 'full'
    ON CONFLICT (invite_id) DO UPDATE SET
      office_name = EXCLUDED.office_name, share_level = EXCLUDED.share_level, bots = EXCLUDED.bots, updated_at = NOW()
    RETURNING invite_id`);
  if (saved.length === 0) return null;
  const wanted = shotIds(bots);
  await withSchema(sql, () => sql`
    DELETE FROM office_guest_shots WHERE invite_id = ${inviteId} AND NOT (shot_id = ANY(${wanted}::bigint[]))`);
  const have = new Set((await storedShots(sql, inviteId)).map(Number));
  return wanted.filter((id) => !have.has(id));
}

const shotIds = (bots: readonly FloorBot[]): number[] =>
  [...new Set(bots.flatMap((bot) => (bot.tasks ?? []).flatMap((task) => task.shots.map((shot) => shot.id))))].slice(0, MAX_GUEST_SHOTS);

async function storedShots(sql: Sql, inviteId: number): Promise<number[]> {
  const rows = await withSchema(sql, () => sql`SELECT shot_id FROM office_guest_shots WHERE invite_id = ${inviteId}`);
  return rows.map((row) => Number(row.shot_id));
}

/** Only a screenshot the stored floor refers to is taken. */
export async function saveGuestShot(sql: Sql, inviteId: number, raw: unknown): Promise<boolean> {
  const shot = parseShot(raw);
  const id = (raw as { id?: unknown } | null)?.id;
  if (!shot || !Number.isSafeInteger(id)) return false;
  const floor = await guestFloor(sql, inviteId);
  if (!floor || floor.shareLevel !== 'full_laptops' || !shotIds(floor.bots).includes(id as number)) return false;
  await withSchema(sql, () => sql`
    INSERT INTO office_guest_shots (invite_id, shot_id, mime, bytes)
    SELECT id, ${id as number}::bigint, ${shot.mime}::text, decode(${shot.b64}, 'base64') FROM office_invites
    WHERE id = ${inviteId} AND revoked_at IS NULL
    ON CONFLICT (invite_id, shot_id) DO NOTHING`);
  return true;
}

export interface GuestFloor {
  officeName: string;
  shareLevel: ShareLevel;
  updatedAt: string;
  bots: FloorBot[];
}

/** A guest floor as it was pushed, with the history still in it. */
export async function guestFloor(sql: Sql, inviteId: number): Promise<GuestFloor | null> {
  const [row] = await withSchema(sql, () => sql`
    SELECT f.office_name, f.share_level, f.bots, f.updated_at FROM office_guest_floors f
    JOIN office_invites i ON i.id = f.invite_id
    WHERE f.invite_id = ${inviteId} AND i.revoked_at IS NULL`);
  if (!row || !isShareLevel(row.share_level)) return null;
  const bots = cleanBots(row.bots, row.share_level);
  // A guest that stops pushing does not keep its people at work for ever.
  for (const bot of bots) {
    if (bot.status === 'working' && Date.now() - Date.parse(bot.updated_at ?? '') <= STALE_MINUTES * 60_000) continue;
    bot.status = 'idle';
    bot.swarm_level = 0;
    if (bot.task_summary !== undefined) bot.task_summary = null;
  }
  return {
    officeName: String(row.office_name),
    shareLevel: row.share_level,
    updatedAt: new Date(row.updated_at as string).toISOString(),
    bots,
  };
}

/** One guest coworker's tasks, with only the screenshots that have arrived. */
export async function guestTasks(sql: Sql, inviteId: number, botId: string): Promise<FloorTask[] | null> {
  const floor = await guestFloor(sql, inviteId);
  if (!floor) return null;
  const have = new Set(await storedShots(sql, inviteId));
  const tasks = floor.bots.find((bot) => bot.id === botId)?.tasks ?? [];
  return tasks.map((task) => ({ ...task, shots: task.shots.filter((shot) => have.has(shot.id)) }));
}

export async function guestShot(sql: Sql, inviteId: number, shotId: number): Promise<{ mime: string; bytes: Buffer } | null> {
  const [row] = await withSchema(sql, () => sql`
    SELECT s.mime, encode(s.bytes, 'base64') AS data FROM office_guest_shots s
    JOIN office_invites i ON i.id = s.invite_id
    WHERE s.invite_id = ${inviteId} AND s.shot_id = ${shotId} AND i.revoked_at IS NULL`);
  if (!row || typeof row.data !== 'string') return null;
  return { mime: String(row.mime), bytes: Buffer.from(row.data, 'base64') };
}

export async function removeGuestFloor(sql: Sql, inviteId: number): Promise<void> {
  await withSchema(sql, () => sql`DELETE FROM office_guest_shots WHERE invite_id = ${inviteId}`);
  await withSchema(sql, () => sql`DELETE FROM office_guest_floors WHERE invite_id = ${inviteId}`);
}

export function picture(shot: { mime: string; bytes: Buffer } | null): Response {
  if (!shot) return json({ error: 'not_found' }, 404);
  return new Response(new Uint8Array(shot.bytes), {
    status: 200,
    headers: { 'Content-Type': shot.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** An office this one has joined. Holds secrets, so it never goes into a response as it is. */
export interface Link extends Remote {
  id: number;
  office_name: string;
  access_level: AccessLevel;
  share_level: ShareLevel;
  guest_share_level: ShareLevel;
}

export function toLink(row: Record<string, unknown>): Link {
  return {
    id: Number(row.id),
    host_url: String(row.host_url),
    token: String(row.token),
    bypass_secret: (row.bypass_secret as string | null) ?? null,
    office_name: String(row.office_name),
    access_level: isAccessLevel(row.access_level) ? row.access_level : 'read_only',
    share_level: isShareLevel(row.share_level) ? row.share_level : 'status',
    guest_share_level: isShareLevel(row.guest_share_level) ? row.guest_share_level : 'status',
  };
}

/** Sends this office's floor to one host, and then a few of the screenshots it asks for. */
async function pushFloor(sql: Sql, link: Link, bots: FloorBot[], allowLocal: boolean): Promise<boolean> {
  const send = (body: unknown) => callOffice(link, '/api/links/feed', { method: 'POST', body, timeout: SYNC_TIMEOUT, allowLocal });
  const reply = await send({ officeName: officeName(), shareLevel: link.guest_share_level, bots });
  if (reply?.status === 401 && reply.body?.error === 'invite_invalid') {
    await sql`UPDATE office_links SET revoked = true WHERE id = ${link.id}`;
  }
  if (reply?.status !== 200) return false;
  await sql`UPDATE office_links SET last_synced_at = NOW() WHERE id = ${link.id}`;
  const need = Array.isArray(reply.body?.need) ? reply.body.need : [];
  if (link.guest_share_level !== 'full_laptops') return true;
  const offered = new Set(shotIds(bots));
  for (const id of need.filter((item): item is number => offered.has(item as number)).slice(0, SHOTS_PER_SYNC)) {
    const shot = await readShot(sql, id);
    if (shot) await send({ shot: { id, mime: shot.mime, data: shot.bytes.toString('base64') } });
  }
  return true;
}

/** Refreshes the guest floor in every office that gave this one full access. */
export async function syncLinks(sql: Sql, request: Request, only?: number): Promise<void> {
  const rows = await withSchema(sql, () => sql`
    SELECT * FROM office_links WHERE access_level = 'full' AND NOT revoked ORDER BY id LIMIT ${MAX_LINKS}`);
  const links = rows.map(toLink).filter((link) => only === undefined || link.id === only);
  if (links.length === 0) return;
  const floors = new Map<ShareLevel, Promise<FloorBot[]>>();
  const floor = (level: ShareLevel): Promise<FloorBot[]> => {
    let made = floors.get(level);
    if (!made) floors.set(level, (made = snapshot(sql, level)));
    return made;
  };
  const allowLocal = allowsLocalLinks(request);
  await Promise.allSettled(links.map(async (link) => pushFloor(sql, link, await floor(link.guest_share_level), allowLocal)));
}

/** Longest a check-in waits for the sync where it cannot be left running. */
const SYNC_WAIT = 4000;

/**
 * A sync after a check-in that the bot does not wait for. Vercel keeps the function alive until it is done. Anywhere
 * else the request waits for it, but not for long, and it never fails the request either way.
 */
export async function syncLater(sql: Sql, request: Request): Promise<void> {
  const work = syncLinks(sql, request).catch((error: unknown) => {
    console.warn('Guest floor sync failed:', error instanceof Error ? error.name : 'unknown error');
  });
  if (process.env.VERCEL) {
    waitUntil(work);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise<void>((done) => (timer = setTimeout(done, SYNC_WAIT)))]);
  clearTimeout(timer);
}
