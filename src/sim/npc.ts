import type { Facing, MapDef, NpcDef, Rect, Vec2 } from '../types';
import { tileCenter } from '../types';
import { FOOT_H, FOOT_W, rectBlocked, rectsOverlap, type CollisionWorld } from './collision';
import { facingToward } from './interaction';
import { facingFor, moveWithCollision } from './movement';

const WALK_SPEED = 1.5;
const GIVE_UP_AFTER = 0.5;
const RESUME_WANDER = 1.2;
const RESUME_DESK = 2;
const ARRIVED = 1e-6;
/** Someone in a hurry looks for a way around this soon after being blocked. */
const HOME_RETRY = 0.25;
/** Tiles outside the wander radius that the way home may use to get around somebody. */
const HOME_DETOUR = 2;

/** Roam is everyday behavior, stay means feet on the floor, home means back to work right now. */
export interface NpcOrders {
  intent: 'roam' | 'stay' | 'home';
  /** Multiplies walking and animation speed. */
  pace: number;
}

const EVERYDAY: NpcOrders = { intent: 'roam', pace: 1 };

export interface NpcState {
  id: string;
  name: string;
  def: NpcDef;
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  mode: 'idle' | 'walk' | 'talk';
  animTime: number;
  /** Seconds until the next idle decision. */
  timer: number;
  /** Remaining tile centers to walk through, from pathIndex on. */
  path: Vec2[];
  pathIndex: number;
  blockedTime: number;
}

export interface NpcContext {
  map: MapDef;
  collision: CollisionWorld;
  /** Foot rects of the player and the other npcs. */
  blockers: readonly Rect[];
  rng: () => number;
  /** Everyday behavior when left out. */
  orders?: NpcOrders;
  /** Tiles that belong to somebody else, to walk across but not to rest on. */
  reserved?: readonly Vec2[];
}

const between = (rng: () => number, min: number, max: number): number => min + rng() * (max - min);
const idleTime = (rng: () => number): number => between(rng, 1.2, 4);
const deskTime = (rng: () => number): number => between(rng, 3, 8);

/** Desk npcs, and wanderers whose radius does not reach another tile, never leave home. */
export const staysPut = (def: NpcDef): boolean => def.behavior === 'desk' || !(def.wanderRadius >= 1);

export function createNpc(def: NpcDef, rng: () => number = Math.random): NpcState {
  const home = tileCenter(def.x, def.y);
  return {
    id: def.id,
    name: def.name,
    def,
    x: home.x,
    y: home.y,
    facing: def.facing,
    moving: false,
    mode: 'idle',
    animTime: 0,
    timer: staysPut(def) ? deskTime(rng) : idleTime(rng),
    path: [],
    pathIndex: 0,
    blockedTime: 0,
  };
}

function setMoving(npc: NpcState, moving: boolean): void {
  if (npc.moving === moving) return;
  npc.moving = moving;
  npc.animTime = 0;
}

function stop(npc: NpcState, mode: 'idle' | 'talk', timer: number): void {
  npc.mode = mode;
  npc.timer = timer;
  npc.path = [];
  npc.pathIndex = 0;
  npc.blockedTime = 0;
  setMoving(npc, false);
}

export function beginTalk(npc: NpcState, toward: Vec2): void {
  stop(npc, 'talk', 0);
  npc.facing = facingToward(npc, toward);
}

export function endTalk(npc: NpcState): void {
  if (npc.mode !== 'talk') return;
  stop(npc, 'idle', staysPut(npc.def) ? RESUME_DESK : RESUME_WANDER);
}

export function updateNpc(npc: NpcState, dt: number, ctx: NpcContext): void {
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  const { intent, pace } = ctx.orders ?? EVERYDAY;
  npc.animTime += dt * pace;
  if (npc.mode === 'talk') return;
  if (intent === 'stay') {
    if (npc.mode === 'walk') stop(npc, 'idle', idleTime(ctx.rng));
    return;
  }
  if (npc.mode === 'walk') {
    walk(npc, dt, pace, ctx);
    return;
  }
  if (intent === 'home') {
    headHome(npc, dt, ctx);
    return;
  }
  npc.timer -= dt;
  if (npc.timer > 0) return;
  if (staysPut(npc.def)) {
    glance(npc, ctx.rng);
    return;
  }
  const path = planPath(npc, ctx);
  if (path.length === 0) {
    npc.timer = idleTime(ctx.rng);
    return;
  }
  setOff(npc, path);
}

function setOff(npc: NpcState, path: Vec2[]): void {
  npc.path = path;
  npc.pathIndex = 0;
  npc.blockedTime = 0;
  npc.mode = 'walk';
}

/** Takes the shortest way back to the desk or home spot, then stays there and faces the work. */
function headHome(npc: NpcState, dt: number, ctx: NpcContext): void {
  const { def } = npc;
  const home = tileCenter(def.x, def.y);
  if (Math.hypot(home.x - npc.x, home.y - npc.y) <= ARRIVED) {
    npc.facing = def.facing;
    npc.timer = staysPut(def) ? RESUME_DESK : RESUME_WANDER;
    return;
  }
  npc.timer = Math.min(npc.timer, HOME_RETRY) - dt;
  if (npc.timer > 0) return;
  const path = planPath(npc, ctx, true);
  if (path.length === 0) npc.timer = HOME_RETRY;
  else setOff(npc, path);
}

