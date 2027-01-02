import { beforeEach, describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import { demoStatus } from '../src/live/demo';
import { buildCollision, feetBlocked, FOOT_H, FOOT_W, footRect, rectsOverlap } from '../src/sim/collision';
import { headFor } from '../src/sim/errand';
import { DIRECTION } from '../src/sim/interaction';
import { findLaptops } from '../src/sim/laptops';
import { moveWithCollision } from '../src/sim/movement';
import { createNpc, updateNpc } from '../src/sim/npc';
import type { Facing, MapDef, PropPlacement, Rect, Vec2 } from '../src/types';
import { tileCenter } from '../src/types';
import { breakRoomOnly, openOffice, world } from './liveSetup';
import { readAlpha } from './png';

const maps = Object.values(world.maps);
const rooms = maps.map(({ id }) => id);
const DESK = /desk|console|bench/;
/** Other furniture with a flat front that stands on the floor. */
const BOX = /table|counter|cabinet|bookshelf|trophy|server_rack|printer|safe|fridge|vending|espresso|cooler|aquarium/;
/** Fine enough to find every place the player can stand, not only the middle of a tile. */
const GRID = 0.1;
const EPS = 1e-6;

type Solid = PropPlacement & { collision: Rect };
const isSolid = (prop: PropPlacement): prop is Solid => prop.collision !== undefined;
const solidsIn = (map: MapDef): Solid[] => map.props.filter(isSolid);
const desksIn = (map: MapDef): Solid[] => solidsIn(map).filter(({ type }) => DESK.test(type));
const desks = maps.flatMap((map) => desksIn(map).map((desk) => ({ map, desk, name: `${map.id} ${desk.id}` })));

const bodies = new Map<string, Rect>();

/**
 * The solid looking part of a picture, in tiles from the anchor: from the first row as wide as the furniture itself,
 * so without the screens and plants on top, down to the last opaque pixel of the legs. The soft shadow does not count.
 */
function bodyOf(type: string): Rect {
  const known = bodies.get(type);
  if (known) return known;
  const { image, anchorX, anchorY } = world.props[type]!;
  const art = readAlpha(new URL(`../public/${image}`, import.meta.url));
  const rows = Array.from({ length: art.height }, (_, y) =>
    Array.from({ length: art.width }, (__, x) => x).filter((x) => art.at(x, y) >= 250));
  const widest = Math.max(...rows.map((row) => row.length));
  const top = rows.findIndex((row) => row.length >= widest * 0.9);
  const bottom = Math.max(...rows.map((row, y) => (row.length > 0 ? y + 1 : 0)));
  const left = Math.min(...rows.flat());
  const right = Math.max(...rows.flat()) + 1;
  const size = world.tileSize;
  const body = { x: (left - anchorX) / size, y: (top - anchorY) / size, w: (right - left) / size, h: (bottom - top) / size };
  bodies.set(type, body);
  return body;
}

function visibleBody({ type, x, y }: PropPlacement): Rect {
  const body = bodyOf(type);
  return { ...body, x: x + body.x, y: y + body.y };
}

/** The part of a desk nobody may step into. Behind a deep desk that begins at the chair, where the coworker stands. */
function closedPart(map: MapDef, desk: PropPlacement): Rect {
  const body = visibleBody(desk);
  const chairs = map.npcs.filter(({ x }) => Math.abs(tileCenter(x, 0).x - desk.x) < 0.5).map(({ y }) => tileCenter(0, y).y + 0.03);
  const top = Math.max(body.y, ...chairs);
  return { ...body, y: top, h: body.y + body.h - top };
}

/** The shoes in the picture of a character end right at its y. */
const shoesAt = ({ x, y }: Vec2): Rect => ({ x: x - FOOT_W / 2, y: y - FOOT_H / 2, w: FOOT_W, h: FOOT_H / 2 });

/** Every spot the player can walk to from the spawn, in small steps. */
function standsIn(map: MapDef): Vec2[] {
  const collision = buildCollision(map, world.tiles);
  const start = tileCenter(map.spawn.x, map.spawn.y);
  const at = (i: number, j: number): Vec2 => ({ x: start.x + i * GRID, y: start.y + j * GRID });
  const seen = new Set(['0,0']);
  const queue: [number, number][] = [[0, 0]];
  for (const [i, j] of queue) {
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const key = `${i + di},${j + dj}`;
      const { x, y } = at(i + di, j + dj);
      if (seen.has(key) || feetBlocked(collision, x, y)) continue;
      seen.add(key);
      queue.push([i + di, j + dj]);
    }
  }
  return queue.map(([i, j]) => at(i, j));
}

/** Just clear of one side of a desk, and the way from there into it. */
function approaches({ x, y, w, h }: Rect): { side: string; from: Vec2; way: Facing }[] {
  const gap = 0.3;
  const middle = { x: x + w / 2, y: y + h / 2 };
  return [
    { side: 'front', from: { x: middle.x, y: y + h + FOOT_H / 2 + gap }, way: 'up' },
    { side: 'back', from: { x: middle.x, y: y - FOOT_H / 2 - 0.01 }, way: 'down' },
    { side: 'left', from: { x: x - FOOT_W / 2 - gap, y: middle.y }, way: 'right' },
    { side: 'right', from: { x: x + w + FOOT_W / 2 + gap, y: middle.y }, way: 'left' },
  ];
}

describe('the pictures of the desks', () => {
  it('are measured down to the legs', () => {
    expect(bodyOf('dev_desk_code')).toEqual({ x: -30 / 32, y: -30 / 32, w: 60 / 32, h: 1 });
  });

  it('cover every room with a desk', () => {
    for (const map of maps) {
      for (const { id, type, collision } of map.props) if (DESK.test(type)) expect(collision, `${map.id} ${id}`).toBeDefined();
    }
    expect(desks).toHaveLength(STAFF_ORDER.length + 1);
  });
});

