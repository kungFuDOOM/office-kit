import { describe, expect, it, vi } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import { pickHangout } from '../src/live/breaks';
import { demoStatus } from '../src/live/demo';
import type { BotLive } from '../src/live/status';
import { TaskLedger } from '../src/live/tasks';
import { footRect, rectsOverlap } from '../src/sim/collision';
import { nextPassage, POP_TIME, TYPE_TIME } from '../src/sim/errand';
import { findLaptops, LAPTOP_RANGE } from '../src/sim/laptops';
import type { StorageLike } from '../src/state/progress';
import { idle, openOffice, statuses, working, world } from './liveSetup';

const NOON = Date.parse('2026-01-15T12:00:00Z');
const maps = Object.values(world.maps);
const homeMap = (id: string) => maps.find((map) => map.npcs.some((npc) => npc.id === id))!;
const deskOf = (id: string) => homeMap(id).npcs.find((npc) => npc.id === id)!;
const breakOf = (id: string) => {
  const all = maps.flatMap((map) => (map.hangouts ?? []).filter((spot) => spot.bot === id).map((spot) => ({ ...spot, map: map.id })));
  return pickHangout([...all.filter((spot) => spot.map === 'breakroom'), ...all.filter((spot) => spot.map !== 'breakroom')], NOON)!;
};
const withTask = (newTask: number): BotLive => ({ ...working(), newTask });

/** What a browser keeps between two visits. */
function browserStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

function office(storage: StorageLike | null = null) {
  const t = openOffice({ now: () => NOON, tasks: new TaskLedger(storage) });
  const status = (bots: Record<string, BotLive>) => t.game.applyStatus('live', statuses(bots));
  const visit = (map: string) => t.go(map, world.maps[map]!.spawn.x, world.maps[map]!.spawn.y);
  const here = (id: string) => t.game.getState().npcs.find((npc) => npc.id === id);
  const news = () => t.ui.toast!.mock.calls;
  return { ...t, status, visit, here, news };
}
/** On a break in the Break Room, with the desk in another room. */
const RESTING = STAFF_ORDER.find((id) => breakOf(id).map === 'breakroom')!;

