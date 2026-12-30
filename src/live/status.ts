export const MAX_SWARM = 5;

/** What one coworker is really doing right now. */
export interface BotLive {
  status: 'working' | 'idle';
  task: string | null;
  /** Extra agents helping out, 0 to 5. */
  swarm: number;
  /** The id of a new task from the last half hour. Higher numbers are newer. */
  newTask?: number;
}

export type LiveBots = ReadonlyMap<string, BotLive>;

const MAX_TASK = 300;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function clampSwarm(level: unknown): number {
  return typeof level === 'number' && Number.isFinite(level) ? Math.min(Math.max(Math.floor(level), 0), MAX_SWARM) : 0;
}

function parseBot(raw: unknown): BotLive | null {
  if (!isObject(raw) || (raw.status !== 'working' && raw.status !== 'idle')) return null;
  const task = typeof raw.task_summary === 'string' ? raw.task_summary.trim().slice(0, MAX_TASK) : '';
  const newTask = raw.new_task_id;
  return {
    status: raw.status,
    task: task || null,
    swarm: raw.status === 'working' ? clampSwarm(raw.swarm_level) : 0,
    ...(typeof newTask === 'number' && Number.isSafeInteger(newTask) && newTask > 0 ? { newTask } : {}),
  };
}

/** Null unless this is the live status of an office. The demo answer of a server without a database does not count. */
export function parseLiveStatus(raw: unknown): LiveBots | null {
  if (!isObject(raw) || raw.mode !== 'live' || !isObject(raw.bots)) return null;
  const bots = new Map<string, BotLive>();
  for (const [id, value] of Object.entries(raw.bots)) {
    const bot = parseBot(value);
    if (bot) bots.set(id, bot);
  }
  return bots.size > 0 ? bots : null;
}
