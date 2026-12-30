import { beforeEach, describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import type { AnimationSet, CharacterDef, DoorDef, MapDef, WorldData } from '../src/types';
import { listAssets, reachableTiles, validateWorld as validate } from '../src/world/validate';

function character(id: string): CharacterDef {
  const set = (): AnimationSet => ({ down: [[0, 0]], up: [[0, 1]], left: [[0, 2]], right: [[0, 3]] });
  return {
    sheet: `${id}.png`, portrait: `${id}-p.png`, frameWidth: 48, frameHeight: 48, anchorX: 24, anchorY: 46,
    animations: { idle: set(), walk: set() },
  };
}

function room(id: string, npcs: string[]): MapDef {
  return {
    id, name: id, width: 12, height: 8, spawn: { x: 5, y: 5 },
    ground: ['############', ...Array.from({ length: 6 }, () => '#..........#'), '############'],
    overlay: null,
    legend: { '#': 'wall', '.': 'wood' },
    props: [], doors: [],
    npcs: npcs.map((npc, i) => ({
      id: npc, name: npc, role: '', x: 2 + (i % 8), y: 2 + Math.floor(i / 8), facing: 'down', behavior: 'desk', wanderRadius: 0, color: '#fff',
    })),
    objects: [], lighting: null,
  };
}

function setRow(map: MapDef, y: number, row: string): void {
  map.ground[y] = row;
}

let world: WorldData;
let lobby: MapDef;
let dev: MapDef;
let toDev: DoorDef;

beforeEach(() => {
  lobby = room('lobby', STAFF_ORDER.slice(0, 8));
  dev = room('dev', STAFF_ORDER.slice(8));
  setRow(lobby, 4, '#...........');
  setRow(dev, 4, '...........#');
  toDev = { id: 'to_dev', x: 11, y: 4, w: 1, h: 1, target: 'dev', targetX: 1, targetY: 4, facing: 'right', label: 'Dev' };
  lobby.doors = [toDev];
  dev.doors = [{ id: 'to_lobby', x: 0, y: 4, w: 1, h: 1, target: 'lobby', targetX: 10, targetY: 4, facing: 'left', label: 'Lobby' }];
  world = {
    version: 1, tileSize: 32, startMap: 'lobby',
    characters: Object.fromEntries(['owner', ...STAFF_ORDER].map((id) => [id, character(id)])),
    tiles: { wall: { image: 'wall.png', solid: true }, wood: { image: 'wood.png', solid: false } },
    props: { desk: { image: 'desk.png', width: 64, height: 48, anchorX: 32, anchorY: 48 } },
    ui: { logo: 'logo.png' },
    maps: { lobby, dev },
  };
});

/** Everyone in the sample team has to be somewhere. */
const validateWorld = (checked: WorldData): string[] => validate(checked, STAFF_ORDER);

function expectProblem(pattern: RegExp): void {
  expect(validateWorld(world).filter((p) => pattern.test(p))).not.toEqual([]);
}

describe('validateWorld', () => {
  it('accepts a good world', () => {
    expect(validateWorld(world)).toEqual([]);
  });

  const broken: [string, RegExp, () => void][] = [
    ['short ground row', /ground row 2 is 3 wide/, () => setRow(lobby, 2, '#..')],
    ['missing ground row', /ground has 7 rows/, () => void lobby.ground.pop()],
    ['bad overlay size', /overlay has 1 rows/, () => void (lobby.overlay = [' '.repeat(12)])],
    ['unknown ground char', /ground uses "\?"/, () => setRow(lobby, 6, '#.........?#')],
    ['unknown overlay char', /overlay uses "x"/, () => void (lobby.overlay = [...Array(7).fill(' '.repeat(12)), 'x'.repeat(12)])],
    ['legend to unknown tile', /legend "~" points to unknown tile water/, () => void (lobby.legend['~'] = 'water')],
    ['unknown prop type', /unknown type sofa/, () => void lobby.props.push({ id: 's', type: 'sofa', x: 3, y: 3, layer: 'floor' })],
    ['blocked spawn', /lobby spawn is blocked/, () => void (lobby.spawn = { x: 0, y: 0 })],
    ['missing start map', /start map attic does not exist/, () => void (world.startMap = 'attic')],
    ['map id mismatch', /calls itself hall/, () => void (dev.id = 'hall')],
    ['door in a wall', /to_dev is blocked/, () => setRow(lobby, 4, '#..........#')],
    ['partly blocked door', /to_dev is blocked at 11,5/, () => void (toDev.h = 2)],
    ['one way door', /no door back/, () => void (dev.doors = [])],
    ['door to nowhere', /unknown map attic/, () => void (toDev.target = 'attic')],
    ['target outside the map', /outside the map/, () => void (toDev.targetX = 12)],
    ['target in a wall', /target 1,0 in dev is blocked/, () => void (toDev.targetY = 0)],
    ['target inside a door', /inside a door/, () => void (toDev.targetX = 0)],
    ['npc in a wall', /ada stands in something solid/, () => void (lobby.npcs[0]!.y = 0)],
    ['missing npc', /npc ada appears 0 times/, () => void lobby.npcs.shift()],
    ['duplicate npc', /npc ada appears 2 times/, () => void dev.npcs.push({ ...lobby.npcs[0]!, x: 10 })],
    ['missing player', /player character owner/, () => void delete world.characters.owner],
    ['npc without art', /npc ada has no character art/, () => void delete world.characters.ada],
    ['empty animation', /no walk left frames/, () => void (world.characters.hal!.animations.walk.left = [])],
    ['bad frame', /invalid idle up frame/, () => void (world.characters.hal!.animations.idle.up = [[0, -1]])],
    ['bad frame size', /invalid frame size/, () => void (world.characters.hal!.frameWidth = 0)],
    ['anchor outside the frame', /anchor outside/, () => void (world.characters.hal!.anchorY = 60)],
    ['missing image', /tile wood has no image/, () => void (world.tiles.wood!.image = '')],
  ];
  it.each(broken)('reports %s', (_name, pattern, breakIt) => {
    breakIt();
    expectProblem(pattern);
  });

  it('reports a map nobody can get to', () => {
    world.maps.attic = room('attic', []);
    expectProblem(/map attic is not connected/);
  });

  it('reports everything behind a wall', () => {
    for (let y = 1; y < 7; y++) setRow(lobby, y, '#......#...' + (y === 4 ? '.' : '#'));
    lobby.objects = [{ id: 'board', x: 10, y: 0, name: 'Board', text: 'Hi' }];
    lobby.npcs[0]!.x = 10;
    expectProblem(/to_dev cannot be reached/);
    expectProblem(/target 10,4 in lobby is cut off/);
    expectProblem(/npc ada is too far/);
    expectProblem(/object board is too far/);
  });

  it('notices a wall made of props, even a thin one between tiles', () => {
    lobby.props = [{ id: 'screen', type: 'desk', x: 8, y: 4, layer: 'sorted', collision: { x: 7.9, y: 1, w: 0.2, h: 6 } }];
    expectProblem(/to_dev cannot be reached/);
    lobby.props[0]!.collision!.h = 4;
    expect(validateWorld(world)).toEqual([]);
  });

  it('allows npcs and objects behind a counter within reach', () => {
    lobby.props = [{ id: 'counter', type: 'desk', x: 5, y: 4, layer: 'sorted', collision: { x: 1, y: 3, w: 10, h: 0.2 } }];
    lobby.objects = [{ id: 'bell', x: 5, y: 2, name: 'Bell', text: 'Ding' }];
    expect(validateWorld(world)).toEqual([]);
  });
});

describe('reachableTiles', () => {
  it('covers the open floor and stops at doors', () => {
    const tiles = reachableTiles(world, 'lobby', { x: 5, y: 5 });
    expect(tiles.size).toBe(61);
    expect(tiles.has('11,4')).toBe(true);
    // A door across the only passage ends the walk there.
    for (let y = 1; y < 7; y++) if (y !== 4) setRow(lobby, y, '#......#...#');
    lobby.doors = [{ ...toDev, x: 7 }];
    const split = reachableTiles(world, 'lobby', { x: 5, y: 5 });
    expect(split.has('7,4')).toBe(true);
    expect(split.has('8,4')).toBe(false);
  });

  it('is empty for blocked starts and unknown maps', () => {
    expect(reachableTiles(world, 'lobby', { x: 0, y: 0 }).size).toBe(0);
    expect(reachableTiles(world, 'attic', { x: 1, y: 1 }).size).toBe(0);
  });
});

describe('listAssets', () => {
  it('lists every image once', () => {
    world.ui.panel = 'logo.png';
    const assets = listAssets(world);
    expect(assets).toHaveLength((STAFF_ORDER.length + 1) * 2 + 2 + 1 + 1);
    expect(assets).toEqual(expect.arrayContaining(['ada.png', 'ada-p.png', 'wall.png', 'desk.png', 'logo.png']));
  });
});
