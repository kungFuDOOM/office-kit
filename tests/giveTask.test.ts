import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOT_SET_UP, type SendResult, type TaskList } from '../src/live/ownerTasks';
import type { SharedLaptop } from '../src/ui/laptop';
import { floorId, floorStatus, floorWorld } from '../src/links/world';
import type { FloorBot } from '../src/links/types';
import { findLaptops } from '../src/sim/laptops';
import type { WorldData } from '../src/types';
import { idle, openOffice, statuses } from './liveSetup';
import { emptyWorld, world } from './office';

const homeOf = (data: WorldData, id: string) => {
  const map = Object.values(data.maps).find((room) => room.npcs.some((npc) => npc.id === id))!;
  return { map, npc: map.npcs.find((npc) => npc.id === id)! };
};

interface Setup {
  result?: SendResult;
  owner?: boolean;
  data?: WorldData;
  list?: TaskList;
}

/** Stands in front of Ada and starts a chat. */
function chat({ result = { ok: true, delivered: true }, owner = true, data = world, list = { linked: true, tasks: [] } }: Setup = {}) {
  const sendTask = vi.fn(async () => result);
  const loadTasks = vi.fn(async () => list);
  const t = openOffice({ sendTask, loadTasks }, data);
  t.game.setOwner(owner);
  t.game.start();
  const { map, npc } = homeOf(data, 'ada');
  t.go(map.id, npc.x + 0.5, npc.y + 2.2);
  t.press('KeyE');
  expect(t.game.getState().mode).toBe('dialogue');
  const overlay = () => t.scene().actors.find((actor) => actor.id === 'ada')!.overlay;
  return { ...t, sendTask, loadTasks, overlay };
}

/** Walks up to Ada's desk and opens the laptop. */
function laptop(t: ReturnType<typeof chat>) {
  t.press('Escape');
  const { map } = homeOf(world, 'ada');
  const { desk } = findLaptops(map).find((spot) => spot.botId === 'ada')!;
  t.go(map.id, desk.x + desk.w / 2, desk.y + desk.h + 0.5);
  t.press('KeyL');
  expect(t.ui.openLaptop!.mock.lastCall![0]).toMatchObject({ id: 'ada' });
  return t.ui.openLaptop!.mock.lastCall![0];
}

/** The office with Ada marked as belonging to the given office. */
const adaFrom = (office: string): WorldData => ({
  ...world,
  maps: Object.fromEntries(Object.entries(world.maps).map(([id, map]) => [
    id,
    { ...map, npcs: map.npcs.map((npc) => (npc.id === 'ada' ? { ...npc, office } : npc)) },
  ])),
});

afterEach(() => vi.unstubAllGlobals());

describe('giving a task', () => {
  it('is not offered to a visitor', () => {
    const t = chat({ owner: false });
    expect(t.ui.showDialogue!.mock.lastCall![0]).not.toHaveProperty('canGiveTask');
    t.press('KeyT');
    t.game.giveTask();
    expect(t.game.getState().mode).toBe('dialogue');
    expect(t.ui.openTaskBox).not.toHaveBeenCalled();
    expect(laptop(t)).not.toHaveProperty('showTasks');
  });

  it('opens the box with T, and cancels with Escape', () => {
    const t = chat();
    expect(t.ui.showDialogue!.mock.lastCall![0]).toMatchObject({ canGiveTask: true });
    t.press('KeyT');
    expect(t.game.getState().mode).toBe('task');
    expect(t.ui.openTaskBox).toHaveBeenCalledWith('Ada');
    t.press('Escape');
    expect(t.game.getState().mode).toBe('play');
    expect(t.sendTask).not.toHaveBeenCalled();
  });

  it('closes the box when the owner is locked out, or leaves the floor', () => {
    for (const leave of [(t: ReturnType<typeof chat>) => t.game.setOwner(false), (t: ReturnType<typeof chat>) => t.game.suspend()]) {
      const t = chat();
      t.game.giveTask();
      leave(t);
      expect(t.game.getState().mode).toBe('play');
      expect(t.ui.closeTaskBox).toHaveBeenCalled();
    }
  });

  it('sends, says so and shows the "!" for a few seconds', async () => {
    const t = chat();
    t.game.giveTask();
    expect(await t.game.sendTask('Check the backups')).toBeNull();
    expect(t.sendTask).toHaveBeenCalledWith('ada', 'Check the backups');
    expect(t.game.getState().mode).toBe('play');
    expect(t.ui.toast).toHaveBeenLastCalledWith('Sent to Ada', undefined, undefined, true);
    t.run(1);
    expect(t.overlay()).toBe('startled');
    t.run(4);
    expect(t.overlay()).not.toBe('startled');
  });

  it('says when it was only saved', async () => {
    const t = chat({ result: { ok: true, delivered: false } });
    t.game.giveTask();
    await t.game.sendTask('Check the backups');
    expect(t.ui.toast!.mock.lastCall![0]).toBe('Saved, but not delivered to Ada');
    t.run(0.1);
    expect(t.overlay()).not.toBe('startled');
  });

  it('keeps the box open when sending fails', async () => {
    const t = chat({ result: { ok: false, message: 'No luck.' } });
    t.game.giveTask();
    expect(await t.game.sendTask('Check the backups')).toBe('No luck.');
    expect(t.game.getState().mode).toBe('task');
    expect(t.ui.closeTaskBox).not.toHaveBeenCalled();
  });

  it('says in the box when the task link is not set up', async () => {
    const t = chat({ list: { linked: false, tasks: [] } });
    t.game.giveTask();
    await Promise.resolve();
    expect(t.ui.blockTaskBox).toHaveBeenCalledWith(NOT_SET_UP);
  });
});

