import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadWhipArt, OVERLAYS, parseWhipManifest, swingFrame } from '../src/render/whipArt';
import { CRACK_AT, SWING_TIME } from '../src/sim/whip';

const row = (y: number, count: number): number[][] => Array.from({ length: count }, (_, x) => [x, y]);
const sheet = (name: string, size: number, anchorX: number, anchorY: number) => ({
  sheet: `assets/whip/${name}.png`,
  frameWidth: size,
  frameHeight: size,
  anchorX,
  anchorY,
});
const contract = () => ({
  version: 1,
  player: {
    ...sheet('player', 128, 64, 88),
    animations: { down: row(0, 4), up: row(1, 4), left: row(2, 4), right: row(3, 4) },
    crackFrame: 2,
  },
  spark: { ...sheet('spark', 32, 16, 16), frames: row(0, 4) },
  overlays: Object.fromEntries(
    OVERLAYS.map((name, y) => [name, { ...sheet('overlays', 32, 16, 32), frames: row(y, 2) }]),
  ),
  button: 'assets/whip/button.png',
});

describe('whip manifest', () => {
  it('reads the agreed format', () => {
    const manifest = parseWhipManifest(contract());
    expect(manifest.player).toMatchObject({ anchorX: 64, anchorY: 88, crackFrame: 2 });
    expect(manifest.player?.animations.right[2]).toEqual([2, 3]);
    expect(manifest.spark?.frames).toHaveLength(4);
    expect(Object.keys(manifest.overlays).sort()).toEqual([...OVERLAYS].sort());
    expect(manifest.overlays.hustle?.frames[1]).toEqual([1, 5]);
    expect(manifest.button).toBe('assets/whip/button.png');
  });

  it('drops broken parts and keeps the rest', () => {
    const raw = contract() as Record<string, any>;
    delete raw['player'].animations.left;
    raw['spark'].frames = [[0, 'x']];
    raw['overlays'].zzz.frameWidth = 0;
    raw['button'] = 7;
    const manifest = parseWhipManifest(raw);
    expect([manifest.player, manifest.spark, manifest.button]).toEqual([null, null, null]);
    expect(manifest.overlays.zzz).toBeUndefined();
    expect(manifest.overlays.phone).toBeDefined();
  });

  it.each([null, 5, 'text', [], {}])('survives %j', (raw) => {
    expect(parseWhipManifest(raw)).toEqual({ player: null, spark: null, overlays: {}, button: null });
  });

  const file = fileURLToPath(new URL('../public/assets/whip/whip.json', import.meta.url));
  it.skipIf(!existsSync(file))('matches the shipped file, and every image exists', () => {
    const manifest = parseWhipManifest(JSON.parse(readFileSync(file, 'utf8')));
    expect(manifest.player).not.toBeNull();
    expect(manifest.spark).not.toBeNull();
    expect(Object.keys(manifest.overlays).sort()).toEqual([...OVERLAYS].sort());
    const defs = [manifest.player, manifest.spark, ...Object.values(manifest.overlays)];
    for (const path of [manifest.button, ...defs.map((def) => def?.sheet)]) {
      expect(existsSync(fileURLToPath(new URL(`../public/${path}`, import.meta.url))), String(path)).toBe(true);
    }
  });
});

describe('missing whip art', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['a missing file', async () => new Response('', { status: 404 })],
    ['a web page instead of the file', async () => new Response('<!doctype html>')],
    ['no connection', async () => Promise.reject(new TypeError('offline'))],
  ])('is fine with %s', async (_, fetchFn) => {
    expect(await loadWhipArt(fetchFn as typeof fetch)).toBeNull();
  });
});

describe('swing frames', () => {
  it('shows every frame in order and the crack frame at the crack', () => {
    const seen: number[] = [];
    for (let t = 0; t < SWING_TIME; t += 0.005) {
      const index = swingFrame(4, 2, t, CRACK_AT, SWING_TIME);
      expect(index >= 2).toBe(t >= CRACK_AT);
      if (seen.at(-1) !== index) seen.push(index);
    }
    expect(seen).toEqual([0, 1, 2, 3]);
  });

  it('stays in range for odd input', () => {
    expect(swingFrame(0, 2, 0.1, CRACK_AT, SWING_TIME)).toBe(0);
    expect(swingFrame(3, 9, 0, CRACK_AT, SWING_TIME)).toBe(0);
    expect(swingFrame(3, 0, 0, CRACK_AT, SWING_TIME)).toBe(0);
    expect(swingFrame(3, 9, 5, CRACK_AT, SWING_TIME)).toBe(2);
  });
});
