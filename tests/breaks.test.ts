import { describe, expect, it, vi } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import { BREAK_TIME, pickHangout } from '../src/live/breaks';
import { demoStatus } from '../src/live/demo';
import { buildCollision, footRect, isSolidTile, rectBlocked, rectsOverlap } from '../src/sim/collision';
import { doorAt } from '../src/sim/doors';
import { NPC_RANGE, OBJECT_RANGE } from '../src/sim/interaction';
import { moveWithCollision } from '../src/sim/movement';
import { tileCenter, type HangoutDef, type MapDef, type Rect } from '../src/types';
import { idle, openOffice, statuses, working, world } from './liveSetup';

const NOON = Date.parse('2026-01-15T12:00:00Z');
const MINUTE = 60_000;
type Spot = HangoutDef & { map: string };

/** The way the game sorts them: the Break Room first. */
const spotsOf = new Map(STAFF_ORDER.map((id): [string, Spot[]] => {
  const all = Object.values(world.maps).flatMap((map) => (map.hangouts ?? []).filter((spot) => spot.bot === id).map((spot) => ({ ...spot, map: map.id })));
  return [id, [...all.filter((spot) => spot.map === 'breakroom'), ...all.filter((spot) => spot.map !== 'breakroom')]];
}));
const spotAt = (id: string, now: number): Spot => pickHangout(spotsOf.get(id)!, now)!;
const outings = Object.values(world.maps).filter((map) => map.id !== 'breakroom');

describe('who spends the break where', () => {
  it('gives everybody a place in the Break Room, one to stand and one to stroll', () => {
    for (const [id, spots] of spotsOf) {
      expect(spots.map((spot) => spot.map === 'breakroom'), id).toEqual([true, false, false]);
      expect(spots.map((spot) => spot.wander > 0).filter(Boolean), id).toHaveLength(1);
      expect(new Set(spots.map((spot) => spot.map)).size, id).toBe(3);
    }
  });

  it('is always a mix, with about half of them in the Break Room', () => {
    let inBreakRoom = 0;
    const samples = 500;
    for (let i = 0; i < samples; i++) {
      const spots = STAFF_ORDER.map((id) => spotAt(id, NOON + i * 37 * MINUTE));
      const resting = spots.filter((spot) => spot.map === 'breakroom').length;
      expect(resting).toBeGreaterThanOrEqual(7);
      expect(resting).toBeLessThanOrEqual(29);
      expect(spots.filter((spot) => spot.wander > 0).length).toBeGreaterThanOrEqual(1);
      expect(new Set(spots.map((spot) => spot.map)).size).toBeGreaterThanOrEqual(4);
      inBreakRoom += resting;
    }
    expect(inBreakRoom / samples / STAFF_ORDER.length).toBeGreaterThan(0.4);
    expect(inBreakRoom / samples / STAFF_ORDER.length).toBeLessThan(0.6);
  });

  it('stays the same for two hours, and then moves people on one by one', () => {
    let most = 0;
    for (const id of STAFF_ORDER) {
      let moves = 0;
      for (let t = 0; t < BREAK_TIME - MINUTE; t += MINUTE) if (spotAt(id, NOON + t) !== spotAt(id, NOON + t + MINUTE)) moves += 1;
      expect(moves, id).toBeLessThanOrEqual(1);
      expect(new Set(Array.from({ length: 40 }, (_, i) => spotAt(id, NOON + i * BREAK_TIME))).size, id).toBe(3);
    }
    for (let t = 0; t < 24 * 60; t++) {
      most = Math.max(most, STAFF_ORDER.filter((id) => spotAt(id, NOON + t * MINUTE) !== spotAt(id, NOON + (t + 1) * MINUTE)).length);
    }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(5);
  });

  it('copes with somebody who has one place or none', () => {
    const only = { bot: 'byte' };
    expect(pickHangout([only], NOON)).toBe(only);
    expect(pickHangout([], NOON)).toBeUndefined();
  });
});

/** Tiles the player can walk to in single steps, with the given feet in the way. */
function walkable(map: MapDef, crowd: readonly Rect[]): Set<string> {
  const collision = buildCollision(map, world.tiles);
  const open = new Set([`${map.spawn.x},${map.spawn.y}`]);
  for (const tile of open) {
    const [x = 0, y = 0] = tile.split(',').map(Number);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const a = footRect(x + 0.5, y + 0.5);
      const swept = { x: a.x + Math.min(dx, 0), y: a.y + Math.min(dy, 0), w: a.w + Math.abs(dx), h: a.h + Math.abs(dy) };
      if (!isSolidTile(collision, x + dx, y + dy) && !rectBlocked(collision, swept, crowd)) open.add(`${x + dx},${y + dy}`);
    }
  }
  return open;
}

