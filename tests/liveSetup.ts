import { expect, vi } from 'vitest';
import { Game, type GameDeps } from '../src/game';
import { Input } from '../src/input/input';
import type { BotLive, LiveBots } from '../src/live/status';
import type { Scene } from '../src/render/renderer';
import { Progress } from '../src/state/progress';
import type { WorldData } from '../src/types';
import { seededRng } from './helpers';

export const STEP = 1 / 60;

import { world } from './office';
export { world };

/** The office with nowhere to go but the Break Room. */
export const breakRoomOnly: WorldData = {
  ...world,
  maps: Object.fromEntries(Object.entries(world.maps).map(([id, map]) => [id, id === 'breakroom' ? map : { ...map, hangouts: [] }])),
};

export const working = (task: string | null = null, swarm = 0): BotLive => ({ status: 'working', task, swarm });
export const idle = (): BotLive => ({ status: 'idle', task: null, swarm: 0 });
export const statuses = (bots: Record<string, BotLive>): LiveBots => new Map(Object.entries(bots));

/** The real office with a pretend screen, driven by real key events or the touch joystick. */
export function openOffice(extra: Partial<GameDeps> = {}, data: WorldData = world) {
  const quiet = (known: object) =>
    new Proxy(known as Record<string, ReturnType<typeof vi.fn>>, { get: (target, key: string) => (target[key] ??= vi.fn()) });
  const ui = quiet({ finishReveal: () => false });
  const touch = quiet({});
  const draw = vi.fn();
  const shows = vi.fn(() => true);
  const sound = { crack: vi.fn() };
  const win = new EventTarget();
  const input = new Input(win as unknown as Window);
  input.attach();
  const game = new Game({
    world: data, ui, touch, input, sound,
    renderer: { draw, characterHeight: () => 46, shows },
    progress: new Progress(null),
    rng: seededRng(9),
    ...extra,
  } as unknown as GameDeps);
  const key = (type: 'keydown' | 'keyup', code: string): void => {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, 'code', { value: code });
    win.dispatchEvent(event);
  };
  const run = (seconds: number): void => {
    for (let t = 0; t < seconds - 1e-9; t += STEP) game.frame(STEP);
  };
  const press = (code: string): void => {
    key('keydown', code);
    key('keyup', code);
    game.frame(STEP);
  };
  const go = (map: string, x: number, y: number): void => {
    expect(game.teleport(map, x, y), `${map} ${x},${y}`).toBe(true);
    game.frame(STEP);
  };
  const scene = (): Scene => draw.mock.lastCall![0] as Scene;
  /** Everyone in a room, looked up by walking in. */
  const peopleIn = (map: string): string[] => {
    const { spawn } = data.maps[map]!;
    go(map, spawn.x, spawn.y);
    return game.getState().npcs.map((npc) => npc.id).sort();
  };
  const bot = (id: string) => {
    const found = game.getState().npcs.find((npc) => npc.id === id);
    if (!found) throw new Error(`${id} is not in this room`);
    return found;
  };
  return { game, ui, touch, input, sound, shows, key, run, press, go, scene, peopleIn, bot };
}