function glance(npc: NpcState, rng: () => number): void {
  const home = npc.def.facing;
  if (npc.facing !== home) {
    npc.facing = home;
    npc.timer = deskTime(rng);
    return;
  }
  const first = rng() < 0.5;
  if (home === 'up' || home === 'down') npc.facing = first ? 'left' : 'right';
  else npc.facing = first ? 'up' : 'down';
  npc.timer = between(rng, 0.8, 1.6);
}

function walk(npc: NpcState, dt: number, pace: number, ctx: NpcContext): void {
  let budget = WALK_SPEED * pace * dt;
  while (budget > ARRIVED) {
    const goal = npc.path[npc.pathIndex];
    if (!goal) break;
    const dx = goal.x - npc.x;
    const dy = goal.y - npc.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= ARRIVED) {
      npc.x = goal.x;
      npc.y = goal.y;
      npc.pathIndex++;
      continue;
    }
    const step = Math.min(dist, budget);
    const next = moveWithCollision(
      ctx.collision,
      npc,
      (dx / dist) * step,
      (dy / dist) * step,
      ctx.blockers,
    );
    const moved = Math.hypot(next.x - npc.x, next.y - npc.y);
    npc.x = next.x;
    npc.y = next.y;
    npc.facing = facingFor(dx, dy, npc.facing);
    if (moved < step * 0.5) {
      npc.blockedTime += dt;
      setMoving(npc, false);
      if (npc.blockedTime > GIVE_UP_AFTER) stop(npc, 'idle', idleTime(ctx.rng));
      return;
    }
    npc.blockedTime = 0;
    setMoving(npc, true);
    budget -= step;
  }
  if (npc.pathIndex >= npc.path.length) stop(npc, 'idle', idleTime(ctx.rng));
}

/** True when the feet can sweep in a straight line between two points without touching anything. */
function legFree(ctx: NpcContext, a: Vec2, b: Vec2): boolean {
  const swept: Rect = {
    x: Math.min(a.x, b.x) - FOOT_W / 2,
    y: Math.min(a.y, b.y) - FOOT_H / 2,
    w: Math.abs(a.x - b.x) + FOOT_W,
    h: Math.abs(a.y - b.y) + FOOT_H,
  };
  if (rectBlocked(ctx.collision, swept, ctx.blockers)) return false;
  for (const d of ctx.map.doors) if (rectsOverlap(swept, d)) return false;
  return true;
}

/** Resting on or beside a door would block the way for the player. */
function nearDoor(map: MapDef, tx: number, ty: number): boolean {
  const around: Rect = { x: tx - 1, y: ty - 1, w: 3, h: 3 };
  return map.doors.some((d) => rectsOverlap(around, d));
}

const NEIGHBORS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0, -1],
  [-1, 0],
  [1, 0],
];

interface Node {
  tx: number;
  ty: number;
  center: Vec2;
  parent: Node | null;
}

/** A route to a random free tile in the radius, or to the home tile. Empty when there is none. */
function planPath(npc: NpcState, ctx: NpcContext, toHome = false): Vec2[] {
  const { def } = npc;
  const cx = Math.floor(npc.x);
  const cy = Math.floor(npc.y);
  const fromHome = (tx: number, ty: number): number => Math.hypot(tx - def.x, ty - def.y) - ARRIVED;
  // A detour can end outside the wander radius, and there has to be a way back in.
  const reach = Math.max(def.wanderRadius + (toHome ? HOME_DETOUR : 0), fromHome(cx, cy) + ARRIVED);
  const inRadius = (tx: number, ty: number): boolean => fromHome(tx, ty) <= reach;

  // A walk that was cut short ends between two tiles, so join the grid at the nearest free center.
  let start: Node | null = null;
  let startDist = Infinity;
  for (const [ox, oy] of [[0, 0] as const, ...NEIGHBORS]) {
    const tx = cx + ox;
    const ty = cy + oy;
    const center = tileCenter(tx, ty);
    const d = Math.hypot(center.x - npc.x, center.y - npc.y);
    if (d >= startDist || !inRadius(tx, ty) || !legFree(ctx, npc, center)) continue;
    start = { tx, ty, center, parent: null };
    startDist = d;
  }
  if (!start) return [];

  const width = ctx.collision.width;
  const seen = new Set<number>([start.ty * width + start.tx]);
  const queue: Node[] = [start];
  const goals: Node[] = [];
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i]!;
    if (toHome) {
      if (node.tx === def.x && node.ty === def.y) {
        goals.push(node);
        break;
      }
    } else if (
      (node.tx !== cx || node.ty !== cy) &&
      fromHome(node.tx, node.ty) <= def.wanderRadius &&
      !nearDoor(ctx.map, node.tx, node.ty) &&
      !ctx.reserved?.some((tile) => tile.x === node.tx && tile.y === node.ty)
    ) {
      goals.push(node);
    }
    for (const [ox, oy] of NEIGHBORS) {
      const tx = node.tx + ox;
      const ty = node.ty + oy;
      const key = ty * width + tx;
      if (seen.has(key) || !inRadius(tx, ty)) continue;
      const center = tileCenter(tx, ty);
      if (!legFree(ctx, node.center, center)) continue;
      seen.add(key);
      queue.push({ tx, ty, center, parent: node });
    }
  }
  const goal = goals[Math.min(goals.length - 1, Math.floor(ctx.rng() * goals.length))];
  const path: Vec2[] = [];
  for (let n: Node | null = goal ?? null; n; n = n.parent) path.push(n.center);
  return path.reverse();
}