describe.each(outings.map((map) => [map.id, map] as const))('break spots in %s', (_, map) => {
  const spots = map.hangouts!;
  const crowd = [...spots, ...map.npcs].map(({ x, y }) => footRect(x + 0.5, y + 0.5));

  it('block no path, even with everybody there and every desk taken', () => {
    const before = walkable(map, map.npcs.map(({ x, y }) => footRect(x + 0.5, y + 0.5)));
    const after = walkable(map, crowd);
    const taken = new Set(spots.map(({ x, y }) => `${x},${y}`));
    expect([...before].filter((tile) => !after.has(tile) && !taken.has(tile))).toEqual([]);
    const collision = buildCollision(map, world.tiles);
    // Half a step towards it, for a desk fills the tile in front of it.
    const half = (step: number): number => Math.min(Math.max(step, -0.5), 0.5);
    const near = (x: number, y: number, range: number): boolean => [...after].some((tile) => {
      const [tx = 0, ty = 0] = tile.split(',').map(Number);
      const from = tileCenter(tx, ty);
      const to = tileCenter(x, y);
      const at = moveWithCollision(collision, from, half(to.x - from.x), half(to.y - from.y), crowd);
      return Math.hypot(at.x - to.x, at.y - to.y) <= range;
    });
    for (const door of map.doors) expect([...after].some((tile) => {
      const [x = 0, y = 0] = tile.split(',').map(Number);
      return doorAt(map, x + 0.5, y + 0.5) === door;
    }), door.id).toBe(true);
    for (const { id, x, y } of [...spots, ...map.npcs]) expect(near(x, y, NPC_RANGE), id).toBe(true);
    for (const { id, x, y } of map.objects) expect(near(x, y, OBJECT_RANGE), id).toBe(true);
  });

  it('leave three tiles in front of every door free, and the desks to their owners', () => {
    for (const spot of spots) {
      const around = { x: spot.x - 1, y: spot.y - 1, w: 3, h: 3 };
      for (const { id, x, y, w, h } of map.doors) {
        const mat = w > h ? { x, y: y - 3, w, h: h + 6 } : { x: x - 3, y, w: w + 6, h };
        expect(rectsOverlap(mat, around), `${spot.id} at ${id}`).toBe(false);
      }
      for (const npc of map.npcs) expect(Math.abs(npc.x - spot.x) <= 1 && spot.y - npc.y <= 3, `${spot.id} at ${npc.id}`).toBe(false);
    }
  });
});

