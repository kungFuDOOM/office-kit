import type { Facing, MapDef, NpcDef } from '../types';
import type { NpcOrders, NpcState } from './npc';

/** How long the exclamation mark stays above the head. */
export const POP_TIME = 1.5;
/** How long somebody types like mad after sitting down with a new task. */
export const TYPE_TIME = 6;
/** Someone who cannot get through to the next door for this long takes a shortcut. */
export const PATIENCE = 14;
/** Reaches every tile of a room, so the way can lead around anything. */
const ANYWHERE = 99;

/** What happens after a new task: a moment of surprise, the walk to the desk, and at last some typing. */
export interface Errand {
  phase: 'pop' | 'walk' | 'type';
  /** Seconds left in this phase. */
  left: number;
  /** Only for show, so afterwards everything goes back to how it was. */
  readonly preview: boolean;
}

/** One way out of a room: where to stand in front of the door, and where that leads. */
export interface Passage {
  x: number;
  y: number;
  facing: Facing;
  to: string;
  toX: number;
  toY: number;
}

const OPPOSITE: Readonly<Record<Facing, Facing>> = { up: 'down', down: 'up', left: 'right', right: 'left' };

function passages(maps: Readonly<Record<string, MapDef>>, from: string): Passage[] {
  return (maps[from]?.doors ?? []).flatMap((door) => {
    // The door back on the other side knows the free tile in front of this one.
    const back = maps[door.target]?.doors.find((other) => other.target === from);
    if (!back) return [];
    return [{ x: back.targetX, y: back.targetY, facing: OPPOSITE[back.facing], to: door.target, toX: door.targetX, toY: door.targetY }];
  });
}

/** The next door on the shortest way to another room. Null when there is no way, or no need for one. */
export function nextPassage(maps: Readonly<Record<string, MapDef>>, from: string, to: string): Passage | null {
  const seen = new Set([from]);
  const queue = from === to ? [] : passages(maps, from).map((first) => ({ first, at: first.to }));
  for (const { first, at } of queue) {
    if (at === to) return first;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const next of passages(maps, at)) queue.push({ first, at: next.to });
  }
  return null;
}

export const errandOrders = (errand: Errand): NpcOrders =>
  errand.phase === 'walk' ? { intent: 'home', pace: 2.2 } : { intent: 'stay', pace: errand.phase === 'type' ? 5 : 1 };

/** Makes a tile the place to be, wherever in the room somebody is. */
export function headFor(npc: NpcState, home: NpcDef, goal: { x: number; y: number; facing: Facing }): void {
  npc.def = { ...home, x: goal.x, y: goal.y, facing: goal.facing, behavior: 'desk', wanderRadius: ANYWHERE };
  npc.mode = 'idle';
  npc.moving = false;
  npc.path = [];
  npc.pathIndex = 0;
  npc.blockedTime = 0;
  npc.timer = 0;
}

export function hasArrived(npc: NpcState): boolean {
  return npc.mode === 'idle' && Math.hypot(npc.def.x + 0.5 - npc.x, npc.def.y + 0.5 - npc.y) < 1e-3;
}