describe.each(rooms)('furniture in %s', (id) => {
  const map = world.maps[id]!;

  it('stops the player with both feet below it', () => {
    for (const prop of solidsIn(map)) {
      const body = visibleBody(prop);
      const rest = prop.collision.y + prop.collision.h + FOOT_H / 2;
      expect(rest, prop.id).toBeGreaterThanOrEqual(body.y + body.h - EPS);
      expect(rest, `${prop.id} is drawn first`).toBeGreaterThan(prop.y);
      if (!DESK.test(prop.type) && !BOX.test(prop.type)) continue;
      // Not even the tips of the shoes touch the legs.
      expect(shoesAt({ x: prop.x, y: rest }).y, prop.id).toBeGreaterThanOrEqual(body.y + body.h - EPS);
    }
  });

  it('never has the shoes of the player in a desk, wherever they walk', () => {
    const stands = standsIn(map);
    expect(stands.length).toBeGreaterThan(100);
    for (const desk of desksIn(map)) {
      const solid = closedPart(map, desk);
      expect(stands.filter((at) => rectsOverlap(shoesAt(at), solid)), desk.id).toEqual([]);
    }
  });

  it('lets everybody walk from the desk to the door and back', () => {
    const collision = buildCollision(map, world.tiles);
    for (const def of map.npcs) {
      const npc = createNpc(def, () => 0.5);
      for (const goal of [map.spawn, def]) {
        headFor(npc, def, { ...goal, facing: 'down' });
        for (let i = 0; i < 1800 && (npc.mode === 'walk' || i < 60); i++) {
          updateNpc(npc, 1 / 60, { map, collision, blockers: [], rng: () => 0.5, orders: { intent: 'home', pace: 2.2 } });
        }
        expect({ x: npc.x, y: npc.y }, `${def.id} to ${goal.x},${goal.y}`).toEqual(tileCenter(goal.x, goal.y));
      }
    }
  });
});

describe('walking into a desk', () => {
  it.each(desks)('of $name stops outside of its picture from every side', ({ map, desk }) => {
    const collision = buildCollision(map, world.tiles);
    const solid = closedPart(map, desk);
    let tried = 0;
    for (const { side, from, way } of approaches(desk.collision)) {
      // Some desks stand side by side, with no room between them.
      if (feetBlocked(collision, from.x, from.y)) continue;
      tried++;
      const { x: dx, y: dy } = DIRECTION[way];
      let at = from;
      for (let step = 0; step < 120; step++) {
        at = moveWithCollision(collision, at, dx * 0.07, dy * 0.07);
        expect(rectsOverlap(shoesAt(at), solid), side).toBe(false);
      }
      expect(Math.hypot(at.x - from.x, at.y - from.y), side).toBeLessThan(0.5);
    }
    expect(tried).toBeGreaterThanOrEqual(2);
  });
});

describe('the player at a desk', () => {
  let t: ReturnType<typeof openOffice>;
  beforeEach(() => {
    t = openOffice({}, breakRoomOnly);
    t.game.start();
  });

  /** Walks up to the front of the desk until it stops the player. */
  const walkUpTo = (id: string): Solid => {
    const map = maps.find(({ npcs }) => npcs.some((npc) => npc.id === id))!;
    const spot = findLaptops(map).find(({ botId }) => botId === id)!;
    const desk = desksIn(map).find(({ x, y }) => x === spot.x && y === spot.y)!;
    t.go(map.id, desk.x, desk.collision.y + desk.collision.h + 1);
    t.key('keydown', 'ArrowUp');
    t.run(1.5);
    t.key('keyup', 'ArrowUp');
    t.run(0.1);
    return desk;
  };

  it.each(STAFF_ORDER)('of %s stands below the legs, and can use the laptop', (id) => {
    t.game.applyStatus('local', demoStatus('all-idle'));
    const desk = walkUpTo(id);
    const { player, laptop } = t.game.getState();
    const body = visibleBody(desk);
    expect(shoesAt(player).y).toBeGreaterThanOrEqual(body.y + body.h - EPS);
    expect(player.y - body.y - body.h).toBeLessThan(0.25);
    expect(laptop.near).toBe(id);
    t.press('KeyE');
    expect(t.game.getState()).toMatchObject({ mode: 'laptop', laptop: { open: id } });
  });

  it.each(STAFF_ORDER)('of %s can talk to them across it', (id) => {
    t.game.applyStatus('local', demoStatus('all-working'));
    walkUpTo(id);
    expect(t.game.getState().nearby).toMatchObject({ kind: 'npc', id });
    t.press('KeyE');
    expect(t.game.getState()).toMatchObject({ mode: 'dialogue', dialogue: { kind: 'npc', id } });
  });

  it('cannot be dropped into one', () => {
    for (const { map, desk, name } of desks) {
      const body = visibleBody(desk);
      expect(t.game.teleport(map.id, desk.x + 0.001, body.y + body.h / 2), name).toBe(false);
      expect(t.game.teleport(map.id, desk.x + 0.001, body.y + body.h), name).toBe(false);
    }
  });
});

describe('the feet of a character', () => {
  it('are in the middle of the part that collides', () => {
    const foot = footRect(2, 3);
    expect(foot.y + foot.h / 2).toBeCloseTo(3, 9);
    expect(shoesAt({ x: 2, y: 3 }).y).toBeCloseTo(foot.y, 9);
  });
});
