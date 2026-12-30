import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CharacterDef, WorldData } from '../src/types';
import { assetUrl, parseWorld } from '../src/world/loader';
import { listAssets, validateWorld } from '../src/world/validate';

// OFFICE_PUBLIC_DIR points the same checks at another public folder.
const override = process.env.OFFICE_PUBLIC_DIR;
const publicDir = override ? resolve(override) : fileURLToPath(new URL('../public', import.meta.url));
const worldFile = join(publicDir, 'assets/world.json');
// An explicit override with nothing in it is a mistake, not a reason to skip.
const available = existsSync(worldFile) || override !== undefined;

interface RawMap {
  id: string;
  width: number;
  height: number;
  ground: string[];
  overlay?: string[];
  doors: { id: string; target: string }[];
  npcs: unknown[];
  props: unknown[];
  objects?: unknown[];
}

const fileFor = (path: string): string => join(publicDir, assetUrl(path, '/'));

function pngSize(path: string): { width: number; height: number } {
  const data = readFileSync(fileFor(path));
  const isPng = data.length > 24 && data.toString('latin1', 0, 8) === '\x89PNG\r\n\x1a\n' && data.toString('latin1', 12, 16) === 'IHDR';
  if (!isPng) throw new Error(`${path} is not a PNG file`);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function sizeProblem(name: string, path: string, width: number, height: number): string[] {
  const size = pngSize(path);
  return size.width === width && size.height === height
    ? []
    : [`${name} (${path}) is ${size.width}x${size.height}, expected ${width}x${height}`];
}

function sheetProblem(id: string, c: CharacterDef): string[] {
  const frames = [c.animations.idle, c.animations.walk].flatMap((set) => Object.values(set).flat());
  const width = (Math.max(...frames.map(([col]) => col)) + 1) * c.frameWidth;
  const height = (Math.max(...frames.map(([, row]) => row)) + 1) * c.frameHeight;
  const size = pngSize(c.sheet);
  return size.width >= width && size.height >= height
    ? []
    : [`${id} sheet is ${size.width}x${size.height}, its frames need ${width}x${height}`];
}

const title = available ? 'world data' : 'world data (skipped, public/assets/world.json does not exist yet)';

describe.skipIf(!available)(title, () => {
  let raw: { startMap: string; tileSize: number; maps: Record<string, RawMap> };
  let world: WorldData;
  let warnings: string[];

  beforeAll(() => {
    raw = JSON.parse(readFileSync(worldFile, 'utf8'));
    ({ world, warnings } = parseWorld(raw));
  });

  it('follows the contract without help from the tolerant loader', () => {
    expect(warnings).toEqual([]);
    expect(raw.tileSize).toBe(32);
    expect(world.startMap).toBe(raw.startMap);
    expect(Object.keys(world.maps)).toEqual(Object.keys(raw.maps));
  });

  it('has raw rows that match the declared map sizes', () => {
    for (const [id, map] of Object.entries(raw.maps)) {
      expect(map.id).toBe(id);
      const layers = map.overlay?.length ? [map.ground, map.overlay] : [map.ground];
      for (const rows of layers) {
        expect(rows.length, `${id} rows`).toBe(map.height);
        expect(rows.map((row) => row.length), `${id} row widths`).toEqual(rows.map(() => map.width));
      }
    }
  });

  it('loses no doors, npcs, props or objects while loading', () => {
    for (const [id, map] of Object.entries(raw.maps)) {
      const loaded = world.maps[id]!;
      for (const door of map.doors) expect(Object.keys(raw.maps), `${id} door ${door.id}`).toContain(door.target);
      for (const key of ['doors', 'npcs', 'props', 'objects'] as const) {
        expect(loaded[key].length, `${id} ${key}`).toBe(map[key]?.length ?? 0);
      }
    }
  });

  it('is playable from start to finish', () => {
    expect(validateWorld(world)).toEqual([]);
  });

  it('has every referenced image as a real PNG', () => {
    expect(Object.keys(world.ui)).toEqual(expect.arrayContaining(['logo', 'panel']));
    const assets = listAssets(world);
    expect(assets.length).toBeGreaterThan(0);
    expect(assets.filter((path) => !existsSync(fileFor(path)))).toEqual([]);
    for (const path of assets) expect(() => pngSize(path)).not.toThrow();
  });

  it('has images with the promised dimensions', () => {
    expect([
      ...Object.entries(world.tiles).flatMap(([id, t]) => sizeProblem(`tile ${id}`, t.image, 32, 32)),
      ...Object.entries(world.props).flatMap(([id, p]) => sizeProblem(`prop ${id}`, p.image, p.width, p.height)),
      ...Object.entries(world.characters).flatMap(([id, c]) => sizeProblem(`${id} portrait`, c.portrait, 96, 96)),
      ...Object.entries(world.characters).flatMap(([id, c]) => sheetProblem(id, c)),
    ]).toEqual([]);
  });

});
