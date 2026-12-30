import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import type { LinksClient } from '../src/links/client';
import { Floors, floorTitle } from '../src/links/floors';
import type { FloorBot } from '../src/links/types';
import { floorId, floorSprite, floorStatus, floorWorld } from '../src/links/world';
import { reachableTiles, validateWorld } from '../src/world/validate';
import { ELEVATOR_SPOT, elevatorObject } from '../src/world/elevator';
import { LaptopView, type SharedLaptop } from '../src/ui/laptop';
import { FakeNode, installFakeDom } from './fakeDom';
import { openOffice } from './liveSetup';
import { emptyWorld, world } from './office';

const bot = (index: number, extra: Partial<FloorBot> = {}): FloorBot => ({
  id: `remote-${index}`,
  name: `Remote ${index}`,
  role: 'Visitor',
  sprite: '',
  status: 'working',
  swarm_level: 0,
  updated_at: new Date().toISOString(),
  ...extra,
});

describe('the elevator', () => {
  it('sits on the back wall of the lobby, in front of a free tile', () => {
    const lobby = world.maps.lobby!;
    expect(elevatorObject(lobby, world.tiles)).toMatchObject({ id: 'elevator' });
    expect(reachableTiles(world, 'lobby', lobby.spawn).has(`${ELEVATOR_SPOT.x},${ELEVATOR_SPOT.y}`)).toBe(true);
    for (const map of Object.values(world.maps)) {
      if (map.id !== 'lobby') expect(elevatorObject(map, world.tiles), map.id).toBeNull();
    }
  });

  it('opens the floor picker with E, and Escape closes it', () => {
    const onElevator = vi.fn();
    const t = openOffice({ onElevator });
    t.game.start();
    t.go('lobby', ELEVATOR_SPOT.x, ELEVATOR_SPOT.y);
    expect(t.game.getState().nearby).toMatchObject({ id: 'elevator' });
    t.press('KeyE');
    expect(onElevator).toHaveBeenCalledTimes(1);
    expect(t.game.getState().mode).toBe('links');
    t.press('Escape');
    expect(t.game.getState().mode).toBe('play');
    expect(t.ui.closeLinks).toHaveBeenCalled();
  });

  it('is not there in an office without a floor picker', () => {
    const t = openOffice();
    t.game.start();
    t.go('lobby', ELEVATOR_SPOT.x, ELEVATOR_SPOT.y);
    expect(t.game.getState().nearby).toBeNull();
    expect(t.scene().elevator).toBeNull();
  });
});

describe('another office as a floor', () => {
  it('seats a full team in a world that passes every check', () => {
    const team = Array.from({ length: 30 }, (_, i) => bot(i));
    const floor = floorWorld(emptyWorld, 'Pixel Lab', team);
    expect(Object.values(floor.maps).flatMap((map) => map.npcs)).toHaveLength(30);
    expect(validateWorld(floor).filter((problem) => !problem.includes('npc'))).toEqual([]);
  });

  it('never borrows a local name or id', () => {
    const floor = floorWorld(emptyWorld, 'Pixel Lab', [bot(0, { id: STAFF_ORDER[0]!, name: 'Somebody Else' })]);
    const [npc] = Object.values(floor.maps).flatMap((map) => map.npcs);
    expect(npc).toMatchObject({ id: floorId(0), name: 'Somebody Else' });
    expect(STAFF_ORDER).not.toContain(npc!.id);
  });

  it('uses a sprite this office has, and else one of six workers by place', () => {
    expect(floorSprite(emptyWorld, 'worker-09', 0)).toBe('worker-09');
    expect(floorSprite(emptyWorld, 'custom-robot', 0)).toBe('worker-01');
    expect(floorSprite(emptyWorld, 'owner', 7)).toBe('worker-02');
    expect(floorSprite(emptyWorld, 'constructor', 5)).toBe('worker-06');
  });

  it('can be walked and read, but not whipped', () => {
    const team = [bot(0, { status: 'idle' })];
    const floor = floorWorld(emptyWorld, 'Pixel Lab', team);
    const t = openOffice({ remote: { officeName: 'Pixel Lab', shareLevel: 'status', laptop: () => ({}) as SharedLaptop } }, floor);
    t.game.applyStatus('local', floorStatus(team));
    t.game.start();
    const room = Object.values(floor.maps).find((map) => map.hangouts!.length > 0 && map.id === 'breakroom')!;
    const [spot] = room.hangouts!;
    t.go(room.id, spot!.x + 0.5, spot!.y + 1.5);
    t.press('KeyF');
    t.run(1);
    expect(t.game.getState().whip).toMatchObject({ cracks: 0, target: null });
    expect(t.sound.crack).not.toHaveBeenCalled();
  });

  it('has a plain title', () => {
    const view = { officeName: 'Studio North', shareLevel: 'status' as const, accessLevel: 'read_only' as const, bots: [] };
    expect(floorTitle(view, { kind: 'visit', id: 1 }, null)).toBe('Visiting: Studio North - Read only (Status only)');
    expect(floorTitle(view, { kind: 'guest', id: 1 }, 3)).toBe('Floor 3: Guest - Studio North');
  });
});

