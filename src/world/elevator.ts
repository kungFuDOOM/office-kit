/**
 * The elevator is built into a free stretch of the lobby's back wall, so it takes no floor space and blocks no path
 * or desk. It is drawn by the renderer and is no part of world.json.
 */
import type { MapDef, ObjectDef, TileDef } from '../types';

export const ELEVATOR_ID = 'elevator';
/** The doors, in tiles: left edge, width, and the foot of the wall. */
export const ELEVATOR = { x: 16.75, width: 1.25, foot: 3 } as const;
/** Where somebody stands who has just stepped out. */
export const ELEVATOR_SPOT = { x: 17, y: 3 } as const;

/** Null for a map without that stretch of wall. */
export function elevatorObject(map: MapDef, tiles: Record<string, TileDef>): ObjectDef | null {
  const solid = (x: number, y: number): boolean => tiles[map.legend[map.ground[y]?.[x] ?? ''] ?? '']?.solid === true;
  const fits = map.id === 'lobby' && map.width === 31 && solid(16, 2) && solid(17, 2) && !solid(17, 3);
  return fits
    ? { id: ELEVATOR_ID, name: 'Elevator', text: 'The elevator to other floors.', x: ELEVATOR.x + ELEVATOR.width / 2 - 0.5, y: 2.5 }
    : null;
}
