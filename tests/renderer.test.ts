import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Renderer, type Actor, type Scene } from '../src/render/renderer';
import type { MapDef, PropDef, PropLayer, WorldData } from '../src/types';
import { makeRoom, TILES } from './helpers';

interface Call {
  kind: 'image' | 'fill';
  /** Image path or fill color. */
  what: unknown;
  args: number[];
  alpha: number;
}

/** Records pictures and rectangles, and ignores everything else a canvas can do. */
function fakeCanvas() {
  const calls: Call[] = [];
  const ctx = new Proxy<Record<string, unknown>>(
    {
      globalAlpha: 1,
      measureText: () => ({ width: 10 }),
      drawImage: (what: unknown, ...args: number[]) => calls.push({ kind: 'image', what, args, alpha: Number(ctx.globalAlpha) }),
      fillRect: (...args: number[]) => calls.push({ kind: 'fill', what: ctx.fillStyle, args, alpha: Number(ctx.globalAlpha) }),
    },
    { get: (target, key: string) => (key in target ? target[key] : () => {}) },
  );
  return { calls, canvas: { width: 0, height: 0, getContext: () => ctx } };
}

const lamp: PropDef = { image: 'lamp.png', width: 96, height: 24, anchorX: 48, anchorY: 12 };
const player: Actor = { id: 'owner', x: 5, y: 7, facing: 'down', moving: false, animTime: 0, color: '#fff' };

function setup(layer: PropLayer) {
  const map: MapDef = makeRoom(12, 10, {
    props: [{ id: 'lamp', type: 'lamp', x: 6, y: 3, layer }, { id: 'rug', type: 'rug', x: 6, y: 5, layer: 'floor' }],
    lighting: { color: '#ffffee', alpha: 0.1 },
  });
  const rug: PropDef = { image: 'rug_prop.png', width: 32, height: 32, anchorX: 16, anchorY: 16 };
  const world: WorldData = {
    version: 1, tileSize: 32, startMap: 'test', characters: {}, tiles: TILES, props: { lamp, rug }, ui: {}, maps: { test: map },
  };
  const images = new Map(
    ['lamp.png', 'rug_prop.png'].map((path) => [path, path]),
  );
  const screen = fakeCanvas();
  const renderer = new Renderer(screen.canvas as never, world, images as never);
  renderer.resize(844, 390, 3);
  const draw = (time: number) => {
    screen.calls.length = 0;
    const scene: Scene = {
      map, laptops: [], actors: [], player, marker: null, swing: null, sparks: [], bubbles: [], dialogue: 0, time,
    };
    renderer.draw(scene);
  };
  return { renderer, draw };
}