describe('whose coworker it is', () => {
  it("never offers a task for another office's coworker, even to the owner", () => {
    const t = chat({ data: adaFrom('link:1') });
    expect(t.ui.showDialogue!.mock.lastCall![0]).not.toHaveProperty('canGiveTask');
    t.press('KeyT');
    t.game.giveTask();
    expect(t.game.getState().mode).toBe('dialogue');
    expect(laptop(t)).not.toHaveProperty('showTasks');
  });

  it("offers it on the office's own coworker, and lists the tasks on the laptop", () => {
    const t = chat();
    expect(t.game.getState().npcs.every((npc) => npc.office === 'own')).toBe(true);
    expect(laptop(t)).toMatchObject({ showTasks: true });
  });

  it('still offers it for an own coworker who is in another room', () => {
    const t = chat();
    t.press('Escape');
    t.game.applyStatus('live', statuses({ ada: idle() }));
    const spot = world.maps.breakroom!.hangouts!.find((hangout) => hangout.bot === 'ada')!;
    t.go('breakroom', spot.x + 0.5, spot.y + 1.5);
    t.press('KeyE');
    expect(t.ui.showDialogue!.mock.lastCall![0]).toMatchObject({ name: 'Ada', canGiveTask: true });
  });

  it("keeps a friend's bot with the same id apart, with chat and laptop working", () => {
    const friend: FloorBot = { id: 'ada', name: 'Other Ada', role: 'Visitor', sprite: '', status: 'working', swarm_level: 0, updated_at: null };
    const floor = floorWorld(emptyWorld, [friend], { office: 'guest:7', kind: 'guest', narrow: false, title: 'Floor 2', subtitle: 'Guest team' });
    const id = floorId('guest:7', 'ada');
    expect(id).toBe('guest:7:ada');
    const shared = {} as SharedLaptop;
    const ids: string[] = [];
    const t = openOffice({
      sendTask: vi.fn(),
      remote: { officeName: 'Pixel Lab', shareLevel: 'status', laptop: (botId) => (ids.push(botId), shared) },
    }, floor);
    // Even if this floor were told about the owner.
    t.game.setOwner(true);
    t.game.applyStatus('local', floorStatus([friend], 'guest:7'));
    t.game.start();
    const [npc] = floor.maps.floor!.npcs;
    t.go('floor', npc!.x + 0.5, npc!.y + 2.2);
    expect(t.game.getState().npcs).toMatchObject([{ id, office: 'guest:7', live: { status: 'working' } }]);
    t.press('KeyE');
    expect(t.ui.showDialogue!.mock.lastCall![0]).toMatchObject({ name: 'Other Ada' });
    expect(t.ui.showDialogue!.mock.lastCall![0]).not.toHaveProperty('canGiveTask');
    t.press('Escape');
    const { desk } = findLaptops(floor.maps.floor!)[0]!;
    t.go('floor', desk.x + desk.w / 2, desk.y + desk.h + 0.5);
    t.press('KeyL');
    expect(ids).toEqual([id]);
    expect(t.ui.openLaptop!.mock.lastCall![0]).toMatchObject({ id, shared });
    expect(t.ui.openLaptop!.mock.lastCall![0]).not.toHaveProperty('showTasks');
  });
});
