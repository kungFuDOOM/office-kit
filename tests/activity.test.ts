import { describe, expect, it } from 'vitest';
import {
  ANNOYED_TIME,
  createActivity,
  HUSTLE_TIME,
  ordersFor,
  settleActivity,
  startSlacking,
  STARTLED_TIME,
  updateActivity,
  whipActivity,
  type Activity,
  type SlackKind,
} from '../src/sim/activity';
import { buildCollision, footRect } from '../src/sim/collision';
import { createNpc, updateNpc, type NpcContext, type NpcState } from '../src/sim/npc';
import type { NpcDef, Rect } from '../src/types';
import { makeDoor, makeNpc, makeRoom, seededRng, TILES } from './helpers';

const DT = 1 / 60;
const desk = makeNpc({ behavior: 'desk', wanderRadius: 0 });
const wanderer = makeNpc({ wanderRadius: 2 });

function make(def: NpcDef = desk, kinds: SlackKind[] = ['doze', 'phone'], seed = 1) {
  const rng = seededRng(seed);
  const activity = createActivity(def, kinds, rng);
  const run = (seconds: number, resting = true, each?: () => void): void => {
    for (let t = 0; t < seconds - 1e-9; t += DT) {
      updateActivity(activity, def, DT, resting, rng);
      each?.();
    }
  };
  return { activity, run, rng };
}

describe('periodic slacking', () => {
  it('starts at work, slacks off in its own ways, and goes back, again and again', () => {
    const { activity, run } = make();
    const seen: string[] = [];
    const kinds = new Set<string>();
    run(1200, true, () => {
      if (seen.at(-1) !== activity.mode) seen.push(activity.mode);
      if (activity.slack) kinds.add(activity.slack);
      expect(activity.slack !== null).toBe(activity.mode === 'slacking');
    });
    expect(seen.length).toBeGreaterThan(10);
    seen.forEach((mode, i) => expect(mode).toBe(i % 2 ? 'slacking' : 'working'));
    expect([...kinds].sort()).toEqual(['doze', 'phone']);
  });

  it('never slacks without a habit for it', () => {
    const { activity, run } = make(desk, []);
    run(1200, true, () => expect(activity.mode).toBe('working'));
  });

  it('waits until a walk is over, so nobody nods off in a doorway', () => {
    const { activity, run } = make();
    run(120, false);
    expect(activity.mode).toBe('working');
    run(DT);
    expect(activity.mode).toBe('slacking');
  });

  it('swaps dawdling for phone time at a desk', () => {
    const { activity } = make(desk, ['shuffle', 'phone']);
    expect(activity.kinds).toEqual(['phone']);
    startSlacking(activity, desk, 'shuffle', 5);
    expect(activity.slack).toBe('phone');
    startSlacking(activity, wanderer, 'shuffle', 5);
    expect(activity.slack).toBe('shuffle');
  });

  it('ignores time that does not pass', () => {
    const { activity, rng } = make();
    const before = { ...activity };
    for (const dt of [0, -1, NaN, Infinity]) updateActivity(activity, desk, dt, true, rng);
    expect(activity).toEqual(before);
  });
});

describe('getting whipped', () => {
  it('goes from slacking to startled to hustling to working, then may slack again', () => {
    const { activity, run } = make();
    startSlacking(activity, desk, 'doze', 600);
    expect(whipActivity(activity)).toBe('startled');
    expect(activity).toMatchObject({ mode: 'startled', slack: null });
    run(STARTLED_TIME - 0.1);
    expect(activity.mode).toBe('startled');
    run(0.2);
    expect(activity.mode).toBe('hustling');
    run(HUSTLE_TIME - 0.5);
    expect(activity.mode).toBe('hustling');
    run(1);
    expect(activity.mode).toBe('working');
    run(60);
    expect(activity.mode).toBe('slacking');
  });

  it('does nothing to someone who is still in the air', () => {
    const { activity } = make();
    startSlacking(activity, desk, 'phone', 600);
    whipActivity(activity);
    const before = { ...activity };
    expect(whipActivity(activity)).toBeNull();
    expect(activity).toEqual(before);
  });

  it('only annoys someone at work, diligent or not', () => {
    for (const kinds of [[], ['doze']] as SlackKind[][]) {
      const { activity, run } = make(desk, kinds);
      const { timer } = activity;
      expect(whipActivity(activity)).toBe('annoyed');
      expect(activity.mode).toBe('working');
      run(ANNOYED_TIME - 0.1);
      expect(activity.annoyed).toBeGreaterThan(0);
      expect(activity.timer).toBe(timer);
      run(0.2);
      expect(activity.annoyed).toBe(0);
    }
  });

  it('annoys someone who already hustles without cutting the hustle short', () => {
    const { activity, run } = make();
    startSlacking(activity, desk, 'doze', 600);
    whipActivity(activity);
    run(STARTLED_TIME + 1);
    const { timer } = activity;
    expect(whipActivity(activity)).toBe('annoyed');
    run(ANNOYED_TIME);
    expect(activity.mode).toBe('hustling');
    expect(activity.timer).toBeCloseTo(timer, 1);
  });

  it('settles short reactions at once and leaves the rest alone', () => {
    const { activity } = make();
    whipActivity(activity);
    settleActivity(activity);
    expect(activity).toMatchObject({ mode: 'working', annoyed: 0 });
    startSlacking(activity, desk, 'doze', 600);
    settleActivity(activity);
    expect(activity.mode).toBe('slacking');
    whipActivity(activity);
    settleActivity(activity);
    expect(activity).toMatchObject({ mode: 'hustling', timer: HUSTLE_TIME });
  });
});

