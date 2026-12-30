import { describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import { rectsOverlap } from '../src/sim/collision';
import type { MapDef, PropPlacement, Rect } from '../src/types';
import { tileCenter } from '../src/types';
import { reachableTiles } from '../src/world/validate';

import { world } from './office';

/** The sample team fills every desk, room by room, in the order of the config. */
const ZONES: [map: string, sign: string, members: string[]][] = [
  // Coding fills two connected rooms under the same sign.
  ['dev', 'sign_coding', STAFF_ORDER.slice(1, 9)],
  ['gamelab', 'sign_coding', STAFF_ORDER.slice(9, 17)],
  ['ops', 'sign_ops', STAFF_ORDER.slice(17, 21)],
  ['media', 'sign_media', STAFF_ORDER.slice(21, 25)],
  ['server', 'sign_server', STAFF_ORDER.slice(25, 30)],
  ['boss', 'sign_lead', STAFF_ORDER.slice(0, 1)],
];

function pictureOf(prop: PropPlacement): Rect {
  const { width, height, anchorX, anchorY } = world.props[prop.type]!;
  const size = world.tileSize;
  return { x: prop.x - anchorX / size, y: prop.y - anchorY / size, w: width / size, h: height / size };
}

/** The part of the picture somebody covers while standing on a tile, without the empty edges of the frame. */
function bodyAt(x: number, y: number): Rect {
  const feet = tileCenter(x, y);
  return { x: feet.x - 0.5, y: feet.y - 1.25, w: 1, h: 1.3 };
}

/** The panes of a window, inside its frame. Sign pictures also have an empty edge. */
function windowsIn(map: MapDef): Rect[] {
  const rows = map.ground.flatMap((row, y) => [...row].map((char, x) => ({ x, y, tile: map.legend[char] ?? '' })));
  return rows.filter(({ tile }) => /^win_.*_top$/.test(tile)).map(({ x, y }) => ({ x: x + 0.2, y, w: 0.6, h: 1.8 }));
}

const signIn = (map: MapDef): PropPlacement => map.props.find((prop) => prop.type.startsWith('sign_'))!;

describe('zones', () => {
  it('give every coworker exactly one group', () => {
    expect(ZONES.flatMap(([, , members]) => members).sort()).toEqual([...STAFF_ORDER].sort());
  });

  it.each(ZONES)('%s has its own sign and nobody but its group', (id, sign, members) => {
    const map = world.maps[id]!;
    expect(map.npcs.map((npc) => npc.id).sort()).toEqual([...members].sort());
    expect(map.props.filter((prop) => prop.type.startsWith('sign_')).map((prop) => prop.type)).toEqual([sign]);
  });

  it.each(ZONES)('%s keeps its sign clear of coworkers, furniture and doors', (id) => {
    const map = world.maps[id]!;
    const sign = signIn(map);
    const picture = pictureOf(sign);
    for (const door of map.doors) expect(rectsOverlap(picture, door), door.id).toBe(false);
    for (const prop of map.props) {
      if (prop !== sign) expect(rectsOverlap(picture, pictureOf(prop)), prop.id).toBe(false);
    }
    for (const npc of map.npcs) {
      const roams = [...reachableTiles(world, id, map.spawn)]
        .map((key) => key.split(',').map(Number) as [number, number])
        .filter(([x, y]) => Math.hypot(x - npc.x, y - npc.y) <= npc.wanderRadius);
      for (const [x, y] of [[npc.x, npc.y] as const, ...roams]) {
        expect(rectsOverlap(picture, bodyAt(x, y)), `${npc.id} at ${x},${y}`).toBe(false);
      }
    }
  });

  it.each(Object.keys(world.maps))('%s has nothing in front of its windows', (id) => {
    const map = world.maps[id]!;
    for (const pane of windowsIn(map)) {
      for (const prop of map.props) expect(rectsOverlap(pane, pictureOf(prop)), `${prop.id} at ${pane.x}`).toBe(false);
    }
  });

  it('mark every team door in the lobby with the sign of the team behind it', () => {
    const lobby = world.maps.lobby!;
    for (const [id, sign] of ZONES.filter(([map]) => map !== 'gamelab')) {
      const door = lobby.doors.find(({ target }) => target === id)!;
      expect(lobby.props.find(({ type }) => type === sign)?.x, sign).toBe(door.x + door.w / 2);
    }
  });

  it('join the two coding rooms with a door of their own', () => {
    expect(world.maps.dev!.doors.map(({ target }) => target).sort()).toEqual(['gamelab', 'lobby']);
    expect(world.maps.gamelab!.doors.map(({ target }) => target)).toEqual(['dev']);
  });

  it.each(ZONES)('%s keeps furniture from overlapping and leaves everyone reachable from the front', (id) => {
    const map = world.maps[id]!;
    const solid = map.props.filter((prop) => prop.collision);
    solid.forEach((prop, i) => {
      for (const other of solid.slice(i + 1)) {
        expect(rectsOverlap(prop.collision!, other.collision!), `${prop.id} and ${other.id}`).toBe(false);
      }
    });
    const open = reachableTiles(world, id, map.spawn);
    for (const npc of map.npcs) expect(open.has(`${npc.x},${npc.y + 2}`), npc.id).toBe(true);
  });

  it('start on the welcome mat by the south wall, facing the fountain and the doors', () => {
    const lobby = world.maps.lobby!;
    const start = tileCenter(lobby.spawn.x, lobby.spawn.y);
    const mat = lobby.props.find(({ type }) => type === 'fengshui_welcome_mat')!;
    const fountain = lobby.props.find(({ type }) => type === 'fengshui_fountain')!;
    expect(mat.x).toBe(start.x);
    expect(fountain.x).toBe(start.x);
    expect(Math.abs(mat.y - start.y)).toBeLessThan(0.5);
    expect(lobby.legend[lobby.ground[lobby.spawn.y + 1]![lobby.spawn.x]!]).toMatch(/^wall_/);
    expect(fountain.y).toBeLessThan(start.y);
    for (const door of lobby.doors) expect(door.y, door.id).toBeLessThan(fountain.y);
  });

  it('leave a clear walkway between the welcome mat and the fountain', () => {
    const lobby = world.maps.lobby!;
    const pictures = lobby.props.map((prop) => ({ type: prop.type, ...pictureOf(prop) }));
    const mat = pictures.find(({ type }) => type === 'fengshui_welcome_mat')!;
    const rug = pictures.find(({ type }) => type === 'fengshui_sage_rug')!;
    const walkway = { x: mat.x, y: rug.y + rug.h, w: mat.w, h: mat.y - rug.y - rug.h };
    expect(walkway.h).toBeGreaterThanOrEqual(2);
    for (const picture of pictures) expect(rectsOverlap(walkway, picture), picture.type).toBe(false);
  });

  it('light the lobby with pairs of windows', () => {
    const lobby = world.maps.lobby!;
    const runs = lobby.ground.join('\n').match(/W+/g)!;
    expect(lobby.legend.W).toBe('win_warm_top');
    expect(runs).toEqual(['WW', 'WW']);
  });

  it.each(Object.keys(world.maps))('%s has double doors, two tiles wide', (id) => {
    for (const door of world.maps[id]!.doors) {
      expect(door.facing === 'up' || door.facing === 'down' ? door.w : door.h, door.id).toBe(2);
    }
  });

  it.each(ZONES)('%s seats everyone right in front of the wall', (id) => {
    const map = world.maps[id]!;
    for (const npc of map.npcs) {
      let wall = npc.y - 1;
      while (wall > 0 && !/^(wall|win)_/.test(map.legend[map.ground[wall]![npc.x]!]!)) wall--;
      // The lead has room for bookcases.
      expect(npc.y - wall, npc.id).toBeLessThanOrEqual(id === 'boss' ? 2 : 1);
    }
  });

  it.each(ZONES)('%s has the door in front of everyone, in view from the desk', (id) => {
    const map = world.maps[id]!;
    for (const npc of map.npcs) {
      expect(npc.facing).toBe('down');
      for (const door of map.doors) expect(door.y, npc.id).toBeGreaterThan(npc.y);
    }
  });
});
