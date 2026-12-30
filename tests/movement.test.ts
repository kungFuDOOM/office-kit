import { describe, expect, it } from 'vitest';
import {
  buildCollision,
  feetBlocked,
  footRect,
  FOOT_H,
  FOOT_W,
  rectsOverlap,
} from '../src/sim/collision';
import { facingFor, moveWithCollision, normalizeInput } from '../src/sim/movement';
import { makeMap, makeProp, makeRoom, seededRng, TILES } from './helpers';

const HW = FOOT_W / 2;
const HH = FOOT_H / 2;
const room = buildCollision(makeRoom(10, 10), TILES);

describe('normalizeInput', () => {
  it('gives diagonals the same speed as straight lines', () => {
    const v = normalizeInput(1, -1);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1);
    expect(v.x).toBeCloseTo(-v.y);
    expect(normalizeInput(1, 0)).toEqual({ x: 1, y: 0 });
  });

  it('keeps analog magnitude and survives bad numbers', () => {
    expect(normalizeInput(0.3, 0.2)).toEqual({ x: 0.3, y: 0.2 });
    expect(normalizeInput(NaN, 1)).toEqual({ x: 0, y: 1 });
    expect(normalizeInput(NaN, Infinity)).toEqual({ x: 0, y: 0 });
  });
});

describe('facingFor', () => {
  it('follows the dominant axis and keeps the old facing without input', () => {
    expect(facingFor(1, 0.2, 'up')).toBe('right');
    expect(facingFor(-0.1, -1, 'right')).toBe('up');
    expect(facingFor(0, 0, 'left')).toBe('left');
    expect(facingFor(NaN, 0, 'left')).toBe('left');
  });

  it('does not flicker on noisy diagonals', () => {
    expect(facingFor(1, 0.95, 'down')).toBe('down');
    expect(facingFor(0.95, 1, 'right')).toBe('right');
  });

  it('drops the old facing when a diagonal contradicts it', () => {
    expect(['left', 'up']).toContain(facingFor(-1, -1, 'down'));
    expect(['left', 'up']).toContain(facingFor(-1, -1, 'right'));
  });
});