describe('what the legs do', () => {
  function body(def: NpcDef, blockers: Rect[] = [], doors = [] as ReturnType<typeof makeDoor>[]) {
    const map = makeRoom(12, 12, { doors });
    const ctx: NpcContext = { map, collision: buildCollision(map, TILES), blockers, rng: seededRng(3) };
    return { npc: createNpc(def, ctx.rng), ctx };
  }
  const walk = (npc: NpcState, ctx: NpcContext, activity: Activity, seconds: number, each?: () => void): void => {
    ctx.orders = ordersFor(activity);
    for (let t = 0; t < seconds; t += DT) {
      updateNpc(npc, DT, ctx);
      each?.();
    }
  };

  it('stands still while dozing, scrolling, startled or annoyed, even mid walk', () => {
    const { activity } = make(wanderer);
    const still = [
      () => startSlacking(activity, wanderer, 'doze', 600),
      () => startSlacking(activity, wanderer, 'phone', 600),
      () => whipActivity(activity),
      () => {
        settleActivity(activity);
        whipActivity(activity);
      },
    ];
    for (const change of still) {
      const { npc, ctx } = body(wanderer);
      delete ctx.orders;
      for (let i = 0; i < 3600 && !npc.moving; i++) updateNpc(npc, DT, ctx);
      expect(npc.moving).toBe(true);
      change();
      const at = [npc.x, npc.y];
      walk(npc, ctx, activity, 20);
      expect([npc.x, npc.y, npc.moving]).toEqual([...at, false]);
    }
  });

  it('shuffles much slower than a normal walk', () => {
    const { activity } = make(wanderer);
    startSlacking(activity, wanderer, 'shuffle', 600);
    const { npc, ctx } = body(wanderer);
    let fastest = 0;
    let last = { x: npc.x, y: npc.y };
    walk(npc, ctx, activity, 60, () => {
      fastest = Math.max(fastest, Math.hypot(npc.x - last.x, npc.y - last.y) / DT);
      last = { x: npc.x, y: npc.y };
    });
    expect(fastest).toBeGreaterThan(0.1);
    expect(fastest).toBeLessThan(0.6);
  });

  it('runs home while hustling and stays there facing the work', () => {
    const { activity } = make(wanderer);
    startSlacking(activity, wanderer, 'phone', 600);
    whipActivity(activity);
    settleActivity(activity);
    const { npc, ctx } = body(wanderer);
    npc.x = 7.2;
    npc.y = 5.9;
    npc.facing = 'left';
    let fastest = 0;
    let last = { x: npc.x, y: npc.y };
    walk(npc, ctx, activity, 3, () => {
      fastest = Math.max(fastest, Math.hypot(npc.x - last.x, npc.y - last.y) / DT);
      last = { x: npc.x, y: npc.y };
    });
    expect(fastest).toBeGreaterThan(3);
    expect(npc).toMatchObject({ x: 5.5, y: 5.5, facing: 'down', moving: false });
    walk(npc, ctx, activity, 10, () => expect([npc.x, npc.y]).toEqual([5.5, 5.5]));
  });

  it('runs around the player, and waits while the player stands on the spot', () => {
    const { activity } = make(wanderer);
    startSlacking(activity, wanderer, 'phone', 600);
    whipActivity(activity);
    settleActivity(activity);
    const around = body(wanderer, [footRect(6.5, 5.5)]);
    around.npc.x = 7.5;
    walk(around.npc, around.ctx, activity, 4);
    expect([around.npc.x, around.npc.y]).toEqual([5.5, 5.5]);

    const taken = body(wanderer, [footRect(5.5, 5.5)]);
    taken.npc.x = 7.5;
    walk(taken.npc, taken.ctx, activity, 4);
    expect(taken.npc.x).toBe(7.5);
    taken.ctx.blockers = [];
    walk(taken.npc, taken.ctx, activity, 4);
    expect([taken.npc.x, taken.npc.y]).toEqual([5.5, 5.5]);
  });

  it('finds the way back when a hustle ends outside the wander radius', () => {
    const { activity } = make(wanderer, []);
    const { npc, ctx } = body(wanderer);
    npc.x = 8.5;
    npc.y = 6.5;
    walk(npc, ctx, activity, 30);
    expect(Math.hypot(npc.x - 5.5, npc.y - 5.5)).toBeLessThanOrEqual(2.01);
  });

  it('can reach a home spot right beside a door', () => {
    const { activity } = make(wanderer);
    startSlacking(activity, wanderer, 'phone', 600);
    whipActivity(activity);
    settleActivity(activity);
    const { npc, ctx } = body(wanderer, [], [makeDoor({ x: 5, y: 6, w: 1, h: 1 })]);
    npc.x = 6.5;
    npc.y = 4.5;
    walk(npc, ctx, activity, 4);
    expect([npc.x, npc.y]).toEqual([5.5, 5.5]);
  });
});
