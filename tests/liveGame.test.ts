import { describe, expect, it, vi } from 'vitest';
import { STAFF_ORDER, staffInfo } from '../src/content/staff';
import { demoStatus, parseStatusMode, STATUS_MODES } from '../src/live/demo';
import { HUSTLE_TIME, STARTLED_TIME } from '../src/sim/activity';
import { breakRoomOnly, idle, openOffice, statuses, working, world } from './liveSetup';

const homeOf = (id: string): string => Object.values(world.maps).find((map) => map.npcs.some((npc) => npc.id === id))!.id;
const deskOf = (id: string) => world.maps[homeOf(id)]!.npcs.find((npc) => npc.id === id)!;
const spotOf = (id: string) => world.maps.breakroom!.hangouts!.find((spot) => spot.bot === id)!;

/** Stands in front of a desk, close enough for the whip and a chat. */
function visitDesk(t: ReturnType<typeof openOffice>, id: string): void {
  const { x, y } = deskOf(id);
  t.go(homeOf(id), x + 0.5, y + 2.2);
}

describe('without live status', () => {
  it('keeps everyone at home and says nothing about it', () => {
    const t = openOffice();
    t.game.start();
    expect(t.game.getState().live).toBeNull();
    expect(t.peopleIn('breakroom')).toEqual([]);
    for (const map of Object.values(world.maps)) {
      expect(t.peopleIn(map.id)).toEqual(map.npcs.map((npc) => npc.id).sort());
    }
    t.press('KeyM');
    const [entries] = t.ui.openDirectory!.mock.lastCall!;
    expect(entries).toHaveLength(30);
    expect(entries.some((entry: object) => 'live' in entry)).toBe(false);
  });

  it('still annoys a busy coworker, and calls nobody', () => {
    const sendWhip = vi.fn();
    const t = openOffice({ sendWhip });
    t.game.start();
    visitDesk(t, 'chip');
    t.press('KeyF');
    t.run(0.3);
    expect(t.game.getState().whip.last).toMatchObject({ botId: 'chip', reaction: 'annoyed' });
    expect(sendWhip).not.toHaveBeenCalled();
  });
});

describe('status modes for screenshots', () => {
  it('knows the four modes and ignores everything else', () => {
    for (const mode of STATUS_MODES) expect(parseStatusMode(mode)).toBe(mode);
    for (const value of [null, '', 'MIXED', 'constructor']) expect(parseStatusMode(value)).toBeNull();
  });

  it.each([
    ['all-working', 30],
    ['all-idle', 0],
    ['mixed', 15],
    ['demo-swarm', 15],
  ] as const)('%s puts %i coworkers at their desks and the rest on a break', (mode, count) => {
    const t = openOffice({}, breakRoomOnly);
    const bots = demoStatus(mode);
    t.game.applyStatus('local', bots);
    t.game.start();
    expect(t.game.getState().live).toEqual({ source: 'local', working: count, idle: 30 - count });
    const atWork = STAFF_ORDER.filter((id) => bots.get(id)!.status === 'working');
    expect(atWork).toHaveLength(count);
    expect(t.peopleIn('breakroom')).toEqual(STAFF_ORDER.filter((id) => !atWork.includes(id)).sort());
    for (const map of Object.values(world.maps).filter(({ id }) => id !== 'breakroom')) {
      expect(t.peopleIn(map.id)).toEqual(map.npcs.map((npc) => npc.id).filter((id) => atWork.includes(id)).sort());
    }
    for (const id of atWork) expect(bots.get(id)!.task, id).toMatch(/\w/);
  });

  it('swarms on the Dev Floor in demo-swarm, again and again', () => {
    const t = openOffice();
    t.game.applyStatus('local', demoStatus('demo-swarm'), { showcase: true });
    expect(t.game.startIn('dev')).toBe(true);
    t.game.start();
    let bursts = 0;
    for (let i = 0; i < 80; i++) {
      t.run(0.1);
      bursts += t.scene().effects!.filter((effect) => effect.kind === 'burst').length;
    }
    expect(bursts).toBeGreaterThan(20);
    const work = Object.fromEntries(t.scene().actors.map((actor) => [actor.id, actor.work?.swarm]));
    expect(work).toMatchObject({ nova: 2, pixel: 1, echo: 0 });
  });
});

