import { demoStatus } from '../src/live/demo';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STAFF_ORDER, staffInfo } from '../src/content/staff';
import { Game, type GameDeps } from '../src/game';
import { Input } from '../src/input/input';
import type { Scene } from '../src/render/renderer';
import { findLaptops, nearestLaptop } from '../src/sim/laptops';
import { Progress } from '../src/state/progress';
import { tileCenter } from '../src/types';
import { reachableTiles } from '../src/world/validate';
import { makeNpc, makeProp, makeRoom, seededRng } from './helpers';

import { world } from './office';
const maps = Object.values(world.maps);
const STEP = 1 / 60;
/** Right in front of the desk of Pixel, which fills the tile before it. */
const PIXEL_DESK = { map: 'dev', x: 12.5, y: 4.8 };

/** Every free tile the player can walk to from which this laptop is the one within reach. */
function standsFor(id: string): { map: string; x: number; y: number }[] {
  const map = maps.find((candidate) => candidate.npcs.some((npc) => npc.id === id))!;
  const spots = findLaptops(map);
  return [...reachableTiles(world, map.id, map.spawn)].flatMap((key) => {
    const [x = 0, y = 0] = key.split(',').map(Number);
    if (map.npcs.some((npc) => npc.x === x && npc.y === y)) return [];
    return nearestLaptop(tileCenter(x, y), spots)?.botId === id ? [{ map: map.id, x, y }] : [];
  });
}

function setup() {
  const calls = <T extends string>(...names: T[]) =>
    Object.fromEntries(names.map((name) => [name, vi.fn()])) as Record<T, ReturnType<typeof vi.fn>>;
  const ui = {
    ...calls('hideTitle', 'setProgress', 'showBanner', 'setPrompt', 'showDialogue', 'hideDialogue', 'openDirectory'),
    ...calls('closeDirectory', 'toast', 'setFade', 'setProductivity', 'openLaptop', 'closeLaptop'),
    finishReveal: vi.fn(() => false),
  };
  const touch = calls('setVisible', 'setTalkEnabled', 'setWhipHot', 'setLaptopNear', 'reset');
  const draw = vi.fn();
  const win = new EventTarget();
  const input = new Input(win as unknown as Window);
  input.attach();
  const game = new Game({
    world, ui, touch, input,
    renderer: { draw, characterHeight: () => 46 },
    progress: new Progress(null),
    rng: seededRng(3),
  } as unknown as GameDeps);
  const press = (code: string): void => {
    for (const type of ['keydown', 'keyup']) {
      const event = new Event(type, { cancelable: true });
      Object.defineProperty(event, 'code', { value: code });
      win.dispatchEvent(event);
    }
    game.frame(STEP);
  };
  const go = (at: { map: string; x: number; y: number }): void => {
    expect(game.teleport(at.map, at.x, at.y)).toBe(true);
    game.frame(STEP);
  };
  const scene = (): Scene => draw.mock.lastCall![0] as Scene;
  game.start();
  return { game, ui, touch, input, press, go, scene };
}

describe('finding laptops', () => {
  it('gives each of the 30 coworkers a desk of their own', () => {
    const spots = maps.flatMap((map) => findLaptops(map).map((spot) => ({ ...spot, map: map.id })));
    expect(spots.map((spot) => spot.botId).sort()).toEqual([...STAFF_ORDER].sort());
    expect(new Set(spots.map((spot) => `${spot.map} ${spot.x} ${spot.y}`)).size).toBe(STAFF_ORDER.length);
  });

  it('puts everyone with a desk job at the desk right in front of them', () => {
    for (const map of maps) {
      const spots = findLaptops(map);
      for (const npc of map.npcs.filter((candidate) => candidate.behavior === 'desk')) {
        expect(nearestLaptop(tileCenter(npc.x, npc.y), spots)?.botId, npc.id).toBe(npc.id);
      }
    }
  });

  it('gives the closest coworker the desk, and tables to whoever is left', () => {
    const desk = { ...makeProp({ x: 4, y: 3, w: 2, h: 0.5 }, 'desk'), type: 'dev_desk_code' };
    const table = { ...makeProp({ x: 8, y: 6, w: 2, h: 0.5 }, 'table'), type: 'cafe_table' };
    const map = makeRoom(12, 9, {
      props: [table, desk, makeProp({ x: 9, y: 2, w: 1, h: 1 })],
      npcs: [makeNpc({ id: 'far', x: 8, y: 5 }), makeNpc({ id: 'near', x: 4, y: 2 })],
    });
    const spots = findLaptops(map);
    expect(spots.find((spot) => spot.botId === 'near')).toMatchObject({ desk: desk.collision, draw: null });
    expect(spots.find((spot) => spot.botId === 'far')?.desk).toEqual(table.collision);
    expect(spots.find((spot) => spot.botId === 'far')?.draw).not.toBeNull();
  });
});

describe('desks side by side', () => {
  const desk = (x: number) => ({ ...makeProp({ x, y: 4.85, w: 1.8, h: 0.44 }, `desk_${x}`), type: 'dev_desk_code' });
  const spots = findLaptops(
    makeRoom(12, 9, { props: [desk(3.6), desk(5.6)], npcs: [makeNpc({ id: 'left', x: 4, y: 4 }), makeNpc({ id: 'right', x: 6, y: 4 })] }),
  );

  it.each(['left', 'right'])('gives the tie halfway between them to %s when preferred', (id) => {
    expect(nearestLaptop({ x: 5.5, y: 5.6 }, spots, id)?.botId).toBe(id);
    expect(nearestLaptop({ x: 5.5, y: 5.6 }, [...spots].reverse(), id)?.botId).toBe(id);
  });

  it('otherwise goes by distance alone', () => {
    expect(nearestLaptop({ x: 5.3, y: 5.6 }, spots, 'right')?.botId).toBe('left');
    expect(nearestLaptop({ x: 5.7, y: 5.6 }, spots, 'left')?.botId).toBe('right');
    expect(nearestLaptop({ x: 5.5, y: 6.5 }, spots, 'left')).toBeNull();
  });
});

