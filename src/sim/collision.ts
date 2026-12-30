import type { MapDef, Rect, TileDef } from '../types';

export interface CollisionWorld {
  width: number;
  height: number;
  /** One byte per tile, row major, 1 means solid. */
  solid: Uint8Array;
  /** Prop collision rectangles in tile units. */
  rects: Rect[];
}

export const FOOT_W = 0.56;
export const FOOT_H = 0.36;

/** Absorbs float error so a body resting flush against a wall does not count as inside it. */
const EPS = 1e-6;

export function footRect(x: number, y: number): Rect {
  return { x: x - FOOT_W / 2, y: y - FOOT_H / 2, w: FOOT_W, h: FOOT_H };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w - EPS &&
    b.x < a.x + a.w - EPS &&
    a.y < b.y + b.h - EPS &&
    b.y < a.y + a.h - EPS
  );
}

export function buildCollision(map: MapDef, tiles: Record<string, TileDef>): CollisionWorld {
  const { width, height } = map;
  const solid = new Uint8Array(width * height);
  const tileFor = (ch: string | undefined): TileDef | undefined => {
    const key = ch === undefined ? undefined : map.legend[ch];
    return key === undefined ? undefined : tiles[key];
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ground = tileFor(map.ground[y]?.[x]);
      const over = map.overlay?.[y]?.[x];
      const overlaySolid = over !== undefined && over !== ' ' && tileFor(over)?.solid === true;
      if (!ground || ground.solid || overlaySolid) solid[y * width + x] = 1;
    }
  }
  const rects: Rect[] = [];
  for (const prop of map.props) {
    const c = prop.collision;
    if (c && c.w > 0 && c.h > 0) rects.push({ x: c.x, y: c.y, w: c.w, h: c.h });
  }
  return { width, height, solid, rects };
}

export function isSolidTile(w: CollisionWorld, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= w.width || ty >= w.height) return true;
  return w.solid[ty * w.width + tx] === 1;
}

export function rectBlocked(w: CollisionWorld, r: Rect, extra?: readonly Rect[]): boolean {
  const x1 = Math.ceil(r.x + r.w - EPS);
  const y1 = Math.ceil(r.y + r.h - EPS);
  for (let ty = Math.floor(r.y + EPS); ty < y1; ty++) {
    for (let tx = Math.floor(r.x + EPS); tx < x1; tx++) {
      if (isSolidTile(w, tx, ty)) return true;
    }
  }
  for (const s of w.rects) if (rectsOverlap(r, s)) return true;
  if (extra) for (const s of extra) if (rectsOverlap(r, s)) return true;
  return false;
}

/** Every static solid the rect overlaps, with solid tiles reported as 1x1 rects. */
export function overlappingSolids(w: CollisionWorld, r: Rect): Rect[] {
  const hits: Rect[] = [];
  const x1 = Math.ceil(r.x + r.w - EPS);
  const y1 = Math.ceil(r.y + r.h - EPS);
  for (let ty = Math.floor(r.y + EPS); ty < y1; ty++) {
    for (let tx = Math.floor(r.x + EPS); tx < x1; tx++) {
      if (isSolidTile(w, tx, ty)) hits.push({ x: tx, y: ty, w: 1, h: 1 });
    }
  }
  for (const s of w.rects) if (rectsOverlap(r, s)) hits.push(s);
  return hits;
}

export function feetBlocked(
  w: CollisionWorld,
  x: number,
  y: number,
  extra?: readonly Rect[],
): boolean {
  return rectBlocked(w, footRect(x, y), extra);
}