describe('switching floors', () => {
  afterEach(() => vi.useRealTimers());

  function setup() {
    const home = openOffice({ onElevator: () => {} });
    home.game.start();
    let answer: unknown = {
      ok: true,
      value: { officeName: 'Pixel Lab', shareLevel: 'status', accessLevel: 'full', bots: [bot(0)] },
    };
    const client = { floor: vi.fn(async () => answer), tasks: vi.fn(), shotUrl: vi.fn() };
    const deps = { show: vi.fn(), bar: vi.fn(), toast: vi.fn() };
    const floors = new Floors({
      ...deps,
      home: home.game,
      client: client as unknown as LinksClient,
      empty: emptyWorld,
      makeGame: (data, remote) => openOffice({ onElevator: () => {}, remote }, data).game,
    });
    return { home, floors, deps, answer: (next: unknown) => (answer = next) };
  }

  it('goes up beside the elevator and comes back down', async () => {
    vi.useFakeTimers();
    const t = setup();
    expect(await t.floors.go({ kind: 'guest', id: 4 }, 2)).toBe(true);
    expect(t.floors.game).not.toBe(t.home.game);
    expect(t.floors.game.getState()).toMatchObject({ map: 'lobby', player: { tileX: ELEVATOR_SPOT.x, tileY: ELEVATOR_SPOT.y } });
    expect(t.deps.bar).toHaveBeenLastCalledWith('Floor 2: Guest - Pixel Lab');
    t.floors.home();
    expect(t.floors.game).toBe(t.home.game);
    expect(t.deps.bar).toHaveBeenLastCalledWith(null);
    expect(t.deps.show).toHaveBeenLastCalledWith(null);
  });

  it('returns to Floor 1 once a floor is gone', async () => {
    vi.useFakeTimers();
    const t = setup();
    await t.floors.go({ kind: 'guest', id: 4 }, 2);
    t.answer({ ok: false, status: 0, message: 'offline' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.floors.current).toEqual({ kind: 'guest', id: 4 });
    t.answer({ ok: false, status: 404, message: 'That floor is not there any more.' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.floors.current).toBeNull();
    expect(t.deps.toast).toHaveBeenCalledWith('That floor is not there any more.');
  });
});

describe('a laptop of another office', () => {
  afterEach(() => vi.unstubAllGlobals());

  async function open(shared: Partial<SharedLaptop>) {
    installFakeDom();
    const root = new FakeNode('div');
    const loadHistory = vi.fn();
    const loadActivity = vi.fn();
    const view = new LaptopView(root as unknown as HTMLElement, () => {}, loadActivity, loadHistory);
    view.open({
      id: floorId(0),
      name: 'Remote',
      role: 'Visitor',
      portrait: '',
      shared: { officeName: 'Pixel Lab', level: 'status', load: async () => [], shotUrl: (id) => `/shot/${id}`, ...shared },
    });
    await new Promise((done) => setTimeout(done));
    expect(loadHistory).not.toHaveBeenCalled();
    expect(loadActivity).not.toHaveBeenCalled();
    return root.byClass('laptop-scroll')[0]!;
  }

  const task = {
    id: 1, project: null, summary: 'Draw the map', state: 'done' as const, started_at: new Date().toISOString(), finished_at: null,
    updates: [], shots: [],
  };

  it('says that only desk status is shared, without asking for history', async () => {
    const load = vi.fn();
    const screen = await open({ load });
    expect(screen.textContent).toContain('Only desk status is shared');
    expect(load).not.toHaveBeenCalled();
  });

  it('shows titles, and screenshots through this office', async () => {
    expect((await open({ level: 'titles', load: async () => [task] })).textContent).toContain('Draw the map');
    const full = await open({ level: 'full_laptops', load: async () => [{ ...task, shots: [{ id: 7, mime: 'image/png' }] }] });
    expect(full.byClass('history-shot')[0]!.src).toBe('/shot/7');
  });
});
