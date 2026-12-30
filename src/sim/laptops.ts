import type { Facing, MapDef, PropPlacement, Rect, Vec2 } from '../types';
import { tileCenter } from '../types';
import { DIRECTION, facingToward, FRONT_COS } from './interaction';

/** How close to the desk, in tiles from its edge, the player has to stand. */
export const LAPTOP_RANGE = 1;
/** Distances closer than this count as equal. */
const SAME = 1e-6;

const DESK = /desk|console|bench/;
const TABLE = /(?:cafe|coffee)_table/;
/** Any desk beats any table, however far away it is. */
const TABLE_PENALTY = 1000;

/** Furniture whose picture has no screen on it, and where a laptop fits, in art pixels from the anchor. */
const BARE: Readonly<Record<string, Vec2>> = {
  bookkeeper_desk: { x: 17, y: -18 },
  cafe_table: { x: -16, y: -15 },
  coffee_table: { x: -13, y: -11 },
};

export interface LaptopSpot {
  botId: string;
  /** The solid part of the desk, in tiles. */
  desk: Rect;
  /** Where the desk stands, for drawing. */
  x: number;
  y: number;
  /** Set when a laptop has to be drawn on the desk, in art pixels from x and y to its bottom center. */
  draw: Vec2 | null;
}

function deskCost(home: Vec2, prop: PropPlacement, desk: Rect): number {
  const away = Math.hypot(desk.x + desk.w / 2 - home.x, desk.y + desk.h / 2 - home.y);
  return away + (DESK.test(prop.type) ? 0 : TABLE_PENALTY);
}

/** Gives every coworker in the room a desk of their own: the closest pairs first, tables when desks run out. */
export function findLaptops(map: MapDef): LaptopSpot[] {
  const pairs = map.npcs.flatMap((npc) =>
    map.props.flatMap((prop) => {
      const desk = prop.collision;
      if (!desk || !(DESK.test(prop.type) || TABLE.test(prop.type))) return [];
      return [{ npc, prop, desk, cost: deskCost(tileCenter(npc.x, npc.y), prop, desk) }];
    }),
  );
  pairs.sort((a, b) => a.cost - b.cost);

  const spots = new Map<string, LaptopSpot>();
  const taken = new Set<PropPlacement>();
  for (const { npc, prop, desk } of pairs) {
    if (spots.has(npc.id) || taken.has(prop)) continue;
    taken.add(prop);
    const draw = Object.hasOwn(BARE, prop.type) ? BARE[prop.type] : undefined;
    spots.set(npc.id, { botId: npc.id, desk, x: prop.x, y: prop.y, draw: draw ?? null });
  }
  return [...spots.values()];
}

/**
 * The laptop within reach from any side of its desk, whether or not somebody sits there. Halfway between two
 * desks the preferred coworker's laptop wins, so talking and the laptop key mean the same person.
 */
export function nearestLaptop(player: Vec2, spots: readonly LaptopSpot[], preferred?: string): LaptopSpot | null {
  let best: LaptopSpot | null = null;
  let bestDistance = Infinity;
  for (const spot of spots) {
    const { x, y, w, h } = spot.desk;
    const distance = Math.hypot(
      Math.max(x - player.x, 0, player.x - (x + w)),
      Math.max(y - player.y, 0, player.y - (y + h)),
    );
    if (distance > LAPTOP_RANGE || distance > bestDistance + SAME) continue;
    if (best && distance > bestDistance - SAME && spot.botId !== preferred) continue;
    best = spot;
    bestDistance = distance;
  }
  return best;
}

/** The point of the desk closest to the player. */
export function deskEdge(player: Vec2, { x, y, w, h }: Rect): Vec2 {
  return { x: Math.min(Math.max(player.x, x), x + w), y: Math.min(Math.max(player.y, y), y + h) };
}

/** Within reach of a desk, things beside it only come first when the player looks at them and not at the desk. */
export function deskComesFirst(player: Vec2 & { facing: Facing }, desk: Rect, thing: Vec2): boolean {
  if (facingToward(player, deskEdge(player, desk)) === player.facing) return true;
  const dir = DIRECTION[player.facing];
  const dx = thing.x - player.x;
  const dy = thing.y - player.y;
  return dx * dir.x + dy * dir.y < Math.hypot(dx, dy) * FRONT_COS;
}
