import { afterEach, describe, expect, it, vi } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import type { LinksClient } from '../src/links/client';
import { Floors, floorTitle } from '../src/links/floors';
import type { FloorBot } from '../src/links/types';
import { FLOOR_MAP, floorId, floorSprite, floorStatus, floorWorld, type FloorLayout } from '../src/links/world';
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

const layout = (extra: Partial<FloorLayout> = {}): FloorLayout => ({
  office: 'guest:1',
  kind: 'guest',
  narrow: false,
  title: 'Floor 2: Pixel Lab',
  subtitle: 'Guest team from Pixel Lab',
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
  it('seats every team size at desks of one room, all in reach on foot', () => {
    for (const [narrow, squat] of [[false, false], [true, false], [true, true]]) {
      for (const kind of ['guest', 'visit'] as const) {
        for (let size = 0; size <= 30; size++) {
          const team = Array.from({ length: size }, (_, i) => bot(i));
          const floor = floorWorld(emptyWorld, team, layout({ narrow, squat, kind }));
          const where = `${kind} ${size} ${narrow ? (squat ? 'squat' : 'narrow') : 'wide'}`;
          expect(Object.keys(floor.maps), where).toEqual([FLOOR_MAP]);
          const map = floor.maps[FLOOR_MAP]!;
          expect(map.npcs, where).toHaveLength(size);
          expect(validateWorld(floor), where).toEqual([]);
          const { arrival } = map.linked!;
          const open = reachableTiles(floor, FLOOR_MAP, map.spawn);
          expect(open.has(`${Math.floor(arrival.x)},${Math.floor(arrival.y)}`), where).toBe(true);
          // Everybody can be walked up to, from the aisle right in front of their desk.
          for (const npc of map.npcs) expect(open.has(`${npc.x},${npc.y + 2}`), `${where} ${npc.id}`).toBe(true);
        }
      }
    }
  });

  it('puts six bots in full rows that sit in the middle', () => {
    for (const [narrow, perRow] of [[false, 3], [true, 2]] as const) {
      const map = floorWorld(emptyWorld, Array.from({ length: 6 }, (_, i) => bot(i)), layout({ narrow })).maps[FLOOR_MAP]!;
      const rows = [...new Set(map.npcs.map((npc) => npc.y))].map((y) => map.npcs.filter((npc) => npc.y === y));
      expect(rows.map((row) => row.length)).toEqual(Array.from({ length: 6 / perRow }, () => perRow));
      for (const row of rows) expect((row[0]!.x + row.at(-1)!.x + 1) / 2).toBe(map.width / 2);
    }
  });

  it('seats six in two rows of three where a tall screen is short', () => {
    const team = Array.from({ length: 6 }, (_, i) => bot(i));
    const map = floorWorld(emptyWorld, team, layout({ narrow: true, squat: true })).maps[FLOOR_MAP]!;
    expect(new Set(map.npcs.map((npc) => npc.x)).size).toBe(3);
    expect(new Set(map.npcs.map((npc) => npc.y)).size).toBe(2);
    expect((map.npcs[0]!.x + map.npcs[2]!.x + 1) / 2).toBe(map.width / 2);
    // A wide screen is laid out the same whatever its height.
    expect(floorWorld(emptyWorld, team, layout({ squat: true })).maps[FLOOR_MAP]!.width).toBe(
      floorWorld(emptyWorld, team, layout()).maps[FLOOR_MAP]!.width,
    );
  });

  it('centers a last row that is not full', () => {
    const map = floorWorld(emptyWorld, Array.from({ length: 5 }, (_, i) => bot(i)), layout()).maps[FLOOR_MAP]!;
    const last = map.npcs.slice(3);
    expect((last[0]!.x + last[1]!.x + 1) / 2).toBe(map.width / 2);
  });

  it('keeps the desks close together, three side by side on a tall screen', () => {
    const team = Array.from({ length: 12 }, (_, i) => bot(i));
    const npcs = (narrow: boolean) => floorWorld(emptyWorld, team, layout({ narrow })).maps[FLOOR_MAP]!.npcs;
    const span = (values: number[]) => Math.max(...values) - Math.min(...values);
    expect(new Set(npcs(true).map((npc) => npc.x)).size).toBe(3);
    expect(span(npcs(true).map((npc) => npc.y))).toBeLessThanOrEqual(9);
    expect(new Set(npcs(false).map((npc) => npc.x)).size).toBe(6);
    expect(span(npcs(false).map((npc) => npc.y))).toBeLessThanOrEqual(3);
  });

  it('looks unlike the home lobby, and a visit unlike a guest floor', () => {
    const ground = (kind: 'guest' | 'visit') => floorWorld(emptyWorld, [bot(0)], layout({ kind })).maps[FLOOR_MAP]!.legend['.'];
    expect(new Set([ground('guest'), ground('visit'), world.maps.lobby!.legend['.']]).size).toBe(3);
  });

  it('never borrows a local name or id', () => {
    const floor = floorWorld(emptyWorld, [bot(0, { id: STAFF_ORDER[0]!, name: 'Somebody Else' })], layout());
    const [npc] = Object.values(floor.maps).flatMap((map) => map.npcs);
    expect(npc).toMatchObject({ id: floorId('guest:1', STAFF_ORDER[0]!), office: 'guest:1', name: 'Somebody Else' });
    expect(STAFF_ORDER).not.toContain(npc!.id);
  });

  it('uses a sprite this office has, and else one of six workers by place', () => {
    expect(floorSprite(emptyWorld, 'worker-09', 0)).toBe('worker-09');
    expect(floorSprite(emptyWorld, 'custom-robot', 0)).toBe('worker-01');
    expect(floorSprite(emptyWorld, 'owner', 7)).toBe('worker-02');
    expect(floorSprite(emptyWorld, 'constructor', 5)).toBe('worker-06');
  });

  it('shows everybody at a desk with their status, and can be read but not whipped', () => {
    const team = [bot(0), bot(1, { status: 'idle' })];
    const floor = floorWorld(emptyWorld, team, layout());
    const t = openOffice({ remote: { officeName: 'Pixel Lab', shareLevel: 'status', laptop: () => ({}) as SharedLaptop } }, floor);
    t.game.applyStatus('local', floorStatus(team, 'guest:1'));
    t.game.start();
    const [first] = floor.maps[FLOOR_MAP]!.npcs;
    t.go(FLOOR_MAP, first!.x, first!.y + 2);
    t.run(20);
    expect(t.scene().actors.map((actor) => actor.plate)).toEqual([
      { name: 'Remote 0', working: true, swarm: 0 },
      { name: 'Remote 1', working: false, swarm: 0 },
    ]);
    expect(t.scene().actors[0]!.work).toBeTruthy();
    expect(t.scene().actors[1]!.work).toBeFalsy();
    // Nobody is made up to be slacking.
    expect(t.game.getState().npcs.map((npc) => npc.activity.slack)).toEqual([null, null]);
    expect(t.ui.showBanner).not.toHaveBeenCalled();
    t.press('KeyF');
    t.run(1);
    expect(t.game.getState().whip).toMatchObject({ cracks: 0, target: null });
    expect(t.sound.crack).not.toHaveBeenCalled();
  });

  it('has a plain title', () => {
    const view = { officeName: 'Studio North', shareLevel: 'status' as const, accessLevel: 'read_only' as const, bots: [] };
    expect(floorTitle(view, { kind: 'visit', id: 1 }, null)).toBe('Visiting: Studio North - Read only (Status only)');
    expect(floorTitle(view, { kind: 'guest', id: 1 }, 3)).toBe('Floor 3: Guest - Studio North');
    expect(floorTitle(view, { kind: 'guest', id: 1 }, 3, 'Night Shift')).toBe('Floor 3: Night Shift');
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
      narrow: () => tall,
    });
    let tall = false;
    const turn = (next: boolean) => (tall = next);
    return { turn, home, floors, deps, answer: (next: unknown) => (answer = next) };
  }

  it('lands beside the desks, and comes back down', async () => {
    vi.useFakeTimers();
    const t = setup();
    expect(await t.floors.go({ kind: 'guest', id: 4 }, 2, 'Night Shift')).toBe(true);
    expect(t.floors.game).not.toBe(t.home.game);
    const { map, player, npcs } = t.floors.game.getState();
    expect(map).toBe(FLOOR_MAP);
    expect(npcs).toHaveLength(1);
    expect(Math.hypot(player.x - npcs[0]!.x, player.y - npcs[0]!.y)).toBeLessThan(3);
    // Near, but not so near that a speech bubble covers the desks on arrival.
    expect(t.floors.game.getState().nearby).toBeNull();
    expect(t.deps.bar).toHaveBeenLastCalledWith('Floor 2: Night Shift');
    t.floors.home();
    expect(t.floors.game).toBe(t.home.game);
    expect(t.deps.bar).toHaveBeenLastCalledWith(null);
    expect(t.deps.show).toHaveBeenLastCalledWith(null);
  });

  it('steps in exactly where the floor says, with nobody in reach of a full team', async () => {
    vi.useFakeTimers();
    for (const size of [1, 4, 6, 8, 12, 30]) {
      const t = setup();
      const bots = Array.from({ length: size }, (_, i) => bot(i));
      t.answer({ ok: true, value: { officeName: 'Pixel Lab', shareLevel: 'status', accessLevel: 'full', bots } });
      await t.floors.go({ kind: 'guest', id: 4 }, 2);
      const { player, nearby } = t.floors.game.getState();
      expect(player.y, `${size}`).toBeCloseTo(6.05);
      expect(nearby, `${size}`).toBeNull();
      t.floors.home();
    }
  });

  it('lays the floor out again when the screen is turned', async () => {
    vi.useFakeTimers();
    const t = setup();
    await t.floors.go({ kind: 'guest', id: 4 }, 2);
    const wide = t.floors.game;
    t.turn(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.floors.game).not.toBe(wide);
    expect(t.floors.game.getState()).toMatchObject({ map: FLOOR_MAP, mode: 'play', player: { y: 6.05 } });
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
      id: floorId('link:1', 'remote-0'),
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