describe('a break in the game', () => {
  const office = (now: () => number, extra = {}) => {
    const t = openOffice({ now, ...extra });
    t.game.start();
    t.game.applyStatus('live', demoStatus('all-idle'));
    return t;
  };
  const everywhere = (t: ReturnType<typeof openOffice>) =>
    Object.fromEntries(Object.keys(world.maps).flatMap((map) => t.peopleIn(map).map((id) => [id, map])));

  it('puts everybody where the clock says, and nobody at a desk', () => {
    const t = office(() => NOON);
    const where = everywhere(t);
    expect(Object.keys(where)).toHaveLength(30);
    for (const id of STAFF_ORDER) expect(where[id], id).toBe(spotAt(id, NOON).map);
    expect(new Set(Object.values(where)).size).toBeGreaterThanOrEqual(5);
  });

  it('looks the same after a reload, and does not move anybody on the next poll', () => {
    const t = office(() => NOON);
    expect(everywhere(office(() => NOON + 1000))).toEqual(everywhere(t));
    const id = STAFF_ORDER.find((bot) => spotAt(bot, NOON).wander > 0)!;
    const { map } = spotAt(id, NOON);
    t.go(map, world.maps[map]!.spawn.x, world.maps[map]!.spawn.y);
    t.run(20);
    const before = t.game.getState().npcs;
    t.game.applyStatus('live', demoStatus('all-idle'));
    expect(t.game.getState().npcs).toEqual(before);
  });

  it('moves people on when their time is up, without any news from the server', () => {
    let now = NOON;
    const t = office(() => now);
    const id = STAFF_ORDER.find((bot) => spotAt(bot, NOON).map !== spotAt(bot, NOON + BREAK_TIME).map)!;
    expect(t.peopleIn(spotAt(id, now).map)).toContain(id);
    now += BREAK_TIME;
    t.game.applyStatus('live', demoStatus('all-idle'));
    expect(t.peopleIn(spotAt(id, now).map)).toContain(id);
    expect(Object.keys(everywhere(t))).toHaveLength(30);
  });

  it('brings a stroller straight to the desk after a chat', () => {
    const t = office(() => NOON);
    const id = STAFF_ORDER.find((bot) => spotAt(bot, NOON).wander > 0)!;
    t.game.applyStatus('live', statuses({ [id]: working() }));
    const desk = Object.values(world.maps).flatMap((map) => map.npcs.map((npc) => ({ ...npc, map: map.id }))).find((npc) => npc.id === id)!;
    t.go(desk.map, world.maps[desk.map]!.spawn.x, world.maps[desk.map]!.spawn.y);
    t.run(30);
    expect(t.bot(id)).toMatchObject({ x: desk.x + 0.5, y: desk.y + 0.5, activity: { mode: 'working' }, live: { status: 'working', task: null } });
    t.game.applyStatus('live', statuses({ [id]: idle() }));
    expect(t.peopleIn(spotAt(id, NOON).map)).toContain(id);
  });

  it.each(outings.map((map) => map.id))('lets strollers stroll in %s without resting in a doorway, at a desk or on a spot that is taken', (mapId) => {
    const map = world.maps[mapId]!;
    const strollers = map.hangouts!.filter((spot) => spot.wander > 0);
    // Everyone who could ever stand around in this room does so, all at once.
    const t = openOffice({ now: () => NOON }, {
      ...world,
      maps: Object.fromEntries(Object.entries(world.maps).map(([id, other]) => [id, id === mapId ? map : { ...other, hangouts: [] }])),
    });
    t.game.start();
    t.game.applyStatus('live', demoStatus('all-idle'));
    t.go(mapId, map.spawn.x, map.spawn.y);
    const seen = new Map(strollers.map((spot) => [spot.bot, new Set<string>()]));
    for (let i = 0; i < 1200; i++) {
      t.run(0.1);
      for (const npc of t.game.getState().npcs) {
        const spot = strollers.find(({ bot }) => bot === npc.id);
        if (!spot) continue;
        const [x, y] = [Math.floor(npc.x), Math.floor(npc.y)];
        seen.get(npc.id)!.add(`${x},${y}`);
        expect(Math.hypot(x - spot.x, y - spot.y), npc.id).toBeLessThanOrEqual(spot.wander + 1);
        if (npc.moving || npc.mode === 'walk') continue;
        expect(map.doors.some((door) => rectsOverlap({ x: x - 1, y: y - 1, w: 3, h: 3 }, door)), `${npc.id} at ${x},${y}`).toBe(false);
        expect(map.npcs.some((desk) => Math.abs(desk.x - x) <= 1 && Math.abs(desk.y - y) <= 1), `${npc.id} at ${x},${y}`).toBe(false);
        expect(map.hangouts!.find((other) => other.x === x && other.y === y)?.bot ?? npc.id).toBe(npc.id);
      }
    }
    for (const [id, tiles] of seen) expect(tiles.size, id).toBeGreaterThan(2);
  });

  it('shows what they are up to, and what the directory calls it', () => {
    const t = office(() => NOON);
    t.press('KeyM');
    const entries: { id: string; mapId: string; live: { label: string } }[] = t.ui.openDirectory!.mock.lastCall![0];
    for (const { id, mapId, live } of entries) {
      const spot = spotAt(id, NOON);
      expect([mapId, live.label], id).toEqual([spot.map, spot.map === 'breakroom' ? 'Break Room' : spot.wander > 0 ? 'Wandering' : 'On a break']);
    }
    t.press('Escape');
    for (const id of STAFF_ORDER) {
      const { map, mood } = spotAt(id, NOON);
      if (t.game.getState().map !== map) t.go(map, world.maps[map]!.spawn.x, world.maps[map]!.spawn.y);
      const actor = t.scene().actors.find((other) => other.id === id)!;
      const slack = { doze: 'zzz', phone: 'phone', shuffle: 'slacking' }[mood as string];
      expect([actor.overlay, actor.mood?.picture, actor.work], id).toEqual(slack ? [slack, undefined, undefined] : [null, mood, undefined]);
    }
  });

  it('still startles a stroller with the whip, without telling the server', () => {
    const sendWhip = vi.fn();
    const id = STAFF_ORDER.find((bot) => spotAt(bot, NOON).wander > 0 && spotAt(bot, NOON).mood !== 'shuffle')!;
    const spot = spotAt(id, NOON);
    const t = office(() => NOON, { sendWhip });
    t.go(spot.map, spot.x, spot.y + 1);
    t.run(0.05);
    expect(t.game.getState().whip.target).toBe(id);
    t.press('KeyF');
    t.run(0.3);
    expect(t.game.getState().whip.last).toMatchObject({ botId: id, reaction: 'startled' });
    expect(sendWhip).not.toHaveBeenCalled();
  });
});
