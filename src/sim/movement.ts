import type { Facing, Rect, Vec2 } from '../types';
import {
  feetBlocked,
  footRect,
  overlappingSolids,
  rectsOverlap,
  FOOT_H,
  FOOT_W,
  type CollisionWorld,
} from './collision';

/** Must stay below the foot size so a step can never jump over an obstacle. */
const MAX_STEP = 0.1;
const CORNER_ASSIST = 0.25;
/** Axis ratio above which an input counts as a diagonal for facing purposes. */
const DIAGONAL_RATIO = 0.75;

export function normalizeInput(dx: number, dy: number): Vec2 {
  const x = Number.isFinite(dx) ? dx : 0;
  const y = Number.isFinite(dy) ? dy : 0;
  const len = Math.hypot(x, y);
  return len > 1 ? { x: x / len, y: y / len } : { x, y };
}

export function facingFor(dx: number, dy: number, prev: Facing): Facing {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (!(ax + ay > 0)) return prev;
  if (Math.min(ax, ay) >= Math.max(ax, ay) * DIAGONAL_RATIO) {
    const consistent =
      (prev === 'right' && dx > 0) ||
      (prev === 'left' && dx < 0) ||
      (prev === 'down' && dy > 0) ||
      (prev === 'up' && dy < 0);
    if (consistent) return prev;
  }
  if (ax >= ay) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'down' : 'up';
}

type Axis = 'x' | 'y';
const half = (axis: Axis): number => (axis === 'x' ? FOOT_W : FOOT_H) / 2;
const size = (r: Rect, axis: Axis): number => (axis === 'x' ? r.w : r.h);

/** Moves p along one axis, stopping flush against whatever is in the way. */
function stepAxis(
  w: CollisionWorld,
  p: Vec2,
  axis: Axis,
  step: number,
  extra: readonly Rect[],
  assist: boolean,
): void {
  if (step === 0) return;
  const from = p[axis];
  p[axis] = from + step;
  if (!feetBlocked(w, p.x, p.y, extra)) return;

  const foot = footRect(p.x, p.y);
  const solids = overlappingSolids(w, foot);
  const dynamic = extra.filter((r) => rectsOverlap(foot, r));
  let to = p[axis];
  for (const s of [...solids, ...dynamic]) {
    to =
      step > 0
        ? Math.min(to, s[axis] - half(axis))
        : Math.max(to, s[axis] + size(s, axis) + half(axis));
  }
  // Never let the flush correction push backwards.
  p[axis] = step > 0 ? Math.max(from, to) : Math.min(from, to);
  const left = Math.abs(step) - Math.abs(p[axis] - from);

  // Characters are excluded so walking up to somebody does not slip past them.
  if (assist && dynamic.length === 0) nudge(w, p, axis, from + step, solids, left, extra);
}

/** Slides sideways around a corner that only just catches the feet. */
function nudge(
  w: CollisionWorld,
  p: Vec2,
  axis: Axis,
  goal: number,
  solids: readonly Rect[],
  budget: number,
  extra: readonly Rect[],
): void {
  const side: Axis = axis === 'x' ? 'y' : 'x';
  let toLow = Infinity;
  let toHigh = -Infinity;
  for (const s of solids) {
    toLow = Math.min(toLow, s[side] - half(side));
    toHigh = Math.max(toHigh, s[side] + size(s, side) + half(side));
  }
  const options = [toLow - p[side], toHigh - p[side]].sort((a, b) => Math.abs(a) - Math.abs(b));
  for (const need of options) {
    if (Math.abs(need) >= CORNER_ASSIST) return;
    const open: Vec2 = { x: p.x, y: p.y };
    open[side] += need;
    if (feetBlocked(w, open.x, open.y, extra)) continue;
    open[axis] = goal;
    if (feetBlocked(w, open.x, open.y, extra)) continue;
    p[side] += Math.sign(need) * Math.min(Math.abs(need), budget);
    return;
  }
}

function staticOverlap(w: CollisionWorld, x: number, y: number): number {
  const f = footRect(x, y);
  let area = 0;
  for (const s of overlappingSolids(w, f)) {
    area +=
      (Math.min(f.x + f.w, s.x + s.w) - Math.max(f.x, s.x)) *
      (Math.min(f.y + f.h, s.y + s.h) - Math.max(f.y, s.y));
  }
  return area;
}

/** From inside a solid, allow any step that does not go deeper, so there is always a way out. */
function escapeAxis(
  w: CollisionWorld,
  p: Vec2,
  axis: Axis,
  step: number,
  extra: readonly Rect[],
): void {
  if (step === 0) return;
  const next: Vec2 = { x: p.x, y: p.y };
  next[axis] += step;
  const foot = footRect(next.x, next.y);
  if (extra.some((r) => rectsOverlap(foot, r))) return;
  if (staticOverlap(w, next.x, next.y) > staticOverlap(w, p.x, p.y) + 1e-9) return;
  p[axis] = next[axis];
}

const NONE: readonly Rect[] = [];

export function moveWithCollision(
  w: CollisionWorld,
  pos: Vec2,
  dx: number,
  dy: number,
  extra: readonly Rect[] = NONE,
): Vec2 {
  const p: Vec2 = { x: pos.x, y: pos.y };
  // Nothing can travel further than the map, and the cap keeps the loop bounded.
  const limit = w.width + w.height;
  const mx = Number.isFinite(dx) ? Math.max(-limit, Math.min(limit, dx)) : 0;
  const my = Number.isFinite(dy) ? Math.max(-limit, Math.min(limit, dy)) : 0;
  if (mx === 0 && my === 0) return p;

  const start = footRect(p.x, p.y);
  const dynamic = extra.some((r) => rectsOverlap(start, r))
    ? extra.filter((r) => !rectsOverlap(start, r))
    : extra;

  const steps = Math.ceil(Math.max(Math.abs(mx), Math.abs(my)) / MAX_STEP);
  const sx = mx / steps;
  const sy = my / steps;
  let inside = feetBlocked(w, p.x, p.y);
  for (let i = 0; i < steps; i++) {
    if (inside) {
      escapeAxis(w, p, 'x', sx, dynamic);
      escapeAxis(w, p, 'y', sy, dynamic);
      inside = feetBlocked(w, p.x, p.y);
      continue;
    }
    const { x, y } = p;
    stepAxis(w, p, 'x', sx, dynamic, my === 0);
    stepAxis(w, p, 'y', sy, dynamic, mx === 0);
    if (p.x === x && p.y === y) break;
  }
  return p;
}