describe('starting in another room', () => {
  it('puts the player on the safe spot of every room, and ignores unknown ones', () => {
    for (const map of Object.values(world.maps)) {
      const t = openOffice();
      expect(t.game.startIn(map.id)).toBe(true);
      t.game.start();
      expect(t.game.getState()).toMatchObject({ map: map.id, player: { tileX: map.spawn.x, tileY: map.spawn.y } });
      t.run(0.5);
      expect(t.game.getState().map).toBe(map.id);
    }
    const t = openOffice();
    expect(t.game.startIn('')).toBe(false);
    expect(t.game.startIn('constructor')).toBe(false);
    t.game.start();
    expect(t.game.getState().map).toBe('lobby');
    expect(t.game.startIn('dev')).toBe(false);
  });
});

describe('moving between the desk and the Break Room', () => {
  it('follows every change of status, in view of the player', () => {
    const t = openOffice({}, breakRoomOnly);
    t.game.start();
    t.game.applyStatus('live', demoStatus('all-idle'));
    t.go('dev', 15, 12);
    expect(t.game.getState().npcs).toEqual([]);

    t.game.applyStatus('live', statuses({ byte: working('Fixing the lap timer') }));
    const { x, y } = deskOf('byte');
    expect(t.bot('byte')).toMatchObject({
      x: x + 0.5, y: y + 0.5, facing: 'down', activity: { mode: 'working', secondsLeft: null },
      live: { status: 'working', task: 'Fixing the lap timer', swarm: 0 },
    });
    t.game.frame(1 / 60);
    expect(t.scene().effects).toMatchObject([{ kind: 'puff', x: x + 0.5, y: y + 0.5 }]);
    expect(t.scene().actors).toMatchObject([{ id: 'byte', work: { swarm: 0, busy: false } }]);

    t.game.applyStatus('live', statuses({ byte: idle() }));
    expect(t.game.getState().npcs).toEqual([]);
    const spot = spotOf('byte');
    t.go('breakroom', 29, 10);
    expect(t.bot('byte')).toMatchObject({ x: spot.x + 0.5, y: spot.y + 0.5, facing: spot.facing, live: { status: 'idle' } });
    expect(t.game.getState().npcs).toHaveLength(30);
  });

  it('leaves people alone when nothing changed, and only updates the words otherwise', () => {
    const t = openOffice();
    t.game.start();
    t.game.applyStatus('live', statuses({ byte: working('One') }));
    visitDesk(t, 'byte');
    t.run(20);
    const before = t.bot('byte');
    t.game.applyStatus('live', statuses({ byte: working('Two', 3) }));
    expect(t.bot('byte')).toEqual({ ...before, live: { status: 'working', task: 'Two', swarm: 3 } });
  });

  it('never slacks off at the desk with live status', () => {
    const t = openOffice();
    t.game.start();
    t.game.applyStatus('live', demoStatus('all-working'));
    t.go('dev', 15, 12);
    for (let i = 0; i < 120; i++) {
      t.run(1);
      for (const npc of t.game.getState().npcs) {
        expect(npc.activity.mode, npc.id).toBe('working');
        expect([npc.x, npc.y]).toEqual([deskOf(npc.id).x + 0.5, deskOf(npc.id).y + 0.5]);
      }
    }
  });

  it('lets a chat finish before anybody has to leave', () => {
    const t = openOffice({}, breakRoomOnly);
    t.game.start();
    t.game.applyStatus('live', statuses({ byte: working('Fixing the lap timer') }));
    visitDesk(t, 'byte');
    t.press('KeyE');
    expect(t.game.getState().dialogue).toMatchObject({ open: true, id: 'byte' });
    t.game.applyStatus('live', statuses({ byte: idle() }));
    expect(t.bot('byte').mode).toBe('talk');
    t.press('Escape');
    expect(t.game.getState().npcs.map((npc) => npc.id)).not.toContain('byte');
    expect(t.peopleIn('breakroom')).toEqual(['byte']);
  });

  it('refreshes an open directory, but only for news', () => {
    const t = openOffice({}, breakRoomOnly);
    t.game.start();
    t.game.applyStatus('live', demoStatus('mixed'));
    t.press('KeyM');
    expect(t.ui.openDirectory).toHaveBeenCalledTimes(1);
    const find = (id: string) => t.ui.openDirectory!.mock.lastCall![0].find((entry: { id: string }) => entry.id === id);
    expect(find('nova')).toMatchObject({ mapName: 'Dev Floor', live: { working: true, label: 'Working', task: expect.stringMatching(/\w/) } });
    expect(find('juno')).toMatchObject({ mapName: 'Break Room', live: { working: false, label: 'Break Room', task: null } });
    t.game.applyStatus('live', demoStatus('mixed'));
    expect(t.ui.openDirectory).toHaveBeenCalledTimes(1);
    t.game.applyStatus('live', statuses({ juno: working('Painting', 2) }));
    expect(t.ui.openDirectory).toHaveBeenCalledTimes(2);
    expect(find('juno')).toMatchObject({ mapName: 'Dev Floor', live: { label: 'Working, swarm x2', task: 'Painting' } });
  });

  it('tells about the task in the dialogue and on the laptop, even when the desk is empty', () => {
    const t = openOffice({}, breakRoomOnly);
    t.game.start();
    t.game.applyStatus('live', statuses({ byte: working('Fixing the lap timer') }));
    visitDesk(t, 'byte');
    t.press('KeyE');
    expect(t.ui.showDialogue).toHaveBeenLastCalledWith(expect.objectContaining({
      text: 'Right now I am on this: Fixing the lap timer.', live: { working: true, label: 'Working', task: 'Fixing the lap timer' },
    }));
    t.press('Escape');
    t.go('dev', deskOf('byte').x + 0.5, 4.8);
    t.press('KeyL');
    expect(t.ui.openLaptop).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'byte', live: expect.objectContaining({ task: 'Fixing the lap timer' }) }));
    t.press('Escape');
    t.game.applyStatus('live', statuses({ byte: idle() }));
    t.game.frame(1 / 60);
    t.press('KeyL');
    expect(t.ui.openLaptop).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'byte', name: staffInfo('byte').name, live: { working: false, label: 'Break Room', task: null },
    }));
  });
});

