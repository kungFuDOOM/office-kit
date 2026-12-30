import {
  buildCollision,
  feetBlocked,
  FOOT_H,
  FOOT_W,
  footRect,
  rectBlocked,
  rectsOverlap,
  type CollisionWorld,
} from '../sim/collision';
import { doorAt } from '../sim/doors';
import { NPC_RANGE, OBJECT_RANGE } from '../sim/interaction';
import type { CharacterDef, DoorDef, MapDef, Vec2, WorldData } from '../types';
import { FACINGS, PLAYER_ID, tileCenter } from '../types';

/** Fewest tiles between two hangouts, so that no two pictures overlap and there is room to walk between them. */
const HANGOUT_GAP = 2;

const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

function get<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function tileKey(x: number, y: number): string {
  return `${x},${y}`;
}

function tileOf(key: string): Vec2 {
  const [x, y] = key.split(',');
  return { x: Number(x), y: Number(y) };
}

function explore(map: MapDef, collision: CollisionWorld, from: Vec2): Set<string> {
  const seen = new Set<string>();
  const start = tileCenter(from.x, from.y);
  if (feetBlocked(collision, start.x, start.y)) return seen;
  seen.add(tileKey(from.x, from.y));
  const queue: Vec2[] = [{ x: from.x, y: from.y }];
  for (let i = 0; i < queue.length; i++) {
    const tile = queue[i]!;
    const here = tileCenter(tile.x, tile.y);
    // Stepping on a door leaves the map, so nothing can be reached by walking across one.
    if (i > 0 && doorAt(map, here.x, here.y)) continue;
    for (const [dx, dy] of STEPS) {
      const next = { x: tile.x + dx, y: tile.y + dy };
      const key = tileKey(next.x, next.y);
      if (seen.has(key)) continue;
      // The whole step is tested, otherwise a thin wall between two centers goes unnoticed.
      const foot = footRect(here.x + Math.min(dx, 0), here.y + Math.min(dy, 0));
      const swept = { x: foot.x, y: foot.y, w: FOOT_W + Math.abs(dx), h: FOOT_H + Math.abs(dy) };
      if (rectBlocked(collision, swept)) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  return seen;
}

/** Tiles whose center the player can walk to. Door tiles are included but never walked through. */
export function reachableTiles(world: WorldData, mapId: string, from: Vec2): Set<string> {
  const map = get(world.maps, mapId);
  return map ? explore(map, buildCollision(map, world.tiles), from) : new Set();
}

/** Every referenced image path, once each. */
export function listAssets(world: WorldData): string[] {
  const paths = [
    ...Object.values(world.characters).flatMap((c) => [c.sheet, c.portrait]),
    ...Object.values(world.tiles).map((t) => t.image),
    ...Object.values(world.props).map((p) => p.image),
    ...Object.values(world.ui),
  ];
  return [...new Set(paths.filter((p) => p !== ''))];
}

function checkCharacter(id: string, c: CharacterDef, problems: string[]): void {
  const where = `character ${id}`;
  if (c.sheet === '') problems.push(`${where} has no sheet image`);
  if (c.portrait === '') problems.push(`${where} has no portrait image`);
  if (!(Number.isInteger(c.frameWidth) && c.frameWidth > 0 && Number.isInteger(c.frameHeight) && c.frameHeight > 0)) {
    problems.push(`${where} has an invalid frame size ${c.frameWidth}x${c.frameHeight}`);
  }
  if (!(c.anchorX >= 0 && c.anchorX <= c.frameWidth && c.anchorY >= 0 && c.anchorY <= c.frameHeight)) {
    problems.push(`${where} has its anchor outside the frame`);
  }
  for (const name of ['idle', 'walk'] as const) {
    for (const facing of FACINGS) {
      const frames = c.animations[name]?.[facing] ?? [];
      if (frames.length === 0) problems.push(`${where} has no ${name} ${facing} frames`);
      if (frames.some(([col, row]) => !(Number.isInteger(col) && Number.isInteger(row) && col >= 0 && row >= 0))) {
        problems.push(`${where} has an invalid ${name} ${facing} frame`);
      }
    }
  }
}

function checkRows(world: WorldData, map: MapDef, layer: 'ground' | 'overlay', problems: string[]): void {
  const rows = map[layer];
  if (!rows) return;
  const where = `map ${map.id} ${layer}`;
  if (rows.length !== map.height) problems.push(`${where} has ${rows.length} rows, expected ${map.height}`);
  const unresolved = new Set<string>();
  rows.forEach((row, y) => {
    if (row.length !== map.width) problems.push(`${where} row ${y} is ${row.length} wide, expected ${map.width}`);
    for (const char of row) {
      if (layer === 'overlay' && char === ' ') continue;
      if (!get(world.tiles, get(map.legend, char) ?? '')) unresolved.add(char);
    }
  });
  for (const char of unresolved) problems.push(`${where} uses "${char}", which has no tile`);
}

/** One point inside the door for every tile the door touches. */
function doorPoints(door: DoorDef): { tile: Vec2; at: Vec2 }[] {
  const inside = (value: number, start: number, size: number): number =>
    Math.min(Math.max(value, start), start + size - Math.min(0.01, size / 2));
  const points: { tile: Vec2; at: Vec2 }[] = [];
  for (let y = Math.floor(door.y); y < door.y + door.h; y++) {
    for (let x = Math.floor(door.x); x < door.x + door.w; x++) {
      const center = tileCenter(x, y);
      points.push({
        tile: { x, y },
        at: { x: inside(center.x, door.x, door.w), y: inside(center.y, door.y, door.h) },
      });
    }
  }
  return points;
}

/** Closest the player can stand to a point while staying within an open tile. */
function closestStand(collision: CollisionWorld, tile: Vec2, to: Vec2): number {
  const center = tileCenter(tile.x, tile.y);
  const slackX = (1 - FOOT_W) / 2;
  const slackY = (1 - FOOT_H) / 2;
  const x = Math.min(Math.max(to.x, center.x - slackX), center.x + slackX);
  const y = Math.min(Math.max(to.y, center.y - slackY), center.y + slackY);
  const stand = feetBlocked(collision, x, y) ? center : { x, y };
  return Math.hypot(stand.x - to.x, stand.y - to.y);
}

interface Explored {
  map: MapDef;
  collision: CollisionWorld;
  /** Tiles reachable from the spawn. */
  tiles: Set<string>;
}

function checkDoor(here: Explored, door: DoorDef, explored: Map<string, Explored>, problems: string[]): void {
  const where = `map ${here.map.id} door ${door.id}`;
  if (!(door.w > 0 && door.h > 0)) {
    problems.push(`${where} has an empty rectangle`);
    return;
  }
  const points = doorPoints(door);
  const blocked = points.filter(({ at }) => feetBlocked(here.collision, at.x, at.y));
  for (const { tile } of blocked) problems.push(`${where} is blocked at ${tileKey(tile.x, tile.y)}`);
  if (!points.some(({ tile }) => here.tiles.has(tileKey(tile.x, tile.y)))) {
    problems.push(`${where} cannot be reached from the spawn`);
  }

  const there = explored.get(door.target);
  if (!there) {
    problems.push(`${where} leads to unknown map ${door.target}`);
    return;
  }
  if (!there.map.doors.some((back) => back.target === here.map.id)) {
    problems.push(`${where} leads to ${door.target}, which has no door back`);
  }
  const { targetX: x, targetY: y } = door;
  const arrival = `${where} target ${tileKey(x, y)} in ${door.target}`;
  if (!(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < there.map.width && y < there.map.height)) {
    problems.push(`${arrival} is outside the map`);
    return;
  }
  const at = tileCenter(x, y);
  if (feetBlocked(there.collision, at.x, at.y)) problems.push(`${arrival} is blocked`);
  else if (!there.tiles.has(tileKey(x, y))) problems.push(`${arrival} is cut off from the spawn`);
  if (doorAt(there.map, at.x, at.y)) problems.push(`${arrival} is inside a door`);
}

/** Everybody who hangs out in a room needs a spot of their own, out of the way, that the player can walk up to. */
function checkHangouts({ map, collision, tiles }: Explored, problems: string[]): void {
  const hangouts = map.hangouts ?? [];
  hangouts.forEach((spot, i) => {
    const where = `map ${map.id} hangout ${spot.id}`;
    const at = tileCenter(spot.x, spot.y);
    if (feetBlocked(collision, at.x, at.y)) problems.push(`${where} is in something solid`);
    else if (!tiles.has(tileKey(spot.x, spot.y))) problems.push(`${where} cannot be reached from the spawn`);
    const around = { x: spot.x - 1, y: spot.y - 1, w: 3, h: 3 };
    if (map.doors.some((door) => rectsOverlap(around, door))) problems.push(`${where} is in the way of a door`);
    for (const other of hangouts.slice(i + 1)) {
      if (spot.bot !== '' && other.bot === spot.bot) problems.push(`${where} belongs to ${spot.bot}, who already has ${other.id}`);
      if (Math.max(Math.abs(other.x - spot.x), Math.abs(other.y - spot.y)) < HANGOUT_GAP) {
        problems.push(`${where} is too close to ${other.id}`);
      }
    }
  });
}

function checkMap(world: WorldData, here: Explored, explored: Map<string, Explored>, problems: string[]): void {
  const { map, collision, tiles } = here;
  const where = `map ${map.id}`;
  checkRows(world, map, 'ground', problems);
  checkRows(world, map, 'overlay', problems);
  for (const [char, tile] of Object.entries(map.legend)) {
    if (!get(world.tiles, tile)) problems.push(`${where} legend "${char}" points to unknown tile ${tile}`);
  }
  for (const prop of map.props) {
    if (!get(world.props, prop.type)) problems.push(`${where} prop ${prop.id} has unknown type ${prop.type}`);
  }

  for (const desk of map.desks ?? []) {
    const at = tileCenter(desk.x, desk.y);
    if (feetBlocked(collision, at.x, at.y)) problems.push(`${where} desk at ${tileKey(desk.x, desk.y)} is in something solid`);
  }

  const spawn = tileCenter(map.spawn.x, map.spawn.y);
  if (feetBlocked(collision, spawn.x, spawn.y)) problems.push(`${where} spawn is blocked`);
  for (const door of map.doors) checkDoor(here, door, explored, problems);

  const open = [...tiles].map(tileOf);
  for (const npc of map.npcs) {
    const at = tileCenter(npc.x, npc.y);
    if (feetBlocked(collision, at.x, at.y)) problems.push(`${where} npc ${npc.id} stands in something solid`);
    if (!open.some((t) => Math.hypot(t.x - npc.x, t.y - npc.y) <= NPC_RANGE)) {
      problems.push(`${where} npc ${npc.id} is too far from any tile the player can reach`);
    }
    if (!get(world.characters, npc.id)) problems.push(`${where} npc ${npc.id} has no character art`);
  }
  checkHangouts(here, problems);
  for (const object of map.objects) {
    const at = tileCenter(object.x, object.y);
    if (!open.some((t) => closestStand(collision, t, at) <= OBJECT_RANGE)) {
      problems.push(`${where} object ${object.id} is too far from any tile the player can reach`);
    }
  }
}

/**
 * Human readable problems that would make the world unplayable or look broken. Empty when good.
 * `staff` is everybody who has to be somewhere exactly once.
 */
export function validateWorld(world: WorldData, staff: readonly string[] = []): string[] {
  const problems: string[] = [];

  if (!get(world.characters, PLAYER_ID)) problems.push(`the player character ${PLAYER_ID} is missing`);
  for (const [id, character] of Object.entries(world.characters)) checkCharacter(id, character, problems);
  for (const [id, tile] of Object.entries(world.tiles)) {
    if (tile.image === '') problems.push(`tile ${id} has no image`);
  }
  for (const [id, prop] of Object.entries(world.props)) {
    if (prop.image === '') problems.push(`prop ${id} has no image`);
    if (!(prop.width > 0 && prop.height > 0)) problems.push(`prop ${id} has an invalid size`);
  }

  const explored = new Map<string, Explored>();
  for (const [id, map] of Object.entries(world.maps)) {
    if (map.id !== id) problems.push(`map ${id} calls itself ${map.id}`);
    const collision = buildCollision(map, world.tiles);
    explored.set(id, { map, collision, tiles: explore(map, collision, map.spawn) });
  }
  for (const here of explored.values()) checkMap(world, here, explored, problems);

  if (!explored.has(world.startMap)) {
    problems.push(`start map ${world.startMap} does not exist`);
  } else {
    const connected = new Set([world.startMap]);
    for (const id of connected) {
      for (const door of explored.get(id)?.map.doors ?? []) {
        if (explored.has(door.target)) connected.add(door.target);
      }
    }
    for (const id of explored.keys()) {
      if (!connected.has(id)) problems.push(`map ${id} is not connected to ${world.startMap}`);
    }
  }

  const present = Object.values(world.maps).flatMap((map) => map.npcs.map((npc) => npc.id));
  for (const id of staff) {
    const count = present.filter((other) => other === id).length;
    if (count !== 1) problems.push(`npc ${id} appears ${count} times, expected once`);
  }
  return problems;
}
