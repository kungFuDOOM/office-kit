import { describe, expect, it } from 'vitest';
import type { MapDef, NpcDef, Rect, Vec2 } from '../src/types';
import { buildCollision, feetBlocked, footRect, rectsOverlap } from '../src/sim/collision';
import { beginTalk, createNpc, endTalk, updateNpc, type NpcContext, type NpcState } from '../src/sim/npc';
import { makeDoor, makeMap, makeNpc, makeProp, makeRoom, seededRng, TILES } from './helpers';

const DT = 1 / 60;

function setup(map: MapDef, def: NpcDef, seed = 1, blockers: Rect[] = []) {
  const rng = seededRng(seed);
  const ctx: NpcContext = { map, collision: buildCollision(map, TILES), blockers, rng };
  return { npc: createNpc(def, rng), ctx };
}

function run(npc: NpcState, ctx: NpcContext, seconds: number, each?: () => void, dt = DT): void {
  for (let t = 0; t < seconds; t += dt) {
    updateNpc(npc, dt, ctx);
    each?.();
  }
}

function runUntilWalking(npc: NpcState, ctx: NpcContext): void {
  for (let i = 0; i < 60 * 60 && !npc.moving; i++) updateNpc(npc, DT, ctx);
  expect(npc.moving).toBe(true);
}

const homeDistance = (n: NpcState): number =>
  Math.hypot(n.x - (n.def.x + 0.5), n.y - (n.def.y + 0.5));

const clutter = makeMap(
  [
    '############',
    '#..........#',
    '#...#......#',
    '#..........#',
    '#......#...#',
    '#..........#',
    '#...##.....#',
    '#..........#',
    '#..........#',
    '############',
  ],
  { props: [makeProp({ x: 6.2, y: 3.1, w: 0.6, h: 0.5 }), makeProp({ x: 3, y: 4.8, w: 1, h: 0.4 })] },
);

describe('wandering', () => {
  it.each([1, 2, 3])('stays in the radius and out of solids for five minutes (seed %i)', (seed) => {
    const { npc, ctx } = setup(clutter, makeNpc({ wanderRadius: 3 }), seed);
    const visited = new Set<string>();
    let farthest = 0;
    let blocked = 0;
    run(npc, ctx, 300, () => {
      farthest = Math.max(farthest, homeDistance(npc));
      if (feetBlocked(ctx.collision, npc.x, npc.y)) blocked++;
      visited.add(`${Math.floor(npc.x)},${Math.floor(npc.y)}`);
    });
    expect(farthest).toBeLessThanOrEqual(3.01);
    expect(blocked).toBe(0);
    expect(visited.size).toBeGreaterThan(5);
  });

  it('walks at a steady pace and copes with long frames', () => {
    const { npc, ctx } = setup(clutter, makeNpc({ wanderRadius: 3 }));
    let last: Vec2 = { x: npc.x, y: npc.y };
    run(npc, ctx, 120, () => {
      expect(Math.hypot(npc.x - last.x, npc.y - last.y)).toBeLessThanOrEqual(1.5 * 0.5 + 1e-6);
      expect(feetBlocked(ctx.collision, npc.x, npc.y)).toBe(false);
      expect(homeDistance(npc)).toBeLessThanOrEqual(3.01);
      last = { x: npc.x, y: npc.y };
    }, 0.5);
  });

  it('never overlaps a player standing in its area', () => {
    const player = footRect(6.5, 5.5);
    const { npc, ctx } = setup(makeRoom(12, 12), makeNpc({ wanderRadius: 3 }), 4, [player]);
    let overlaps = 0;
    let moved = false;
    run(npc, ctx, 240, () => {
      if (rectsOverlap(footRect(npc.x, npc.y), player)) overlaps++;
      moved ||= npc.moving;
    });
    expect(overlaps).toBe(0);
    expect(moved).toBe(true);
  });

  it('gives up when the player steps in the way, then finds another route', () => {
    const { npc, ctx } = setup(makeRoom(12, 12), makeNpc({ wanderRadius: 3 }), 5);
    runUntilWalking(npc, ctx);
    const ahead = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] }[npc.facing];
    const player = footRect(npc.x + ahead[0]! * 0.6, npc.y + ahead[1]! * 0.6);
    ctx.blockers = [player];
    run(npc, ctx, 1);
    expect(npc.mode).toBe('idle');
    expect(npc.moving).toBe(false);
    let walkedAgain = false;
    run(npc, ctx, 60, () => {
      walkedAgain ||= npc.moving;
      expect(rectsOverlap(footRect(npc.x, npc.y), player)).toBe(false);
    });
    expect(walkedAgain).toBe(true);
  });

  it('never touches a door and never rests beside one', () => {
    const door = makeDoor({ x: 7, y: 5, w: 1, h: 1 });
    const map = makeRoom(12, 12, { doors: [door] });
    const { npc, ctx } = setup(map, makeNpc({ x: 5, y: 5, wanderRadius: 4 }), 6);
    const beside: Rect = { x: 6, y: 4, w: 3, h: 3 };
    let onDoor = 0;
    let restedBeside = 0;
    run(npc, ctx, 300, () => {
      if (rectsOverlap(footRect(npc.x, npc.y), door)) onDoor++;
      if (npc.mode === 'idle' && rectsOverlap(footRect(npc.x, npc.y), beside)) restedBeside++;
    });
    expect(onDoor).toBe(0);
    expect(restedBeside).toBe(0);
  });

  it('stays home when boxed in or when the radius is zero', () => {
    const boxed = setup(makeMap(['###', '#.#', '###']), makeNpc({ x: 1, y: 1 }));
    run(boxed.npc, boxed.ctx, 60);
    expect([boxed.npc.x, boxed.npc.y, boxed.npc.moving]).toEqual([1.5, 1.5, false]);
    const zero = setup(makeRoom(12, 12), makeNpc({ wanderRadius: 0 }));
    run(zero.npc, zero.ctx, 60);
    expect([zero.npc.x, zero.npc.y, zero.npc.moving]).toEqual([5.5, 5.5, false]);
  });

  it('resets animTime when moving changes', () => {
    const { npc, ctx } = setup(makeRoom(12, 12), makeNpc());
    run(npc, ctx, 0.5);
    expect(npc.animTime).toBeGreaterThan(0.4);
    runUntilWalking(npc, ctx);
    expect(npc.animTime).toBeLessThan(0.1);
  });
});

