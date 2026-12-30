import { BOT_IDS } from './roster.js';

/** A coworker stays at the desk for 8 hours after the last check-in. */
export const STALE_MINUTES = 8 * 60;
/** Clocks are never quite equal. A check-in from further ahead than this is a mistake. */
export const CLOCK_SKEW_MS = 5 * 60_000;
/**
 * New tasks are kept as events that need no handling, next to the whips. The id of the last one is all the game needs
 * to know: who, and whether it has shown that one already.
 */
export const TASK_ACTION = 'office.task';
/** How long the game still shows a reaction to a new task, for someone who was away for a while. */
export const TASK_SHOW_MINUTES = 30;
/** Two calls this close together are about the same task. */
export const TASK_DEBOUNCE_SECONDS = 10;
export const MAX_SWARM = 5;
/** A boost belongs to the job it was given for. Without any other sign, it is over this long after the last whip. */
export const BOOST_MINUTES = 30;
/**
 * Two bots can both report the same task, with some time in between. A task this soon after another one counts as the
 * same job, so it leaves alone a boost the owner may have just given.
 */
export const SAME_JOB_SECONDS = 3 * 60;
/** Two bare tasks this close together are the same job. */
export const BARE_JOB_SECONDS = 30;
/** Marks a swarm level that a bot set by itself, without a whip, so that one ends on its own too. */
export const LEVEL_ACTION = 'office.level';
/** Actions of events that are no whips. They are handled from the start, and no whip can pretend to be one. */
export const OWN_ACTIONS: readonly string[] = [TASK_ACTION, LEVEL_ACTION];
const MAX_SUMMARY = 280;

export type BotState = 'working' | 'idle';

export interface BotLiveStatus {
  status: BotState;
  task_summary: string | null;
  swarm_level: number;
  /** ISO timestamp, null for a coworker who never reported in. */
  updated_at: string | null;
  /** The latest new task, for as long as the game should show a reaction to it. */
  new_task_id?: number;
  /** Set when a coworker said working, and then went quiet for too long. */
  stale?: true;
}

/** A row of bot_status, the way the driver returns it. */
export interface BotRow {
  bot_id: string;
  status: string;
  task_summary: string | null;
  swarm_level: number;
  updated_at: Date | string;
  task_id?: number | string | null;
  /** The last whip or other change of the swarm level. Missing when that was too long ago to matter. */
  boosted_at?: Date | string | null;
}

const ISO_TIME = /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;

/** When a chat took place or a job was done, never later than now. Null for anything but a full ISO 8601 time with a time zone. */
export function parseSeenAt(value: unknown, now = Date.now()): Date | null {
  const time = typeof value === 'string' && ISO_TIME.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(time) || time > now + CLOCK_SKEW_MS ? null : new Date(Math.min(time, now));
}

export function clampSwarm(level: unknown): number {
  const value = Math.floor(Number(level));
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), MAX_SWARM) : 0;
}

export function liveStatus(row: BotRow, now = Date.now()): BotLiveStatus {
  const updated = new Date(row.updated_at);
  const known = !Number.isNaN(updated.getTime());
  // The level in the row can be left over from an old job. The next whip starts over at 1.
  // A missing boosted_at means the caller did not look it up, so the stored level is left alone.
  const boosted = row.boosted_at === undefined
    ? true
    : Boolean(row.boosted_at) && now - new Date(row.boosted_at as Date | string).getTime() < BOOST_MINUTES * 60_000;
  const status: BotLiveStatus = {
    status: row.status === 'working' ? 'working' : 'idle',
    task_summary: row.task_summary,
    swarm_level: boosted ? clampSwarm(row.swarm_level) : 0,
    updated_at: known ? updated.toISOString() : null,
    ...(row.task_id ? { new_task_id: Number(row.task_id) } : {}),
  };
  const quiet = !known || now - updated.getTime() > STALE_MINUTES * 60_000;
  return status.status === 'working' && quiet ? { ...status, status: 'idle', swarm_level: 0, stale: true } : status;
}

/** Every configured coworker. Anyone without a row is idle, and rows of strangers are left out. */
export function officeStatus(rows: readonly BotRow[], now = Date.now()): Record<string, BotLiveStatus> {
  const byId = new Map(rows.map((row) => [row.bot_id, row]));
  return Object.fromEntries(
    BOT_IDS.map((id) => {
      const row = byId.get(id);
      return [id, row ? liveStatus(row, now) : { status: 'idle', task_summary: null, swarm_level: 0, updated_at: null }];
    }),
  );
}

/** One tidy line. Control characters and invisible ones that can reorder text become spaces. */
export function cleanSummary(text: string): string | null {
  const line = text
    .replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(line);
  if (chars.length === 0) return null;
  return chars.length > MAX_SUMMARY ? `${chars.slice(0, MAX_SUMMARY - 3).join('').trimEnd()}...` : line;
}
