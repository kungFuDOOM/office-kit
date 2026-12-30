import { describe, expect, it } from 'vitest';
import { doorAt, DoorTrigger } from '../src/sim/doors';
import { makeDoor, makeRoom } from './helpers';

const door = makeDoor({ x: 9, y: 4, w: 1, h: 2 });
const map = makeRoom(10, 10, { doors: [door, makeDoor({ x: 4, y: 9, w: 1, h: 1 }, { id: 'south' })] });

describe('doorAt', () => {
  it('uses a half open rect', () => {
    expect(doorAt(map, 9, 4)).toBe(door);
    expect(doorAt(map, 9.99, 5.99)).toBe(door);
    expect(doorAt(map, 10, 5)).toBeNull();
    expect(doorAt(map, 9.5, 6)).toBeNull();
    expect(doorAt(map, 8.99, 5)).toBeNull();
  });
});

describe('DoorTrigger', () => {
  it('fires once when walking onto a door, then again after leaving', () => {
    const t = new DoorTrigger();
    expect(t.update(map, 8.5, 5)).toBeNull();
    expect(t.update(map, 9.2, 5)).toBe(door);
    expect(t.update(map, 9.3, 5)).toBeNull();
    expect(t.update(map, 8.5, 5)).toBeNull();
    expect(t.update(map, 9.2, 5)).toBe(door);
  });

  it('does not bounce when arriving on a door tile', () => {
    const t = new DoorTrigger();
    t.update(map, 5, 5);
    t.disarm();
    for (let i = 0; i < 10; i++) expect(t.update(map, 9.5, 4.5)).toBeNull();
    expect(t.update(map, 8.5, 4.5)).toBeNull();
    expect(t.update(map, 9.5, 4.5)).toBe(door);
  });

  it('does not fire when the game starts on a door', () => {
    expect(new DoorTrigger().update(map, 9.5, 4.5)).toBeNull();
  });
});
