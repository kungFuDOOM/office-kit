import { describe, expect, it } from 'vitest';
import {
  buildCollision,
  feetBlocked,
  footRect,
  FOOT_H,
  FOOT_W,
  isSolidTile,
  rectBlocked,
  rectsOverlap,
} from '../src/sim/collision';
import { makeMap, makeProp, makeRoom, TILES } from './helpers';

describe('rects', () => {
  it('centers the foot rect on the feet point', () => {
    const r = footRect(3.5, 4.5);
    expect(r.x + r.w / 2).toBeCloseTo(3.5);
    expect(r.y + r.h / 2).toBeCloseTo(4.5);
    expect([r.w, r.h]).toEqual([FOOT_W, FOOT_H]);
  });

  it('does not count touching edges as overlap', () => {
    const a = { x: 0, y: 0, w: 1, h: 1 };
    expect(rectsOverlap(a, { x: 1, y: 0, w: 1, h: 1 })).toBe(false);
    expect(rectsOverlap(a, { x: 0, y: 1, w: 1, h: 1 })).toBe(false);
    expect(rectsOverlap(a, { x: 0.99, y: 0.99, w: 1, h: 1 })).toBe(true);
  });
});

describe('buildCollision', () => {
  it('marks walls solid and everything out of bounds solid', () => {
    const w = buildCollision(makeRoom(4, 4), TILES);
    expect(isSolidTile(w, 0, 0)).toBe(true);
    expect(isSolidTile(w, 1, 1)).toBe(false);
    for (const [x, y] of [[-1, 1], [4, 1], [1, -1], [1, 4]] as const) {
      expect(isSolidTile(w, x, y)).toBe(true);
    }
  });

  it('applies overlay solids and ignores spaces and walkable overlays', () => {
    const w = buildCollision(makeMap(['...'], { overlay: [' #r'] }), TILES);
    expect([0, 1, 2].map((x) => isSolidTile(w, x, 0))).toEqual([false, true, false]);
  });

  it('treats unknown, unmapped and missing ground as solid', () => {
    const map = makeMap(['.?u.'], { width: 5 });
    map.legend.u = 'not-a-tile';
    const w = buildCollision(map, TILES);
    expect([0, 1, 2, 3, 4].map((x) => isSolidTile(w, x, 0))).toEqual([
      false, true, true, false, true,
    ]);
  });

  it('collects prop rects, skipping props without collision or area', () => {
    const map = makeRoom(8, 8, {
      props: [
        makeProp({ x: 2.25, y: 3, w: 1.5, h: 0.5 }),
        makeProp({ x: 5, y: 5, w: 0, h: 1 }),
        { id: 'plain', type: 'box', x: 6, y: 6, layer: 'floor' },
      ],
    });
    const w = buildCollision(map, TILES);
    expect(w.rects).toEqual([{ x: 2.25, y: 3, w: 1.5, h: 0.5 }]);
    expect(feetBlocked(w, 3, 3.25)).toBe(true);
    expect(feetBlocked(w, 3, 3.5 + FOOT_H / 2)).toBe(false);
  });
});

describe('blocking', () => {
  it('blocks when the feet reach into a wall but not when flush', () => {
    const w = buildCollision(makeRoom(5, 5), TILES);
    expect(feetBlocked(w, 1 + FOOT_W / 2, 2.5)).toBe(false);
    expect(feetBlocked(w, 1 + FOOT_W / 2 - 0.01, 2.5)).toBe(true);
    expect(feetBlocked(w, 4 - FOOT_W / 2, 4 - FOOT_H / 2)).toBe(false);
  });

  it('includes extra rects only when given', () => {
    const w = buildCollision(makeRoom(5, 5), TILES);
    const r = footRect(2.5, 2.5);
    expect(rectBlocked(w, r)).toBe(false);
    expect(rectBlocked(w, r, [footRect(2.7, 2.5)])).toBe(true);
  });
});