describe('using laptops', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it.each(STAFF_ORDER)('opens the laptop of %s from everywhere around the desk', (id) => {
    const stands = standsFor(id);
    expect(stands.length).toBeGreaterThan(0);
    for (const at of stands) {
      t.go(at);
      expect(t.game.getState().laptop).toEqual({ near: id, open: null });
      t.press('KeyL');
      expect(t.game.getState()).toMatchObject({ mode: 'laptop', laptop: { open: id }, dialogue: { open: false } });
      expect(t.ui.openLaptop).toHaveBeenLastCalledWith(expect.objectContaining({ id, name: staffInfo(id).name }));
      t.press('Escape');
      expect(t.game.getState()).toMatchObject({ mode: 'play', laptop: { open: null } });
    }
  });

  it.each(STAFF_ORDER)('still lets the player talk to %s', (id) => {
    const map = maps.find((candidate) => candidate.npcs.some((npc) => npc.id === id))!;
    const talked = [...reachableTiles(world, map.id, map.spawn)].some((key) => {
      const [x = 0, y = 0] = key.split(',').map(Number);
      if (!t.game.teleport(map.id, x, y)) return false;
      t.game.frame(STEP);
      if (t.game.getState().nearby?.id !== id) return false;
      t.press('KeyE');
      return true;
    });
    expect(talked).toBe(true);
    expect(t.game.getState()).toMatchObject({ mode: 'dialogue', dialogue: { kind: 'npc', id } });
  });

  it('offers both when a coworker sits at the desk', () => {
    const at = PIXEL_DESK;
    t.go(at);
    const state = t.game.getState();
    expect(state).toMatchObject({ nearby: { id: 'pixel' }, laptop: { near: 'pixel' } });
    expect(t.ui.setPrompt.mock.lastCall!.slice(0, 2)).toEqual(['E  Talk to Pixel', "L  Use Pixel's laptop"]);
    expect(t.touch.setLaptopNear).toHaveBeenLastCalledWith(true);
    t.press('KeyE');
    expect(t.game.getState().dialogue).toMatchObject({ open: true, id: 'pixel' });
    t.press('Escape');
    t.input.pressLaptop();
    t.game.frame(STEP);
    expect(t.game.getState().laptop.open).toBe('pixel');
  });

  it('opens with E and the talk button when there is nobody to talk to', () => {
    // Everyone is on a break, so nobody is in the way of the laptop.
    t.game.applyStatus('local', demoStatus('all-idle'));
    const at = standsFor('hal')[0];
    if (at) t.go(at);
    expect(at).toBeDefined();
    expect(t.ui.setPrompt.mock.lastCall![0]).toBe("E  Use Hal's laptop");
    expect(t.touch.setTalkEnabled).toHaveBeenLastCalledWith(true, 'Use');
    expect(t.scene().marker).toMatchObject({ symbol: 'laptop', label: "Hal's laptop" });
    t.press('KeyE');
    expect(t.game.getState().laptop.open).toBe('hal');
  });

  it('pauses the office and ignores every other action while open', () => {
    t.go(PIXEL_DESK);
    t.press('KeyL');
    const before = t.game.getState();
    expect(t.touch.setVisible).toHaveBeenLastCalledWith(false);
    t.input.setStick(1, 1);
    for (const code of ['KeyE', 'Enter', 'KeyF', 'Space', 'KeyM', 'Tab', 'KeyD']) t.press(code);
    for (let i = 0; i < 60; i++) t.game.frame(STEP);
    expect(t.game.getState()).toEqual(before);
    t.press('Escape');
    t.game.frame(STEP);
    const after = t.game.getState();
    expect(after).toMatchObject({ mode: 'play', dialogue: { open: false }, whip: { cracks: 0, phase: 'ready' } });
    expect(after.player).toMatchObject({ x: before.player.x, y: before.player.y });
    expect(t.touch.setVisible).toHaveBeenLastCalledWith(true);
  });

  it('closes from the button, with L, and when teleporting', () => {
    const at = PIXEL_DESK;
    t.go(at);
    t.press('KeyL');
    t.game.closeLaptop();
    expect(t.game.getState().mode).toBe('play');
    t.game.frame(STEP);
    t.press('KeyL');
    expect(t.game.getState().mode).toBe('laptop');
    t.press('KeyL');
    expect(t.game.getState().mode).toBe('play');
    t.game.frame(STEP);
    t.press('KeyL');
    t.go({ map: 'lobby', x: 15, y: 11 });
    expect(t.game.getState()).toMatchObject({ mode: 'play', map: 'lobby', laptop: { near: null, open: null } });
    expect(t.ui.closeLaptop).toHaveBeenCalledTimes(3);
  });

  it('does nothing away from a desk', () => {
    t.go({ map: 'lobby', x: 15, y: 11 });
    t.press('KeyL');
    expect(t.game.getState()).toMatchObject({ mode: 'play', laptop: { near: null, open: null } });
  });

  it('draws a laptop on desks and tables that have none in their picture', () => {
    t.go({ map: 'server', x: 11, y: 13 });
    expect(t.scene().laptops).toHaveLength(1);
    t.go({ map: 'ops', x: 7, y: 12 });
    expect(t.scene().laptops).toHaveLength(1);
    t.go(PIXEL_DESK);
    expect(t.scene().laptops).toHaveLength(0);
  });
});
