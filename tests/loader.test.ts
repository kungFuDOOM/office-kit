import { describe, expect, it, vi } from 'vitest';
import { assetUrl, loadWorld, parseWorld } from '../src/world/loader';

const ground = ['###', '#.#', '###'];

function withMap(map: Record<string, unknown>, rest: Record<string, unknown> = {}): unknown {
  return { maps: { lobby: { ground, legend: { '#': 'wall', '.': 'wood' }, ...map } }, ...rest };
}

function lobby(map: Record<string, unknown>) {
  const { world, warnings } = parseWorld(withMap(map));
  return { map: world.maps.lobby!, warnings };
}

describe('parseWorld', () => {
  it('throws only when no map is usable', () => {
    for (const raw of [null, 5, 'x', [], {}, { maps: {} }, { maps: [] }, { maps: { a: null, b: { ground: [] } } }]) {
      expect(() => parseWorld(raw)).toThrow(/world file/);
    }
    expect(parseWorld({ maps: { bad: 1, ok: { ground: ['.'] } } }).world.startMap).toBe('ok');
  });

  it('fills in everything optional on a bare map', () => {
    const { map } = lobby({});
    expect(map).toMatchObject({
      id: 'lobby', name: 'lobby', width: 3, height: 3, spawn: { x: 1, y: 1 },
      overlay: null, props: [], doors: [], npcs: [], objects: [], lighting: null,
    });
    expect(lobby({ overlay: [] }).map.overlay).toBeNull();
  });

  it('is silent about a complete map and vocal about repairs', () => {
    const full = { id: 'lobby', name: 'Lobby', width: 3, height: 3, spawn: { x: 1, y: 1 } };
    expect(parseWorld(withMap(full, { startMap: 'lobby' })).warnings).toEqual([]);
    const { map, warnings } = lobby({ ...full, width: 4, ground: ['####', '#.', '#####'] });
    expect(map.ground).toEqual(['####', '#.  ', '####']);
    expect(warnings.filter((w) => w.includes('row'))).toHaveLength(2);
  });

  it('normalizes npcs', () => {
    const { map, warnings } = lobby({
      npcs: [
        { id: 'a', x: 1, y: 1, behavior: 'wander', facing: 'sideways' },
        { id: 'b', x: 1, y: 1 },
        { id: 'c', x: 1, y: 1, behavior: 'wander', wanderRadius: 0, facing: 'left' },
        { id: 'nowhere' },
        'junk',
      ],
    });
    expect(map.npcs.map((n) => [n.id, n.behavior, n.wanderRadius, n.facing])).toEqual([
      ['a', 'wander', 2, 'down'],
      ['b', 'desk', 0, 'down'],
      ['c', 'wander', 0, 'left'],
    ]);
    expect(warnings.some((w) => w.includes('nowhere'))).toBe(true);
  });

  it('normalizes props', () => {
    const { map } = lobby({
      props: [
        { id: 'p', type: 'desk', x: 1.5, y: 1 },
        { id: 'q', type: 'desk', x: 1, y: 1, layer: 'above', collision: { x: 1, y: 1, w: 1, h: 0.5 } },
        { id: 'r', type: 'desk', x: 1, y: 1, layer: 'sky', collision: { x: 1 } },
      ],
    });
    expect(map.props).toEqual([
      { id: 'p', type: 'desk', x: 1.5, y: 1, layer: 'sorted' },
      { id: 'q', type: 'desk', x: 1, y: 1, layer: 'above', collision: { x: 1, y: 1, w: 1, h: 0.5 } },
      { id: 'r', type: 'desk', x: 1, y: 1, layer: 'sorted' },
    ]);
  });

  it('keeps good doors, whatever the map order, and drops the rest with a warning', () => {
    const door = { x: 1, y: 1, w: 1, h: 1, targetX: 0, targetY: 0, facing: 'up' };
    const { world, warnings } = parseWorld({
      startMap: 'missing',
      maps: {
        dev: { ground, doors: [{ ...door, id: 'back', target: 'lobby' }, { ...door, id: 'void', target: 'constructor' }] },
        lobby: { ground, name: 'Lobby', doors: [{ ...door, id: 'go', target: 'dev' }] },
      },
    });
    expect(world.startMap).toBe('lobby');
    expect(world.maps.dev!.doors).toMatchObject([{ id: 'back', target: 'lobby', label: 'Lobby', facing: 'up' }]);
    expect(world.maps.lobby!.doors).toHaveLength(1);
    expect(warnings.some((w) => w.includes('door void') && w.includes('dropped'))).toBe(true);
  });

  it('falls back through missing animations', () => {
    const animations = { idle: { down: [[1, 0]], left: [[1, 2]] }, walk: { down: [[2, 0], [3, 0]], up: [[-1, 0], 'x'] } };
    const { world } = parseWorld(withMap({}, { characters: { a: { sheet: 's', portrait: 'p', animations }, b: {} } }));
    const a = world.characters.a!.animations;
    expect(a.walk.down).toEqual([[2, 0], [3, 0]]);
    expect(a.walk.left).toEqual([[1, 2]]);
    expect(a.walk.up).toEqual([[2, 0], [3, 0]]);
    expect(a.idle.up).toEqual([[1, 0]]);
    expect(world.characters.b!.animations.walk.right).toEqual([[0, 0]]);
  });

  it('is not confused by a __proto__ key', () => {
    const { world } = parseWorld(JSON.parse(`{"tiles":{"__proto__":{"image":"x","solid":true}},"maps":{"a":{"ground":["."]}}}`));
    expect(Object.getPrototypeOf(world.tiles)).toBe(Object.prototype);
  });
});

describe('assetUrl', () => {
  it.each([
    ['assets/a.png', '/office/assets/a.png'],
    ['/assets/a.png', '/office/assets/a.png'],
    ['./assets/a.png', '/office/assets/a.png'],
    ['public/assets/a.png', '/office/assets/a.png'],
    ['./public/assets/a.png', '/office/assets/a.png'],
    ['data:image/png;base64,AA', 'data:image/png;base64,AA'],
    ['https://example.com/a.png', 'https://example.com/a.png'],
  ])('%s', (path, expected) => {
    expect(assetUrl(path, '/office/')).toBe(expected);
    expect(assetUrl(path, '/office')).toBe(expected);
  });
});

describe('loadWorld', () => {
  const answering = (body: string, status = 200) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it('fetches and parses the world', async () => {
    const fetchFn = answering(JSON.stringify(withMap({})));
    const { world } = await loadWorld(fetchFn);
    expect(world.startMap).toBe('lobby');
    expect(fetchFn).toHaveBeenCalledWith(assetUrl('assets/world.json'), { cache: 'no-cache' });
  });

  it('explains what went wrong', async () => {
    await expect(loadWorld(answering('nope', 404))).rejects.toThrow(/missing/);
    await expect(loadWorld(answering('nope', 500))).rejects.toThrow(/500/);
    await expect(loadWorld(answering('<!doctype html><title>Office</title>'))).rejects.toThrow(/web page/);
    await expect(loadWorld(answering('{"maps":'))).rejects.toThrow(/not valid JSON/);
    await expect(loadWorld(vi.fn<typeof fetch>(() => Promise.reject(new TypeError('x'))))).rejects.toThrow(/connection/);
  });
});
