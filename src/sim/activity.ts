import type { NpcDef } from '../types';
import { staysPut, type NpcOrders } from './npc';

/** How a coworker slacks off: asleep on the job, glued to a phone, or moving like treacle. */
export type SlackKind = 'doze' | 'phone' | 'shuffle';
export type ActivityMode = 'working' | 'slacking' | 'startled' | 'hustling';
export type Reaction = 'startled' | 'annoyed';

/**
 * Free is the everyday mix of work and slacking. With live status the real world decides instead: at the desk nobody
 * slacks off, and on a break nobody works for longer than a hustle.
 */
export type Duty = 'free' | 'desk' | 'break';

/** How a coworker spends a break: slacking, on a stroll, or null for standing around with something like a coffee. */
export type Pastime = SlackKind | 'stroll' | null;

export const STARTLED_TIME = 0.75;
export const HUSTLE_TIME = 18;
export const ANNOYED_TIME = 1.3;
/** The first slacker in each room holds out long enough for the player to find them. */
export const OPENING_SLACK_TIME = 600;

const WORK_TIME = [25, 55] as const;
const SLACK_TIME = [25, 45] as const;

export interface Activity {
  /** Empty for diligent coworkers, who never slack off on their own. */
  readonly kinds: readonly SlackKind[];
  duty: Duty;
  pastime: Pastime;
  mode: ActivityMode;
  slack: SlackKind | null;
  /** Seconds left in the current mode. Unused for diligent coworkers at work. */
  timer: number;
  /** Seconds of glaring left. The current mode waits until it is over. */
  annoyed: number;
}

const between = (rng: () => number, [min, max]: readonly [number, number]): number => min + rng() * (max - min);

/** Someone who never leaves the desk cannot dawdle around the room, so that becomes phone time. */
function fit(kind: SlackKind, def: NpcDef): SlackKind {
  return kind === 'shuffle' && staysPut(def) ? 'phone' : kind;
}

export function createActivity(def: NpcDef, kinds: readonly SlackKind[], rng: () => number): Activity {
  return {
    kinds: [...new Set(kinds.map((kind) => fit(kind, def)))],
    duty: 'free',
    pastime: null,
    mode: 'working',
    slack: null,
    timer: between(rng, WORK_TIME),
    annoyed: 0,
  };
}

function enter(activity: Activity, mode: ActivityMode, timer: number): void {
  activity.mode = mode;
  activity.timer = timer;
  activity.slack = null;
  activity.annoyed = 0;
}

export function startSlacking(activity: Activity, def: NpcDef, kind: SlackKind, seconds: number): void {
  enter(activity, 'slacking', seconds);
  activity.slack = fit(kind, def);
}

/** Starts over with whatever the new duty asks for. A break lasts until the next change of duty. */
export function setDuty(activity: Activity, duty: Duty, pastime: Pastime, rng: () => number): void {
  activity.duty = duty;
  activity.pastime = pastime;
  if (duty === 'break') takeBreak(activity);
  else enter(activity, 'working', between(rng, WORK_TIME));
}

function takeBreak(activity: Activity): void {
  enter(activity, 'slacking', Infinity);
  activity.slack = activity.pastime === 'stroll' ? null : activity.pastime;
}

/** Moves the clock on. `resting` is false mid walk, where nodding off could block a doorway. */
export function updateActivity(
  activity: Activity,
  def: NpcDef,
  dt: number,
  resting: boolean,
  rng: () => number,
): void {
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  if (activity.annoyed > 0) {
    activity.annoyed = Math.max(activity.annoyed - dt, 0);
    return;
  }
  const diligent = activity.kinds.length === 0;
  if (activity.mode === 'working' && (diligent || activity.duty === 'desk')) return;
  activity.timer = Math.max(activity.timer - dt, 0);
  if (activity.timer > 0) return;
  switch (activity.mode) {
    case 'working': {
      if (!resting) return;
      const kind = activity.kinds[Math.floor(rng() * activity.kinds.length)] ?? activity.kinds[0];
      if (kind) startSlacking(activity, def, kind, between(rng, SLACK_TIME));
      return;
    }
    case 'startled':
      enter(activity, 'hustling', HUSTLE_TIME);
      return;
    case 'slacking':
    case 'hustling':
      if (activity.duty === 'break') takeBreak(activity);
      else enter(activity, 'working', between(rng, WORK_TIME));
      return;
  }
}

/** The whip lands. Slackers jump, everyone else is only offended. Null while still in the air. */
export function whipActivity(activity: Activity): Reaction | null {
  if (activity.mode === 'startled') return null;
  if (activity.mode === 'slacking') {
    enter(activity, 'startled', STARTLED_TIME);
    return 'startled';
  }
  activity.annoyed = ANNOYED_TIME;
  return 'annoyed';
}

/** Skips the rest of a short reaction, for when the player leaves the room halfway through one. */
export function settleActivity(activity: Activity): void {
  activity.annoyed = 0;
  if (activity.mode === 'startled') enter(activity, 'hustling', HUSTLE_TIME);
}

/** What the current activity means for the legs. */
export function ordersFor(activity: Activity): NpcOrders {
  if (activity.annoyed > 0) return { intent: 'stay', pace: 1 };
  switch (activity.mode) {
    case 'working':
      return { intent: 'roam', pace: 1 };
    case 'slacking':
      if (activity.slack === null && activity.pastime === 'stroll') return { intent: 'roam', pace: 0.7 };
      return activity.slack === 'shuffle' ? { intent: 'roam', pace: 0.3 } : { intent: 'stay', pace: 0.35 };
    case 'startled':
      return { intent: 'stay', pace: 1 };
    case 'hustling':
      return { intent: 'home', pace: 2.4 };
  }
}
