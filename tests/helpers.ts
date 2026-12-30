import type { DoorDef, MapDef, NpcDef, ObjectDef, Rect, TileDef } from '../src/types';

export const TILES: Record<string, TileDef> = {
  floor: { image: 'floor.png', solid: false },
  wall: { image: 'wall.png', solid: true },
  rug: { image: 'rug.png', solid: false },
};

/** Builds a map from rows where "." is floor, "#" is wall and "r" is a rug. */
export function makeMap(ground: string[], extra: Partial<MapDef> = {}): MapDef {
  return {
    id: 'test',
    name: 'Test',
    width: ground[0]?.length ?? 0,
    height: ground.length,
    spawn: { x: 1, y: 1 },
    ground,
    overlay: null,
    legend: { '.': 'floor', '#': 'wall', r: 'rug' },
    props: [],
    doors: [],
    npcs: [],
    objects: [],
    lighting: null,
    ...extra,
  };
}

/** A walled room with the given outer size. */
export function makeRoom(width: number, height: number, extra: Partial<MapDef> = {}): MapDef {
  const edge = '#'.repeat(width);
  const middle = `#${'.'.repeat(width - 2)}#`;
  const rows = Array.from({ length: height }, (_, y) =>
    y === 0 || y === height - 1 ? edge : middle,
  );
  return makeMap(rows, extra);
}

export function makeProp(collision: Rect, id = 'prop'): MapDef['props'][number] {
  return { id, type: 'box', x: collision.x, y: collision.y, collision, layer: 'sorted' };
}

export function makeDoor(rect: Rect, extra: Partial<DoorDef> = {}): DoorDef {
  return {
    id: 'door',
    target: 'other',
    targetX: 1,
    targetY: 1,
    facing: 'down',
    label: 'Other',
    ...rect,
    ...extra,
  };
}

export function makeNpc(extra: Partial<NpcDef> = {}): NpcDef {
  return {
    id: 'npc',
    name: 'Npc',
    role: 'Tester',
    x: 5,
    y: 5,
    facing: 'down',
    behavior: 'wander',
    wanderRadius: 2,
    color: '#ffffff',
    ...extra,
  };
}

export function makeObject(id: string, x: number, y: number): ObjectDef {
  return { id, x, y, name: id, text: 'Text' };
}

/** Small deterministic random generator (mulberry32). */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
