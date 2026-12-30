import { describe, expect, it } from 'vitest';
import { facingToward, findTarget, NPC_RANGE, OBJECT_RANGE } from '../src/sim/interaction';
import { makeObject } from './helpers';

const npc = (id: string, x: number, y: number) => ({ id, name: id.toUpperCase(), x, y });
const player = { x: 5, y: 5, facing: 'down' as const };

describe('findTarget', () => {
  it('returns null with nothing in range', () => {
    expect(findTarget(player, [], [])).toBeNull();
    expect(findTarget(player, [npc('a', 5, 5 + NPC_RANGE + 0.01)], [])).toBeNull();
    expect(findTarget(player, [], [makeObject('o', 4.5, 4.5 + OBJECT_RANGE + 0.01)])).toBeNull();
  });

  it('reports the real distance, even with the facing bonus', () => {
    expect(findTarget(player, [npc('a', 5, 6.8)], [])).toEqual({
      kind: 'npc',
      id: 'a',
      name: 'A',
      distance: expect.closeTo(1.8),
    });
  });

  it('measures objects from their tile center', () => {
    const t = findTarget({ x: 3.5, y: 5.5, facing: 'up' }, [], [makeObject('board', 3, 4)]);
    expect(t).toMatchObject({ kind: 'object', id: 'board' });
    expect(t?.distance).toBeCloseTo(1);
  });

  it('picks the nearest, but lets facing decide between similar distances', () => {
    expect(findTarget(player, [npc('far', 6.5, 5), npc('near', 4, 5)], [])?.id).toBe('near');
    const similar = [npc('behind', 5, 4), npc('front', 5, 6.2)];
    expect(findTarget(player, similar, [])?.id).toBe('front');
    const clear = [npc('behind', 5, 4.4), npc('front', 5, 6.4)];
    expect(findTarget(player, clear, [])?.id).toBe('behind');
  });

  it('prefers npcs on near ties, but not over a clearly closer object', () => {
    const left = makeObject('plant', 3.5, 4.5);
    expect(findTarget(player, [npc('a', 6.05, 5)], [left])?.id).toBe('a');
    expect(findTarget(player, [npc('a', 6.6, 5)], [left])?.id).toBe('plant');
  });
});

describe('facingToward', () => {
  it('uses the dominant axis', () => {
    const o = { x: 0, y: 0 };
    expect(facingToward(o, { x: 2, y: 1 })).toBe('right');
    expect(facingToward(o, { x: -2, y: 1 })).toBe('left');
    expect(facingToward(o, { x: 1, y: 2 })).toBe('down');
    expect(facingToward(o, { x: 1, y: -2 })).toBe('up');
  });
});
