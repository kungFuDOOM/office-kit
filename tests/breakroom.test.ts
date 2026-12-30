import { beforeAll, describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import { demoStatus } from '../src/live/demo';
import { buildCollision, feetBlocked, footRect, rectBlocked, rectsOverlap } from '../src/sim/collision';
import { doorAt } from '../src/sim/doors';
import { tileCenter, type HangoutDef, type Rect, type Vec2 } from '../src/types';
import { reachableTiles, validateWorld } from '../src/world/validate';
import { breakRoomOnly, openOffice, STEP, world } from './liveSetup';

const room = world.maps.breakroom!;
const spots = room.hangouts!;
const collision = buildCollision(room, world.tiles);
const entry = world.maps.lobby!.doors.find((door) => door.target === 'breakroom')!;
const key = (x: number, y: number): string => `${x},${y}`;

const WAYS = [
  { x: 1, y: 0, code: 'KeyD' },
  { x: -1, y: 0, code: 'KeyA' },
  { x: 0, y: 1, code: 'KeyS' },
  { x: 0, y: -1, code: 'KeyW' },
] as const;

/** The part of the picture somebody covers, without the empty edges of the frame. */
function bodyAt({ x, y }: Vec2): Rect {
  const feet = tileCenter(x, y);
  return { x: feet.x - 0.6, y: feet.y - 1.25, w: 1.2, h: 1.3 };
}

/** Shortest walk past all 30 coworkers without touching anyone, as tiles after the start. Null when there is none. */
function route(from: Vec2, to: Vec2, around: readonly HangoutDef[]): Vec2[] | null {
  const crowd = around.map(({ x, y }) => footRect(x + 0.5, y + 0.5));
  const cameFrom = new Map<string, Vec2 | null>([[key(from.x, from.y), null]]);
  const queue = [from];
  for (const tile of queue) {
    if (tile.x === to.x && tile.y === to.y) {
      const path: Vec2[] = [];
      for (let at: Vec2 | null = tile; at && at !== from; at = cameFrom.get(key(at.x, at.y)) ?? null) path.unshift(at);
      return path;
    }
    for (const way of WAYS) {
      const next = { x: tile.x + way.x, y: tile.y + way.y };
      if (cameFrom.has(key(next.x, next.y)) || doorAt(room, next.x + 0.5, next.y + 0.5)) continue;
      const a = footRect(tile.x + 0.5, tile.y + 0.5);
      const b = footRect(next.x + 0.5, next.y + 0.5);
      const swept = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: a.w + Math.abs(way.x), h: a.h + Math.abs(way.y) };
      if (rectBlocked(collision, swept, crowd)) continue;
      cameFrom.set(key(next.x, next.y), tile);
      queue.push(next);
    }
  }
  return null;
}

describe('the Break Room', () => {
  it('has one spot for each of the 30 coworkers', () => {
    expect(spots).toHaveLength(30);
    expect(spots.map((spot) => spot.bot).sort()).toEqual([...STAFF_ORDER].sort());
    expect(new Set(spots.map((spot) => spot.id)).size).toBe(30);
  });

  it('keeps every spot on free floor that can be reached from the door', () => {
    const doors = Object.values(world.maps).flatMap((map) => map.doors).filter((door) => door.target === 'breakroom');
    expect(doors).toHaveLength(1);
    for (const { targetX, targetY } of doors) {
      const open = reachableTiles(world, 'breakroom', { x: targetX, y: targetY });
      for (const { id, x, y } of spots) {
        expect(feetBlocked(collision, x + 0.5, y + 0.5), id).toBe(false);
        expect(open.has(key(x, y)), id).toBe(true);
      }
    }
  });

  it('never lets two coworkers overlap, not even their pictures', () => {
    spots.forEach((a, i) => {
      for (const b of spots.slice(i + 1)) expect(rectsOverlap(bodyAt(a), bodyAt(b)), `${a.bot} and ${b.bot}`).toBe(false);
    });
  });

  it('keeps the doors, and three tiles in front of them, free of people and furniture', () => {
    expect(room.doors.map((door) => door.id)).toEqual(['to_lobby']);
    for (const door of room.doors) {
      const inward = door.facing === 'left' ? door.x : door.x - 3;
      const mat = { x: inward, y: door.y, w: 4, h: door.h };
      for (const spot of spots) expect(rectsOverlap(mat, footRect(spot.x + 0.5, spot.y + 0.5)), spot.bot).toBe(false);
      for (const { id, collision: solid } of room.props) if (solid) expect(rectsOverlap(mat, solid), id).toBe(false);
    }
  });

  it('has wide walkways across the room, two tiles or more and free of everything', () => {
    const lanes: Rect[] = [
      { x: 1, y: 6, w: 30, h: 1.6 },
      { x: 1, y: 14, w: 30, h: 1.6 },
      { x: 1, y: 10, w: 9, h: 4 },
      { x: 22, y: 10, w: 9, h: 4 },
    ];
    for (const lane of lanes) {
      for (const { x, y, bot } of spots) expect(rectsOverlap(lane, footRect(x + 0.5, y + 0.5)), bot).toBe(false);
      for (const { id, collision: solid } of room.props) if (solid) expect(rectsOverlap(lane, solid), id).toBe(false);
    }
  });

  it('keeps furniture apart', () => {
    const solid = room.props.filter((prop) => prop.collision);
    solid.forEach((a, i) => {
      for (const b of solid.slice(i + 1)) expect(rectsOverlap(a.collision!, b.collision!), `${a.id} and ${b.id}`).toBe(false);
    });
  });

  it('is balanced: tables, sofas, armchairs and plants mirror each other', () => {
    const middle = room.width / 2;
    for (const type of ['cafe_table', 'bistro_stool', 'armchair_leather', 'fengshui_bamboo', 'fengshui_monstera', 'fengshui_screen']) {
      const placed = room.props.filter((prop) => prop.type === type);
      expect(placed.length, type).toBeGreaterThanOrEqual(2);
      for (const { x, y } of placed) {
        expect(placed.some((other) => Math.abs(other.x - (2 * middle - x)) < 1e-6 && other.y === y), `${type} at ${x}`).toBe(true);
      }
    }
  });

  it('is watched over by the world checks', () => {
    const broken = structuredClone(world);
    const [a, b, c] = broken.maps.breakroom!.hangouts!;
    Object.assign(a!, { x: 5, y: 3 });
    Object.assign(b!, { x: c!.x + 1, y: c!.y });
    Object.assign(c!, { bot: b!.bot });
    const problems = validateWorld(broken).join('\n');
    expect(problems).toMatch(/hangout \S+ is in something solid/);
    expect(problems).toMatch(/hangout \S+ is too close to/);
    expect(problems).toMatch(/who already has/);
    broken.maps.breakroom!.hangouts = [{ ...spots[0]!, x: 30, y: 10 }];
    expect(validateWorld(broken).join('\n')).toMatch(/in the way of a door/);
  });
});