describe('a new task', () => {
  it('keeps the name of the bot out of the way while it jumps up', () => {
    const t = office();
    t.game.start();
    t.status({ [RESTING]: idle() });
    const spot = breakOf(RESTING);
    t.go('breakroom', spot.x + 0.5, spot.y + 1.5);
    t.press('up');
    t.run(0.1);
    const name = t.scene().marker?.label;
    expect(name).toBeTruthy();
    t.status({ [RESTING]: withTask(5) });
    t.run(0.1);
    expect(t.here(RESTING)).toMatchObject({ errand: 'pop' });
    expect(t.scene().marker).toBeNull();
  });

  it('makes a bot on a break jump up, walk out of the door, and type at the desk', () => {
    const t = office();
    t.game.start();
    t.status({ [RESTING]: idle() });
    t.visit('breakroom');
    const spot = breakOf(RESTING);
    t.status({ [RESTING]: withTask(5) });
    t.run(0.1);
    expect(t.here(RESTING)).toMatchObject({ x: spot.x + 0.5, y: spot.y + 0.5, facing: 'down', errand: 'pop' });
    expect(t.scene().actors.find(({ id }) => id === RESTING)).toMatchObject({ overlay: 'startled', lift: expect.any(Number) });
    expect(t.scene().actors.find(({ id }) => id === RESTING)!.work).toBeUndefined();
    expect(t.news()).toEqual([]);
    t.run(POP_TIME);
    expect(t.here(RESTING)).toMatchObject({ errand: 'walk' });
    expect(t.scene().actors.find(({ id }) => id === RESTING)).toMatchObject({ overlay: 'hustle' });
    let last = t.here(RESTING)!;
    for (let i = 0; i < 1200; i++) {
      t.run(1 / 60);
      const now = t.here(RESTING);
      if (!now) break;
      // On foot, not in jumps.
      expect(Math.hypot(now.x - last.x, now.y - last.y)).toBeLessThan(0.12);
      last = now;
    }
    expect(t.here(RESTING)).toBeUndefined();
    const door = nextPassage(world.maps, 'breakroom', homeMap(RESTING).id)!;
    expect(Math.hypot(last.x - door.x - 0.5, last.y - door.y - 0.5)).toBeLessThan(0.2);
    // The player goes after them, and polls go on in the meantime.
    t.visit(homeMap(RESTING).id);
    let typed = false;
    for (let i = 0; i < 60; i++) {
      t.status({ [RESTING]: withTask(5) });
      t.run(0.5);
      typed ||= t.scene().actors.find(({ id }) => id === RESTING)?.work?.busy === true;
    }
    const desk = deskOf(RESTING);
    expect(typed).toBe(true);
    expect(t.here(RESTING)).toMatchObject({ x: desk.x + 0.5, y: desk.y + 0.5, errand: null });
    expect(t.scene().actors.find(({ id }) => id === RESTING)!.work).toEqual({ swarm: 0, busy: false });
  });

  it('brings everybody to their desk at the same time, from wherever they are', () => {
    const t = office();
    t.game.start();
    t.game.applyStatus('live', demoStatus('all-idle'));
    t.visit('lobby');
    t.status(Object.fromEntries(STAFF_ORDER.map((id, i) => [id, withTask(i + 1)])));
    t.run(75);
    for (const map of maps) {
      t.visit(map.id);
      expect(t.game.getState().npcs.map(({ id }) => id).sort()).toEqual(map.npcs.map(({ id }) => id).sort());
      for (const npc of t.game.getState().npcs) {
        expect(npc, npc.id).toMatchObject({ x: deskOf(npc.id).x + 0.5, y: deskOf(npc.id).y + 0.5, errand: null });
      }
    }
  });

  it('gets through, or around, with the player in front of the door', () => {
    const t = office();
    t.game.start();
    t.status({ [RESTING]: idle() });
    const door = nextPassage(world.maps, 'breakroom', homeMap(RESTING).id)!;
    t.go('breakroom', door.x, door.y);
    t.status({ [RESTING]: withTask(5) });
    t.run(60);
    t.visit(homeMap(RESTING).id);
    expect(t.here(RESTING)).toMatchObject({ x: deskOf(RESTING).x + 0.5, errand: null });
  });

  it('gets the same reaction from someone at the desk, every time, but not for a chat', () => {
    const t = office();
    t.game.start();
    t.visit('dev');
    t.status({ byte: working() });
    t.run(1);
    for (let i = 0; i < 4; i++) {
      t.status({ byte: working() });
      t.run(1);
      expect(t.here('byte')!.errand).toBeNull();
    }
    for (const id of [3, 4]) {
      t.status({ byte: withTask(id) });
      t.run(0.1);
      expect(t.here('byte')!.errand).toBe('pop');
      t.run(POP_TIME + 0.1);
      expect(t.scene().actors.find((actor) => actor.id === 'byte')!.work).toEqual({ swarm: 0, busy: true });
      // The number stays in the status for half an hour, along with any number of chats.
      for (let i = 0; i < 10; i++) {
        t.status({ byte: withTask(id) });
        t.run(1);
        expect(t.here('byte')!.errand).toBeNull();
      }
      expect(t.here('byte')).toMatchObject({ x: deskOf('byte').x + 0.5, y: deskOf('byte').y + 0.5 });
    }
  });

  it('starts over with the surprise when another one arrives on the way', () => {
    const t = office();
    t.game.start();
    t.status({ [RESTING]: idle() });
    t.visit('breakroom');
    t.status({ [RESTING]: withTask(5) });
    t.run(POP_TIME + 0.6);
    expect(t.here(RESTING)!.errand).toBe('walk');
    t.status({ [RESTING]: withTask(6) });
    t.run(0.1);
    expect(t.here(RESTING)!.errand).toBe('pop');
  });

  it('waits until a chat or an open window is over', () => {
    const t = office();
    t.game.start();
    t.visit('dev');
    t.status({ byte: working() });
    t.press('KeyM');
    t.status({ byte: withTask(5) });
    t.run(5);
    expect(t.here('byte')!.errand).toBeNull();
    t.press('Escape');
    t.run(0.1);
    expect(t.here('byte')!.errand).toBe('pop');
  });

  it('is forgotten when the bot goes on a break after all', () => {
    const t = office();
    t.game.start();
    t.status({ [RESTING]: idle() });
    t.visit('breakroom');
    t.status({ [RESTING]: withTask(5) });
    t.run(POP_TIME + 1);
    t.status({ [RESTING]: idle() });
    t.run(0.1);
    expect(t.here(RESTING)).toMatchObject({ x: breakOf(RESTING).x + 0.5, errand: null, activity: { mode: 'slacking' } });
    t.status({ [RESTING]: { ...idle(), newTask: 9 } });
    t.run(0.1);
    expect(t.here(RESTING)!.errand).toBeNull();
  });
});

