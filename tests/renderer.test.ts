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
});