describe('the whip with live status', () => {
  function atDesk(id: string, swarm = 0, sendWhip?: (id: string) => Promise<number | null>) {
    const t = openOffice(sendWhip ? { sendWhip } : {});
    t.game.start();
    t.game.applyStatus(sendWhip ? 'live' : 'local', statuses({ [id]: working('Busy', swarm) }));
    visitDesk(t, id);
    t.run(0.1);
    return t;
  }
  const crack = (t: ReturnType<typeof openOffice>): void => {
    t.press('KeyF');
    t.run(0.3);
  };

  it('boosts someone at work and sends the signal, without annoying them', async () => {
    const sendWhip = vi.fn(async () => 1);
    const t = atDesk('chip', 0, sendWhip);
    expect(t.touch.setWhipHot).toHaveBeenLastCalledWith(true);
    expect(t.ui.setPrompt!.mock.lastCall).toContain('F  Boost the swarm');
    crack(t);
    const state = t.game.getState();
    expect(sendWhip).toHaveBeenCalledExactlyOnceWith('chip');
    expect(state.whip).toMatchObject({ cracks: 1, productivity: 0, sparks: 1, last: { botId: 'chip', reaction: 'swarm' } });
    expect(t.bot('chip')).toMatchObject({ activity: { mode: 'working', annoyed: false }, live: { swarm: 1 } });
    expect(t.bot('chip').activity.speech).toBe(state.whip.last!.line);
    expect(t.scene().actors.find((actor) => actor.id === 'chip')).toMatchObject({ overlay: null, work: { swarm: 1, busy: true } });
    expect(t.scene().effects).toMatchObject([{ kind: 'burst', swarm: 1 }]);
    await Promise.resolve();
    expect(t.ui.toast!.mock.calls).toEqual([
      ['Swarming +1 agent! (x1)', 'Sending signal...'],
      ['Swarming +1 agent! (x1)', 'Live signal sent'],
    ]);
    t.run(4);
    expect(t.scene().actors.find((actor) => actor.id === 'chip')).toMatchObject({ work: { swarm: 1, busy: false } });
    expect(t.scene().effects).toEqual([]);
  });

  it('goes up to five and stays there', () => {
    const t = atDesk('pixel');
    const levels = Array.from({ length: 7 }, () => {
      crack(t);
      t.run(1);
      return t.bot('pixel').live!.swarm;
    });
    expect(levels).toEqual([1, 2, 3, 4, 5, 5, 5]);
    expect(t.ui.toast!.mock.calls[1]).toEqual(['Swarming +1 agent! (x2)', 'Local swarm']);
    expect(t.ui.toast!.mock.lastCall).toEqual(['The swarm is at full size! (x5)', 'Local swarm']);
  });

  it('trusts the number from the server', async () => {
    const t = atDesk('chip', 1, async () => 4);
    crack(t);
    await Promise.resolve();
    expect(t.bot('chip').live!.swarm).toBe(4);
    expect(t.ui.toast).toHaveBeenLastCalledWith('Swarming +1 agent! (x4)', 'Live signal sent');
  });

  it('carries on locally when the signal gets lost', async () => {
    const t = atDesk('chip', 1, async () => null);
    crack(t);
    await Promise.resolve();
    expect(t.bot('chip').live!.swarm).toBe(2);
    expect(t.ui.toast).toHaveBeenLastCalledWith('Swarming +1 agent! (x2)', 'Local swarm');
  });

  it('does not let a slow answer or an old status undo a later crack', async () => {
    const answers: ((level: number) => void)[] = [];
    const t = atDesk('chip', 0, () => new Promise((resolve) => answers.push(resolve)));
    crack(t);
    t.run(1);
    crack(t);
    expect(t.bot('chip').live!.swarm).toBe(2);
    answers[0]!(1);
    await Promise.resolve();
    expect(t.bot('chip').live!.swarm).toBe(2);
    t.game.applyStatus('live', statuses({ chip: working('Busy', 1) }), { boosted: new Set(['chip']) });
    expect(t.bot('chip').live!.swarm).toBe(2);
    t.game.applyStatus('live', statuses({ chip: working('Busy', 1) }));
    expect(t.bot('chip').live!.swarm).toBe(1);
  });

  it('startles someone on a break, who hustles and then goes back to it', () => {
    const sendWhip = vi.fn();
    const t = openOffice({ sendWhip }, breakRoomOnly);
    t.game.start();
    t.game.applyStatus('live', demoStatus('all-idle'));
    const { x, y } = spotOf('ada');
    t.go('breakroom', x, y + 1);
    t.key('keydown', 'KeyW');
    t.run(0.1);
    t.key('keyup', 'KeyW');
    t.run(0.05);
    expect(t.game.getState().whip.target).toBe('ada');
    expect(t.ui.setPrompt!.mock.lastCall).toContain('F  Whip the slacker');
    crack(t);
    expect(t.game.getState().whip).toMatchObject({ productivity: 1, last: { botId: 'ada', reaction: 'startled' } });
    expect(t.bot('ada').activity.mode).toBe('startled');
    t.run(STARTLED_TIME);
    expect(t.bot('ada').activity.mode).toBe('hustling');
    t.run(HUSTLE_TIME + 1);
    expect(t.bot('ada')).toMatchObject({ x: x + 0.5, y: y + 0.5, activity: { mode: 'slacking', secondsLeft: null } });
    expect(sendWhip).not.toHaveBeenCalled();
  });
});