describe('news from out of sight', () => {
  it('names the bot and the room, once', () => {
    const t = office();
    t.game.start();
    t.status({ [RESTING]: idle(), cleo: working() });
    t.visit('dev');
    t.status({ cleo: withTask(5) });
    t.run(3);
    t.status({ cleo: withTask(5) });
    t.run(3);
    expect(t.news()).toEqual([['! Cleo got a new task', 'Server Room', 5000]]);
  });

  it('also covers somebody in the same room but outside of the picture', () => {
    const t = office();
    t.shows.mockReturnValue(false);
    t.game.start();
    t.visit('dev');
    t.status({ byte: working() });
    t.status({ byte: withTask(5) });
    t.run(0.1);
    expect(t.news()).toEqual([['! Byte got a new task', 'Dev Floor', 5000]]);
    expect(t.here('byte')!.errand).toBe('pop');
  });

  it('fits a whole crowd into one line', () => {
    const t = office();
    t.game.start();
    t.game.applyStatus('live', demoStatus('all-working'));
    const crowd = (ids: string[], task: number) => {
      t.status(Object.fromEntries(ids.map((id) => [id, withTask(task)])));
      t.run(0.1);
      return t.news().at(-1);
    };
    expect(crowd(['cleo', 'dot'], 1)).toEqual(['! Cleo and Dot got a new task', 'Server Room', 5000]);
    expect(crowd(['ada', 'cleo', 'dot', 'uma', 'hal'], 2)).toEqual(['! Uma, Ada, Cleo and 2 more got a new task', 'Around the office', 5000]);
  });
});

describe('coming back after a reload', () => {
  it('shows a reaction nobody saw, from the break to the desk, and only once', () => {
    const storage = browserStorage();
    const before = office(storage);
    before.game.start();
    before.status({ [RESTING]: idle() });

    // The phone threw the page away, and the task came in the meantime.
    const after = office(storage);
    after.status({ [RESTING]: withTask(5) });
    after.run(3);
    after.status({ [RESTING]: withTask(5) });
    expect(after.news()).toEqual([]);
    expect(after.game.startIn('breakroom')).toBe(true);
    after.game.start();
    after.run(0.1);
    expect(after.here(RESTING)).toMatchObject({ x: breakOf(RESTING).x + 0.5, errand: 'pop' });

    const again = office(storage);
    again.status({ [RESTING]: withTask(5) });
    again.game.startIn(homeMap(RESTING).id);
    again.game.start();
    again.run(1);
    expect(again.here(RESTING)).toMatchObject({ x: deskOf(RESTING).x + 0.5, errand: null });
    expect(again.news()).toEqual([]);
  });

  it('leaves someone at the desk who was there before', () => {
    const storage = browserStorage();
    const before = office(storage);
    before.game.start();
    before.status({ byte: working() });
    const after = office(storage);
    after.status({ byte: withTask(5) });
    after.game.startIn('dev');
    after.game.start();
    after.run(0.1);
    expect(after.here('byte')).toMatchObject({ x: deskOf('byte').x + 0.5, errand: 'pop' });
  });

  it('copes with storage that is broken, blocked or used by another tab', () => {
    const storage = browserStorage();
    for (const junk of ['{', 'null', '[]', '{"shown":5,"desk":{}}', '{"shown":{"byte":"x"},"desk":[5]}']) {
      storage.setItem('office.tasks.v1', junk);
      expect(new TaskLedger(storage).isNew('byte', 1)).toBe(true);
    }
    const [one, two] = [new TaskLedger(storage), new TaskLedger(storage)];
    one.markShown('byte', 7);
    expect([two.isNew('byte', 7), two.isNew('byte', 8), two.isNew('cleo', 7)]).toEqual([false, true, true]);
    const blocked = new TaskLedger({ getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem: () => undefined });
    blocked.markShown('byte', 7);
    expect([blocked.isNew('byte', 7), blocked.isNew('byte', 8)]).toEqual([false, true]);
  });
});

