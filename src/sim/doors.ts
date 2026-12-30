import type { DoorDef, MapDef } from '../types';

export function doorAt(map: MapDef, x: number, y: number): DoorDef | null {
  for (const d of map.doors) {
    if (x >= d.x && x < d.x + d.w && y >= d.y && y < d.y + d.h) return d;
  }
  return null;
}

/** Fires once per visit to a door. Starts disarmed, so spawning on a door is also safe. */
export class DoorTrigger {
  private armed: boolean;

  constructor() {
    this.armed = false;
  }

  disarm(): void {
    this.armed = false;
  }

  update(map: MapDef, x: number, y: number): DoorDef | null {
    const door = doorAt(map, x, y);
    if (!door) {
      this.armed = true;
      return null;
    }
    if (!this.armed) return null;
    this.armed = false;
    return door;
  }
}