describe('the renderer', () => {
  let floors: ReturnType<typeof fakeCanvas>[];
  beforeEach(() => {
    floors = [];
    vi.stubGlobal('document', {
      createElement: () => {
        floors.push(fakeCanvas());
        return floors.at(-1)!.canvas;
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('flattens floor props once', () => {
    const { draw } = setup('floor');
    draw(0);
    draw(1);
    expect(floors).toHaveLength(1);
    const painted = floors[0]!.calls.map((call) => call.what);
    expect(painted).toContain('rug_prop.png');
    expect(painted).toContain('lamp.png');
  });

  it('counts somebody as in the picture only when the reaction above the head fits too', () => {
    const { renderer, draw } = setup('above');
    draw(0);
    const visible = (x: number, y: number) => renderer.shows('echo', x, y);
    // A phone on its side cuts off the top of the room. The reaction needs 70 pixels of art above the feet.
    expect(visible(6, 3.1)).toBe(true);
    expect(visible(6, 3)).toBe(false);
    // Upright, it cuts off the sides.
    renderer.resize(390, 664, 3);
    draw(0);
    expect(visible(1, 5)).toBe(true);
    expect(visible(0.9, 5)).toBe(false);
  });

  it('freezes ambient life when reduced motion is enabled', () => {
    const map = makeRoom(16, 12, {
      id: 'breakroom',
      props: [
        { id: 'bar', type: 'espresso_bar', x: 12, y: 4, layer: 'sorted' },
        { id: 'tank', type: 'fengshui_aquarium', x: 4, y: 4, layer: 'sorted' },
        { id: 'game', type: 'arcade_cabinet', x: 8, y: 4, layer: 'sorted' },
      ],
      lighting: { color: '#ffe5b8', alpha: 0.06 },
    });
    const props: Record<string, PropDef> = {
      espresso_bar: { image: 'bar.png', width: 96, height: 56, anchorX: 48, anchorY: 50 },
      fengshui_aquarium: { image: 'tank.png', width: 96, height: 84, anchorX: 48, anchorY: 79 },
      arcade_cabinet: { image: 'game.png', width: 44, height: 68, anchorX: 22, anchorY: 62 },
    };
    const world: WorldData = {
      version: 1, tileSize: 32, startMap: 'breakroom', characters: {}, tiles: TILES, props, ui: {}, maps: { breakroom: map },
    };
    const images = new Map(Object.values(props).map((p) => [p.image, p.image]));
    const screen = fakeCanvas();
    const renderer = new Renderer(screen.canvas as never, world, images as never);
    renderer.resize(1280, 720, 1);

    const capture = (time: number) => {
      screen.calls.length = 0;
      renderer.draw({
        map, laptops: [], actors: [], player, marker: null, swing: null, sparks: [], bubbles: [], dialogue: 0, time,
      });
      return [...screen.calls];
    };

    // Normal motion: steam, bubbles and the attract screen change over time.
    expect(capture(1.0)).not.toEqual(capture(5.79));
    expect(floors).toHaveLength(1);

    // Reduced motion: the picture is the same at any time.
    renderer.setReducedMotion(true);
    expect(capture(1.0)).toEqual(capture(5.79));
  });

  it('paints per-room decor onto the single cached floor canvas for every room, and for one it does not know', () => {
    const roomIds = ['lobby', 'dev', 'gamelab', 'ops', 'boss', 'media', 'server', 'breakroom', 'floor'];
    const rug: PropDef = { image: 'rug_lounge.png', width: 128, height: 80, anchorX: 64, anchorY: 40 };
    for (const id of roomIds) {
      floors.length = 0;
      const map = makeRoom(32, 23, {
        id,
        props: id === 'breakroom' ? [{ id: 'r1', type: 'rug_lounge', x: 5.5, y: 9.1, layer: 'floor' }] : [],
      });
      const world: WorldData = {
        version: 1, tileSize: 32, startMap: id, characters: {}, tiles: TILES, props: { rug_lounge: rug }, ui: {}, maps: { [id]: map },
      };
      const screen = fakeCanvas();
      const renderer = new Renderer(screen.canvas as never, world, new Map([['rug_lounge.png', 'rug_lounge.png']]) as never);
      renderer.resize(1280, 720, 1);
      const scene: Scene = {
        map, laptops: [], actors: [], player, marker: null, swing: null, sparks: [], bubbles: [], dialogue: 0, time: 0.5,
      };
      renderer.draw(scene);
      renderer.draw({ ...scene, time: 1.5 });
      expect(floors).toHaveLength(1);
      expect(floors[0]!.calls.some((call) => call.kind === 'fill')).toBe(true);
    }
  });

  it('animates walk cycles, work/phone accents, and footstep dust, and freezes cleanly under reduced motion', () => {
    const map = makeRoom(16, 12, { id: 'dev' });
    const charDef = {
      sheet: 'bot.png',
      portrait: 'bot_p.png',
      frameWidth: 48,
      frameHeight: 48,
      anchorX: 24,
      anchorY: 46,
      animations: {
        idle: { down: [[0, 0], [1, 0]], up: [[0, 1], [1, 1]], left: [[0, 2], [1, 2]], right: [[0, 3], [1, 3]] },
        walk: {
          down: [[2, 0], [3, 0], [4, 0], [5, 0]],
          up: [[2, 1], [3, 1], [4, 1], [5, 1]],
          left: [[2, 2], [3, 2], [4, 2], [5, 2]],
          right: [[2, 3], [3, 3], [4, 3], [5, 3]],
        },
      },
    };
    const world: WorldData = {
      version: 1,
      tileSize: 32,
      startMap: 'dev',
      characters: { owner: charDef as never, worker: charDef as never, phonebot: charDef as never },
      tiles: TILES,
      props: {},
      ui: {},
      maps: { dev: map },
    };
    const screen = fakeCanvas();
    const renderer = new Renderer(screen.canvas as never, world, new Map([['bot.png', 'bot.png']]) as never);
    renderer.resize(1280, 720, 1);

    const worker: Actor = {
      id: 'worker', x: 6, y: 5, facing: 'down', moving: false, animTime: 0.4, color: '#38bdf8',
      work: { swarm: 1, busy: true }, pose: 'work',
    };
    const phonebot: Actor = {
      id: 'phonebot', x: 9, y: 5, facing: 'down', moving: false, animTime: 0.4, color: '#60a5fa',
      overlay: 'phone', pose: 'phone',
    };
    const drawAt = (px: number, time: number, moving: boolean) => {
      screen.calls.length = 0;
      renderer.draw({
        map,
        laptops: [],
        actors: [worker, phonebot],
        player: { ...player, x: px, y: 7, facing: 'right', moving, animTime: time },
        marker: null,
        swing: null,
        sparks: [],
        bubbles: [],
        dialogue: 0,
        time,
      });
      return [...screen.calls];
    };

    // Normal motion: walking emits footstep dust puffs and uses distinct walk frames across time.
    const stepA = drawAt(4.0, 0.05, true);
    const stepB = drawAt(4.65, 0.2, true);
    expect(floors).toHaveLength(1);
    const framesA = stepA.filter((c) => c.what === 'bot.png').map((c) => c.args[0]);
    const framesB = stepB.filter((c) => c.what === 'bot.png').map((c) => c.args[0]);
    expect(framesA).not.toEqual(framesB);
    // Footstep dust puff uses the dev room dust palette tint.
    expect(stepB.some((c) => c.kind === 'fill' && c.what === '#cbd5e1')).toBe(true);

    // Reduced motion: freezes all character micro-motion, face glints, and footstep dust completely.
    renderer.setReducedMotion(true);
    const frozenA = drawAt(5.0, 0.1, true);
    const frozenB = drawAt(5.0, 1.9, true);
    expect(frozenA).toEqual(frozenB);
    expect(frozenB.some((c) => c.kind === 'fill' && c.what === '#cbd5e1')).toBe(false);
  });
});