describe('moveWithCollision', () => {
  it('moves the full distance in the open without changing the input', () => {
    const pos = { x: 3.5, y: 3.5 };
    const p = moveWithCollision(room, pos, 0.33, -0.27);
    expect(p.x).toBeCloseTo(3.83);
    expect(p.y).toBeCloseTo(3.23);
    expect(pos).toEqual({ x: 3.5, y: 3.5 });
  });

  it.each([
    ['right', 100, 0, 9 - HW, 5.5],
    ['left', -100, 0, 1 + HW, 5.5],
    ['down', 0, 100, 5.5, 9 - HH],
    ['up', 0, -100, 5.5, 1 + HH],
  ])('ends flush against the %s wall', (_name, dx, dy, x, y) => {
    const p = moveWithCollision(room, { x: 5.5, y: 5.5 }, dx, dy);
    expect(p.x).toBeCloseTo(x, 9);
    expect(p.y).toBeCloseTo(y, 9);
    expect(feetBlocked(room, p.x, p.y)).toBe(false);
  });

  it('does not tunnel through a wall or a thin prop at large displacement', () => {
    const wall = buildCollision(makeMap(['...#...']), TILES);
    expect(moveWithCollision(wall, { x: 0.5, y: 0.5 }, 6, 0).x).toBeCloseTo(3 - HW, 9);
    const thin = buildCollision(
      makeMap(['.......'], { props: [makeProp({ x: 3, y: 0, w: 0.02, h: 1 })] }),
      TILES,
    );
    expect(moveWithCollision(thin, { x: 0.5, y: 0.5 }, 1e9, 0).x).toBeCloseTo(3 - HW, 9);
    expect(moveWithCollision(thin, { x: 6.5, y: 0.5 }, -6, 0).x).toBeCloseTo(3.02 + HW, 9);
  });

  it('slides along a wall when pushed diagonally into it', () => {
    const p = moveWithCollision(room, { x: 3, y: 1 + HH }, 1.5, -1.5);
    expect(p.x).toBeCloseTo(4.5);
    expect(p.y).toBeCloseTo(1 + HH, 9);
  });

  it('stops flush against fractional prop rects', () => {
    const w = buildCollision(
      makeRoom(10, 10, { props: [makeProp({ x: 4.3, y: 3.1, w: 1.4, h: 1.8 })] }),
      TILES,
    );
    expect(moveWithCollision(w, { x: 2.5, y: 4 }, 3, 0).x).toBeCloseTo(4.3 - HW, 9);
    expect(moveWithCollision(w, { x: 5, y: 7 }, 0, -3).y).toBeCloseTo(4.9 + HH, 9);
  });

  it('is blocked by dynamic rects but can leave one it already overlaps', () => {
    const other = footRect(5.5, 5.5);
    const stopped = moveWithCollision(room, { x: 4, y: 5.5 }, 3, 0, [other]);
    expect(stopped.x).toBeCloseTo(5.5 - FOOT_W, 9);
    // Flush contact still blocks on the next frame.
    expect(moveWithCollision(room, stopped, 0.1, 0, [other]).x).toBeCloseTo(stopped.x, 9);
    const away = moveWithCollision(room, { x: 5.3, y: 5.5 }, -1, 0, [other]);
    expect(away.x).toBeCloseTo(4.3);
    const second = footRect(3.5, 5.5);
    const between = moveWithCollision(room, { x: 5.3, y: 5.5 }, -3, 0, [other, second]);
    expect(between.x).toBeCloseTo(3.5 + FOOT_W, 9);
  });

  it('does not slip around a character that is only partly in the way', () => {
    const other = footRect(5.5, 5.5);
    const p = moveWithCollision(room, { x: 4, y: 5.5 + FOOT_H - 0.05 }, 3, 0, [other]);
    expect(p.y).toBeCloseTo(5.5 + FOOT_H - 0.05);
    expect(rectsOverlap(footRect(p.x, p.y), other)).toBe(false);
  });

  it('assists around a corner that barely catches the feet', () => {
    const gap = buildCollision(makeMap(['....', '##.#', '....']), TILES);
    const p = moveWithCollision(gap, { x: 2 + HW - 0.2, y: 0.5 }, 0, 2);
    expect(p.y).toBeGreaterThan(2);
    expect(p.x).toBeCloseTo(2 + HW, 6);
  });

  it('never moves further than asked while assisting', () => {
    const gap = buildCollision(makeMap(['....', '##.#', '....']), TILES);
    let p = { x: 2 + HW - 0.2, y: 1 - HH };
    for (let i = 0; i < 20; i++) {
      const next = moveWithCollision(gap, p, 0, 0.05);
      expect(Math.abs(next.x - p.x) + Math.abs(next.y - p.y)).toBeLessThanOrEqual(0.05 + 1e-9);
      p = next;
    }
    expect(p.y).toBeGreaterThan(1.5);
  });

  it('does not assist on a deep overlap, or when also steering sideways', () => {
    const gap = buildCollision(makeMap(['....', '##.#', '....']), TILES);
    const deep = moveWithCollision(gap, { x: 1.9, y: 0.5 }, 0, 2);
    expect(deep.x).toBeCloseTo(1.9);
    expect(deep.y).toBeCloseTo(1 - HH, 9);
    const steering = moveWithCollision(gap, { x: 2 + HW - 0.1, y: 1 - HH }, -0.05, 0.05);
    expect(steering.x).toBeCloseTo(2 + HW - 0.15);
    expect(steering.y).toBeCloseTo(1 - HH, 9);
  });

  it('survives bad numbers and starting inside a wall, and can walk back out', () => {
    expect(moveWithCollision(room, { x: 5, y: 5 }, NaN, Infinity)).toEqual({ x: 5, y: 5 });
    const far = moveWithCollision(room, { x: 0.5, y: 0.5 }, -1e12, 1e12);
    expect(Number.isFinite(far.x) && Number.isFinite(far.y)).toBe(true);
    const out = moveWithCollision(room, { x: 0.8, y: 5.5 }, 1, 0);
    expect(out.x).toBeCloseTo(1.8);
    const deeper = moveWithCollision(room, { x: 0.9, y: 5.5 }, -0.5, 0);
    expect(deeper.x).toBeGreaterThan(0.75);
  });

  it('never ends inside anything on a long random walk', () => {
    const w = buildCollision(
      makeMap(['..........', '.##..#....', '.#......#.', '....##....', '..........'], {
        props: [makeProp({ x: 6.3, y: 2.2, w: 0.7, h: 0.4 }), makeProp({ x: 2.6, y: 3.6, w: 1.1, h: 0.3 })],
      }),
      TILES,
    );
    const other = footRect(7.5, 0.5);
    const rng = seededRng(7);
    let p = { x: 0.5, y: 0.5 };
    for (let i = 0; i < 5000; i++) {
      const axis = rng();
      const dx = axis < 0.3 ? 0 : (rng() - 0.5) * 2;
      const dy = axis > 0.7 ? 0 : (rng() - 0.5) * 2;
      p = moveWithCollision(w, p, dx, dy, [other]);
      expect(feetBlocked(w, p.x, p.y, [other])).toBe(false);
    }
  });
});
