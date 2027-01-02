/**
 * What two linked offices tell each other. The server and the game share this file, and everything that crosses an
 * office boundary goes through these cleaners, so it imports nothing.
 */

export const ACCESS_LEVELS = ['read_only', 'full'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** How much of its work an office shows the other side, least first. */
export const SHARE_LEVELS = ['status', 'titles', 'full_laptops'] as const;
export type ShareLevel = (typeof SHARE_LEVELS)[number];

export const ACCESS_NAMES: Readonly<Record<AccessLevel, string>> = { read_only: 'Read only', full: 'Full' };
export const SHARE_NAMES: Readonly<Record<ShareLevel, string>> = {
  status: 'Status only',
  titles: 'Task titles',
  full_laptops: 'Full laptops',
};

export const MAX_FLOOR_BOTS = 30;
export const MAX_FLOOR_TASKS = 6;
export const MAX_FLOOR_UPDATES = 20;
export const MAX_FLOOR_SHOTS = 3;
const SHOT_MIMES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export interface FloorShot {
  id: number;
  mime: string;
}

export interface FloorTask {
  id: number;
  project: string | null;
  summary: string | null;
  state: 'in_progress' | 'done';
  started_at: string;
  finished_at: string | null;
  updates: { at: string; text: string }[];
  shots: FloorShot[];
}

export interface FloorBot {
  id: string;
  name: string;
  role: string;
  /** Empty when the other office sent something that cannot be a sprite name. */
  sprite: string;
  status: 'working' | 'idle';
  /** Extra agents helping out, 0 to 5. */
  swarm_level: number;
  updated_at: string | null;
  /** Only with `titles` and `full_laptops`. */
  task_summary?: string | null;
  /** Only with `titles` and `full_laptops`, and only where history travels along. */
  tasks?: FloorTask[];
}

export interface Floor {
  officeName: string;
  shareLevel: ShareLevel;
  bots: FloorBot[];
}

type Redact = (text: string) => string;
const keep: Redact = (text) => text;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isAccessLevel = (value: unknown): value is AccessLevel => ACCESS_LEVELS.includes(value as AccessLevel);
export const isShareLevel = (value: unknown): value is ShareLevel => SHARE_LEVELS.includes(value as ShareLevel);

/** One tidy line of at most `max` characters, or null. */
export function oneLine(value: unknown, max: number, redact: Redact = keep): string | null {
  if (typeof value !== 'string') return null;
  const line = redact(value.slice(0, max * 4))
    .replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!line) return null;
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 3).join('').trimEnd()}...` : line;
}

function time(value: unknown): string | null {
  const at = typeof value === 'string' && value.length <= 40 ? Date.parse(value) : NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

const isNumberId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);

function cleanTask(raw: unknown, level: ShareLevel, redact: Redact): FloorTask | null {
  if (level === 'status' || !isObject(raw) || !isNumberId(raw.id)) return null;
  const started = time(raw.started_at);
  if (!started) return null;
  const full = level === 'full_laptops';
  return {
    id: raw.id,
    project: full ? oneLine(raw.project, 80, redact) : null,
    summary: oneLine(raw.summary, 280, redact),
    state: raw.state === 'done' ? 'done' : 'in_progress',
    started_at: started,
    finished_at: time(raw.finished_at),
    updates: full
      ? list(raw.updates, MAX_FLOOR_UPDATES).flatMap((item) => {
          if (!isObject(item)) return [];
          const at = time(item.at);
          const text = oneLine(item.text, 500, redact);
          return at && text ? [{ at, text }] : [];
        })
      : [],
    shots: full
      ? list(raw.shots, MAX_FLOOR_SHOTS).flatMap((item) =>
          isObject(item) && isNumberId(item.id) && SHOT_MIMES.includes(item.mime as string)
            ? [{ id: item.id, mime: item.mime as string }]
            : [],
        )
      : [],
  };
}

/** The tasks a share level lets through. Without titles or updates there is nothing to say about a task. */
export function cleanTasks(raw: unknown, level: ShareLevel, redact: Redact = keep): FloorTask[] {
  return list(raw, MAX_FLOOR_TASKS)
    .map((item) => cleanTask(item, level, redact))
    .filter((task): task is FloorTask => task !== null && (task.summary !== null || task.updates.length > 0 || task.shots.length > 0));
}

/** Builds a fresh object field by field, so nothing the share level does not allow can ride along. */
export function cleanBot(raw: unknown, level: ShareLevel, redact: Redact = keep): FloorBot | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  const working = raw.status === 'working';
  const swarm = Math.floor(Number(raw.swarm_level));
  const bot: FloorBot = {
    id: raw.id,
    name: oneLine(raw.name, 40, redact) ?? 'Coworker',
    role: oneLine(raw.role, 60, redact) ?? 'Team member',
    sprite: typeof raw.sprite === 'string' && ID.test(raw.sprite) ? raw.sprite : '',
    status: working ? 'working' : 'idle',
    swarm_level: working && Number.isFinite(swarm) ? Math.min(Math.max(swarm, 0), 5) : 0,
    updated_at: time(raw.updated_at),
  };
  if (level !== 'status') {
    bot.task_summary = working ? oneLine(raw.task_summary, 280, redact) : null;
    if (raw.tasks !== undefined) bot.tasks = cleanTasks(raw.tasks, level, redact);
  }
  return bot;
}

/** At most one office full of coworkers, every id once. */
export function cleanBots(raw: unknown, level: ShareLevel, redact: Redact = keep): FloorBot[] {
  const seen = new Set<string>();
  const bots: FloorBot[] = [];
  for (const item of list(raw, MAX_FLOOR_BOTS)) {
    const bot = cleanBot(item, level, redact);
    if (!bot || seen.has(bot.id)) continue;
    seen.add(bot.id);
    bots.push(bot);
  }
  return bots;
}

/** Null when it is not a floor at all. */
export function parseFloor(raw: unknown): Floor | null {
  if (!isObject(raw) || !isShareLevel(raw.shareLevel) || !Array.isArray(raw.bots)) return null;
  return {
    officeName: oneLine(raw.officeName, 60) ?? 'Office',
    shareLevel: raw.shareLevel,
    bots: cleanBots(raw.bots, raw.shareLevel),
  };
}
