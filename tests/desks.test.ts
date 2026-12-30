import { beforeEach, describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import { demoStatus } from '../src/live/demo';
import { rectsOverlap } from '../src/sim/collision';
import { DIRECTION, facingToward } from '../src/sim/interaction';
import { deskComesFirst, deskEdge, findLaptops, nearestLaptop } from '../src/sim/laptops';
import type { Facing } from '../src/types';
import { FACINGS, tileCenter } from '../src/types';
import { reachableTiles } from '../src/world/validate';
import { breakRoomOnly, openOffice, STEP, world } from './liveSetup';

const maps = Object.values(world.maps);

function tilesIn(mapId: string): { x: number; y: number }[] {
  return [...reachableTiles(world, mapId, world.maps[mapId]!.spawn)].map((key) => {
    const [x = 0, y = 0] = key.split(',').map(Number);
    return { x, y };
  });
}

/** Every tile around the desk, the owner's own chair included, and which way the desk is from there. */
function standsAt(id: string): { map: string; x: number; y: number; facing: Facing }[] {
  const map = maps.find((candidate) => candidate.npcs.some((npc) => npc.id === id))!;
  const spots = findLaptops(map);
  return tilesIn(map.id).flatMap(({ x, y }) => {
    const at = tileCenter(x, y);
    const spot = nearestLaptop(at, spots);
    return spot?.botId === id ? [{ map: map.id, x, y, facing: facingToward(at, deskEdge(at, spot.desk)) }] : [];
  });
}

describe('every desk', () => {
  let t: ReturnType<typeof openOffice>;
  beforeEach(() => {
    t = openOffice({}, breakRoomOnly);
    t.game.start();
  });

  const face = (facing: Facing): void => {
    t.input.setStick(DIRECTION[facing].x, DIRECTION[facing].y);
    t.game.frame(STEP);
    t.input.setStick(0, 0);
    t.game.frame(STEP);
    expect(t.game.getState().player.facing).toBe(facing);
  };

  it.each(STAFF_ORDER)('of %s opens its laptop from every side while the owner is on a break', (id) => {
    t.game.applyStatus('local', demoStatus('all-idle'));
    const stands = standsAt(id);
    expect(stands.length).toBeGreaterThan(0);
    for (const { map, x, y, facing } of stands) {
      const where = `${map} ${x},${y} ${facing}`;
      const uses = { key: () => t.press('KeyE'), touch: () => (t.input.pressInteract(), t.game.frame(STEP)) };
      for (const [how, use] of Object.entries(uses)) {
        t.go(map, x, y);
        face(facing);
        expect(t.game.getState(), where).toMatchObject({ nearby: null, laptop: { near: id } });
        expect(t.touch.setTalkEnabled, where).toHaveBeenLastCalledWith(true, 'Use');
        use();
        expect(t.game.getState(), `${where} by ${how}`).toMatchObject({ mode: 'laptop', laptop: { open: id } });
      }
    }
  });

  it.each(STAFF_ORDER)('of %s offers a talk and the laptop, and nothing else, while the owner works', (id) => {
    t.game.applyStatus('local', demoStatus('all-working'));
    let talks = 0;
    for (const { map, x, y, facing } of standsAt(id)) {
      const where = `${map} ${x},${y} ${facing}`;
      t.go(map, x, y);
      face(facing);
      const { nearby, laptop } = t.game.getState();
      expect(nearby?.kind, where).not.toBe('object');
      expect(laptop.near, where).not.toBeNull();
      if (nearby?.id === id) talks++;
      t.press('KeyE');
      expect(t.game.getState(), where).toMatchObject(
        nearby ? { mode: 'dialogue', dialogue: { kind: 'npc', id: nearby.id } } : { mode: 'laptop', laptop: { open: id } },
      );
      t.press('Escape');
      t.input.pressLaptop();
      t.game.frame(STEP);
      expect(t.game.getState(), where).toMatchObject({ mode: 'laptop', laptop: { open: laptop.near } });
    }
    expect(talks).toBeGreaterThan(0);
  });

  it('has nothing else to look at on top of it', () => {
    for (const map of maps) {
      for (const { botId, desk } of findLaptops(map)) {
        for (const { id, x, y } of map.objects) {
          expect(rectsOverlap(desk, { x, y, w: 1, h: 1 }), `${id} on the desk of ${botId}`).toBe(false);
        }
      }
    }
  });

  it('leaves everything in the office within reach of a look', () => {
    t.game.applyStatus('local', demoStatus('all-idle'));
    for (const map of maps.filter(({ id }) => id !== 'breakroom')) {
      const seen = new Set<string | undefined>();
      for (const { x, y } of tilesIn(map.id)) {
        for (const facing of FACINGS) {
          if (!t.game.teleport(map.id, x, y)) continue;
          t.input.setStick(DIRECTION[facing].x, DIRECTION[facing].y);
          t.game.frame(STEP);
          t.input.setStick(0, 0);
          seen.add(t.game.getState().nearby?.id);
        }
      }
      for (const { id } of map.objects) expect(seen, `${id} in ${map.id}`).toContain(id);
    }
  });
});

describe('things beside a desk', () => {
  const desk = { x: 4, y: 3.85, w: 1.9, h: 0.44 };
  const board = { x: 6.5, y: 3.5 };

  it('wait while the player looks at the desk, or at nothing', () => {
    expect(deskComesFirst({ x: 5.5, y: 4.6, facing: 'up' }, desk, board)).toBe(true);
    expect(deskComesFirst({ x: 5.5, y: 4.6, facing: 'left' }, desk, board)).toBe(true);
    expect(deskComesFirst({ x: 5.5, y: 3.5, facing: 'down' }, desk, board)).toBe(true);
  });

  it('come first when the player turns to them', () => {
    expect(deskComesFirst({ x: 5.5, y: 3.5, facing: 'right' }, desk, board)).toBe(false);
  });
});