describe('the Break Room with all 30 coworkers in it', () => {
  let t: ReturnType<typeof openOffice>;
  beforeAll(() => {
    t = openOffice({}, breakRoomOnly);
    t.game.applyStatus('local', demoStatus('all-idle'));
    t.game.start();
  });

  it('holds everybody, and stays free of overlaps over time', () => {
    expect(t.peopleIn('breakroom')).toEqual([...STAFF_ORDER].sort());
    for (let i = 0; i < 20; i++) {
      t.run(1);
      const feet = t.game.getState().npcs.map((npc) => footRect(npc.x, npc.y));
      feet.forEach((a, n) => {
        for (const b of feet.slice(n + 1)) expect(rectsOverlap(a, b)).toBe(false);
      });
    }
  });

  it.each(['keyboard', 'touch'] as const)('lets the player walk up to each of them and talk, by %s', (how) => {
    const start = { x: entry.targetX, y: entry.targetY };
    for (const spot of spots) {
      const paths = WAYS.map((way) => ({ way, path: route(start, { x: spot.x - way.x, y: spot.y - way.y }, spots) }))
        .filter((option) => option.path !== null)
        .sort((a, b) => a.path!.length - b.path!.length);
      expect(paths.length, `${spot.bot} can be reached`).toBeGreaterThan(0);
      const { way: last, path } = paths[0]!;

      t.go('breakroom', start.x, start.y);
      const push = (way: (typeof WAYS)[number], done: () => boolean): void => {
        if (how === 'keyboard') t.key('keydown', way.code);
        else t.input.setStick(way.x, way.y);
        for (let i = 0; i < 40 && !done(); i++) t.game.frame(STEP);
        if (how === 'keyboard') t.key('keyup', way.code);
        else t.input.setStick(0, 0);
      };
      let at: Vec2 = start;
      for (const next of path!) {
        const way = WAYS.find(({ x, y }) => at.x + x === next.x && at.y + y === next.y)!;
        push(way, () => {
          const { player } = t.game.getState();
          return (next.x + 0.5 - player.x) * way.x + (next.y + 0.5 - player.y) * way.y <= 0.05;
        });
        at = next;
      }
      expect(t.game.getState().player, spot.bot).toMatchObject({ tileX: at.x, tileY: at.y });
      // One nudge turns the player around to face them.
      push(last, () => t.game.getState().nearby?.id === spot.bot);
      t.game.frame(STEP);
      expect(t.game.getState().nearby, spot.bot).toMatchObject({ kind: 'npc', id: spot.bot });
      if (how === 'keyboard') t.press('KeyE');
      else {
        t.input.pressInteract();
        t.game.frame(STEP);
      }
      expect(t.game.getState().dialogue).toMatchObject({ open: true, id: spot.bot });
      t.press('Escape');
    }
  });

  it('leaves the door working in both directions', () => {
    t.go('lobby', 1, 8);
    t.key('keydown', 'KeyA');
    t.run(1);
    t.key('keyup', 'KeyA');
    expect(t.game.getState()).toMatchObject({ map: 'breakroom' });
    t.key('keydown', 'KeyD');
    t.run(2);
    t.key('keyup', 'KeyD');
    expect(t.game.getState().map).toBe('lobby');
  });
});
