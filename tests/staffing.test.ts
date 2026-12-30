import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG, parseConfig, ZONES, type Zone } from '../src/config/office';
import { assignDesks, staffWorld } from '../src/world/staffing';
import { validateWorld } from '../src/world/validate';
import { emptyWorld } from './office';

const DESKS: Record<Zone, number> = { boss: 1, dev: 8, gamelab: 8, ops: 4, media: 4, server: 5 };

const team = (count: number, zone?: Zone) =>
  parseConfig({
    coworkers: Array.from({ length: count }, (_, i) => ({ id: `bot-${i}`, name: `Bot ${i}`, ...(zone ? { zone } : {}) })),
  }).config;

describe('the config that ships', () => {
  // Read from disk, because the tests otherwise run with the sample team in tests/fixtures.
  const shipped: unknown = JSON.parse(readFileSync(new URL('../office.config.json', import.meta.url), 'utf8'));

  it('parses without a single warning', () => {
    const { config, warnings } = parseConfig(shipped);
    expect(warnings).toEqual([]);
    expect(validateWorld(staffWorld(emptyWorld, config), config.coworkers.map(({ id }) => id))).toEqual([]);
  });
});

describe('staffing the office', () => {
  it('has thirty desks in six rooms', () => {
    for (const zone of ZONES) expect(emptyWorld.maps[zone]?.desks?.length, zone).toBe(DESKS[zone]);
    expect(validateWorld(emptyWorld)).toEqual([]);
  });

  it.each([0, 1, 6, 30])('seats a team of %i with nothing in the way', (count) => {
    const config = team(count);
    const world = staffWorld(emptyWorld, config);
    const npcs = Object.values(world.maps).flatMap((map) => map.npcs);
    expect(npcs.map(({ id }) => id).sort()).toEqual(config.coworkers.map(({ id }) => id).sort());
    expect(validateWorld(world, config.coworkers.map(({ id }) => id))).toEqual([]);
  });

  it('leaves the world it was given alone', () => {
    const before = structuredClone(emptyWorld);
    staffWorld(emptyWorld, CONFIG);
    expect(emptyWorld).toEqual(before);
  });

  it('follows the wish for a room, and spills over when it is full', () => {
    const seats = [...assignDesks(team(10, 'ops').coworkers, DESKS).values()];
    expect(seats.filter(({ zone }) => zone === 'ops')).toHaveLength(4);
    expect(seats.filter(({ zone }) => zone === 'dev')).toHaveLength(6);
  });

  it('leaves out anybody past thirty, and says so', () => {
    const { config, warnings } = parseConfig({ coworkers: Array.from({ length: 31 }, (_, i) => ({ id: `b${i}` })) });
    expect(config.coworkers).toHaveLength(30);
    expect(warnings.length).toBeGreaterThan(0);
  });
});