describe('talking', () => {
  it('stops mid walk, faces the player, stays frozen, then resumes', () => {
    const { npc, ctx } = setup(makeRoom(12, 12), makeNpc({ wanderRadius: 3 }), 8);
    runUntilWalking(npc, ctx);
    run(npc, ctx, 0.2);
    beginTalk(npc, { x: npc.x - 1, y: npc.y });
    const at = [npc.x, npc.y];
    run(npc, ctx, 30);
    expect([npc.x, npc.y]).toEqual(at);
    expect([npc.mode, npc.moving, npc.facing]).toEqual(['talk', false, 'left']);
    endTalk(npc);
    run(npc, ctx, 0.5);
    expect([npc.x, npc.y]).toEqual(at);
    runUntilWalking(npc, ctx);
  });
});

describe('desk npcs', () => {
  const def = makeNpc({ behavior: 'desk', wanderRadius: 3, facing: 'up' });

  it('never move, but glance sideways and look back', () => {
    const { npc, ctx } = setup(makeRoom(12, 12), def);
    const seen = new Set<string>();
    let home = 0;
    let total = 0;
    run(npc, ctx, 180, () => {
      seen.add(npc.facing);
      total++;
      if (npc.facing === 'up') home++;
      expect([npc.x, npc.y, npc.moving]).toEqual([5.5, 5.5, false]);
    });
    expect([...seen].sort()).toEqual(['left', 'right', 'up']);
    expect(home / total).toBeGreaterThan(0.6);
  });

  it('turn back to their desk a couple of seconds after a talk', () => {
    const { npc, ctx } = setup(makeRoom(12, 12), def);
    beginTalk(npc, { x: 5.5, y: 7 });
    expect(npc.facing).toBe('down');
    endTalk(npc);
    run(npc, ctx, 1);
    expect(npc.facing).toBe('down');
    run(npc, ctx, 1.5);
    expect(npc.facing).toBe('up');
  });
});
