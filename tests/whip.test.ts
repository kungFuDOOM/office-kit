import { describe, expect, it } from 'vitest';
import { buildCollision } from '../src/sim/collision';
import {
  clearLine,
  CRACK_AT,
  findWhipTarget,
  SWING_TIME,
  Whip,
  WHIP_COOLDOWN,
  WHIP_RANGE,
  type WhipCandidate,
} from '../src/sim/whip';
import type { Facing } from '../src/types';
import { makeMap, makeProp, makeRoom, TILES } from './helpers';

const DT = 1 / 60;
const open = buildCollision(makeRoom(16, 12), TILES);
const at = (x: number, y: number, facing: Facing = 'right') => ({ x, y, facing });
const bot = (id: string, x: number, y: number, extra: Partial<WhipCandidate> = {}): WhipCandidate => ({
  id,
  x,
  y,
  slacking: false,
  startled: false,
  ...extra,
});

describe('whip timing', () => {
  function run(whip: Whip, seconds: number): number {
    let cracks = 0;
    for (let t = 0; t < seconds - 1e-9; t += DT) if (whip.update(DT)) cracks++;
    return cracks;
  }

  it('winds up, cracks exactly once, recovers and cools down', () => {
    const whip = new Whip();
    expect(whip.phase).toBe('ready');
    expect(whip.start('a')).toBe(true);
    expect([whip.phase, whip.targetId]).toEqual(['windup', 'a']);
    expect(run(whip, CRACK_AT - 0.05)).toBe(0);
    expect(run(whip, 0.1)).toBe(1);
    expect(whip.phase).toBe('recover');
    expect(run(whip, SWING_TIME - CRACK_AT)).toBe(0);
    expect([whip.phase, whip.swinging, whip.targetId]).toEqual(['cooldown', false, null]);
    run(whip, WHIP_COOLDOWN - SWING_TIME);
    expect(whip.phase).toBe('ready');
  });

  it('refuses a second swing until the cooldown is over', () => {
    const whip = new Whip();
    whip.start(null);
    let cracks = 0;
    let starts = 0;
    for (let i = 0; i < 60 * 9; i++) {
      if (whip.start(null)) starts++;
      if (whip.update(DT)) cracks++;
    }
    expect(starts).toBeLessThanOrEqual(Math.floor(9 / WHIP_COOLDOWN));
    expect(starts).toBeGreaterThan(7);
    expect(cracks).toBeGreaterThanOrEqual(starts);
  });

  it('never cracks after being put away, but still cools down', () => {
    const whip = new Whip();
    whip.start('a');
    run(whip, 0.05);
    whip.cancel();
    expect(whip.start('b')).toBe(false);
    expect(run(whip, 2)).toBe(0);
    expect(whip.start('b')).toBe(true);
  });

  it('cracks once even when a single step covers the whole swing, and still knows the target', () => {
    const whip = new Whip();
    whip.start('a');
    expect(whip.update(1)).toBe(true);
    expect(whip.targetId).toBe('a');
    expect(whip.update(1)).toBe(false);
  });
});

describe('whip targeting', () => {
  it('finds nobody out of reach', () => {
    expect(findWhipTarget(at(3, 3), [], open)).toBeNull();
    expect(findWhipTarget(at(3, 3), [bot('a', 3 + WHIP_RANGE + 0.05, 3)], open)).toBeNull();
    expect(findWhipTarget(at(3, 3), [bot('a', 3 + WHIP_RANGE - 0.05, 3)], open)?.id).toBe('a');
  });

  it('prefers the closest, then whoever is in front', () => {
    expect(findWhipTarget(at(5, 5), [bot('far', 7, 5), bot('near', 6, 5)], open)?.id).toBe('near');
    const sides = [bot('left', 3.7, 5), bot('right', 6.5, 5)];
    expect(findWhipTarget(at(5, 5, 'right'), sides, open)?.id).toBe('right');
    expect(findWhipTarget(at(5, 5, 'left'), sides, open)?.id).toBe('left');
  });

  it('goes for the slacker behind the player over the worker in front', () => {
    const bots = [bot('worker', 6, 5), bot('slacker', 3.8, 5, { slacking: true })];
    expect(findWhipTarget(at(5, 5, 'right'), bots, open)?.id).toBe('slacker');
  });

  it('skips someone who is still jumping', () => {
    const bots = [bot('jumper', 6, 5, { startled: true }), bot('other', 7, 5)];
    expect(findWhipTarget(at(5, 5), bots, open)?.id).toBe('other');
    expect(findWhipTarget(at(5, 5), bots.slice(0, 1), open)).toBeNull();
  });

  it('is stopped by walls but reaches over furniture', () => {
    const walled = buildCollision(makeMap(['#######', '#..#..#', '#..#..#', '#.....#', '#######']), TILES);
    const slacker = bot('a', 4.5, 1.5, { slacking: true });
    expect(findWhipTarget(at(2.5, 1.5), [slacker], walled)).toBeNull();
    expect(findWhipTarget(at(2.5, 3.5), [bot('a', 4.5, 3.5)], walled)?.id).toBe('a');
    expect(clearLine(walled, { x: 2.5, y: 1.5 }, { x: 4.5, y: 1.5 })).toBe(false);
    expect(clearLine(walled, { x: 4.5, y: 1.5 }, { x: 2.5, y: 1.5 })).toBe(false);

    const deskRoom = buildCollision(makeRoom(12, 12, { props: [makeProp({ x: 4.5, y: 4.85, w: 2, h: 0.44 })] }), TILES);
    expect(findWhipTarget(at(5.5, 5.9, 'up'), [bot('a', 5.5, 4.5)], deskRoom)?.id).toBe('a');
  });
});