describe('the preview', () => {
  it('works by name, without a status, a server or a trace', () => {
    const storage = browserStorage();
    const sendWhip = vi.fn();
    const t = openOffice({ now: () => NOON, tasks: new TaskLedger(storage), sendWhip });
    expect(t.game.previewTask('B.Y.T.E.')).toBe(true);
    expect(t.game.previewTask('byte')).toBe(false);
    for (const nobody of ['', '...', 'bob']) expect(t.game.previewTask(nobody)).toBe(false);
    t.game.startIn('dev');
    t.game.start();
    t.run(0.1);
    expect(t.bot('byte').errand).toBe('pop');
    t.run(POP_TIME + 0.2);
    expect(t.bot('byte').errand).toBe('type');
    expect(t.scene().actors.find(({ id }) => id === 'byte')!.work).toEqual({ swarm: 0, busy: true });
    t.run(TYPE_TIME + 0.1);
    expect(t.bot('byte')).toMatchObject({ errand: null, live: null });
    expect(t.game.previewTask('byte')).toBe(true);
    expect(storage.data.size).toBe(0);
    expect(sendWhip).not.toHaveBeenCalled();
  });

  it('sends someone on a break back there in the end, whatever the polls say', () => {
    const t = office();
    t.game.start();
    t.status({ [RESTING]: idle() });
    t.visit('breakroom');
    expect(t.game.previewTask(RESTING)).toBe(true);
    let away = 0;
    for (let i = 0; i < 120; i++) {
      t.status({ [RESTING]: idle() });
      t.run(0.5);
      if (!t.here(RESTING)) away += 1;
    }
    expect(away).toBeGreaterThan(20);
    expect(t.here(RESTING)).toMatchObject({ x: breakOf(RESTING).x + 0.5, errand: null, live: { status: 'idle' } });
  });
});

describe('the way to the desk', () => {
  it('leads from every room to every other one, through free tiles in front of the doors', () => {
    for (const from of maps) {
      expect(nextPassage(world.maps, from.id, from.id)).toBeNull();
      for (const to of maps.filter((map) => map !== from)) {
        let at = from.id;
        for (let i = 0; i < 5 && at !== to.id; i++) at = nextPassage(world.maps, at, to.id)!.to;
        expect(at).toBe(to.id);
      }
    }
  });

  it('ends at a laptop within reach, for all 35', () => {
    for (const id of STAFF_ORDER) {
      const { x, y } = deskOf(id);
      const spot = findLaptops(homeMap(id)).find(({ botId }) => botId === id)!;
      const { desk } = spot;
      const away = Math.hypot(Math.max(desk.x - x - 0.5, 0, x + 0.5 - desk.x - desk.w), Math.max(desk.y - y - 0.5, 0, y + 0.5 - desk.y - desk.h));
      expect(away, id).toBeLessThanOrEqual(LAPTOP_RANGE);
      expect(rectsOverlap(footRect(x + 0.5, y + 0.5), desk), id).toBe(false);
    }
  });
});
