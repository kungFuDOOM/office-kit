import { world } from './office';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactionLines, slackHabits } from '../src/content/reactions';
import { Game, type GameDeps } from '../src/game';
import { Input } from '../src/input/input';
import type { Scene } from '../src/render/renderer';
import { HUSTLE_TIME, STARTLED_TIME } from '../src/sim/activity';
import { Progress } from '../src/state/progress';
import type { WorldData } from '../src/types';
import { parseWorld } from '../src/world/loader';
import { seededRng } from './helpers';

const STEP = 1 / 60;
const inner = `#${'.'.repeat(10)}#`;
const wall = '#'.repeat(12);

const npc = (id: string, x: number, y: number, behavior = 'desk') => ({
  id, name: id, role: 'r', x, y, facing: 'down', behavior, wanderRadius: behavior === 'desk' ? 0 : 2, color: '#f00',
});
const room = (id: string, extra: object) => ({
  id, name: id, width: 12, height: 8, spawn: { x: 5, y: 4 },
  ground: [wall, inner, inner, `#${'.'.repeat(11)}`, `.${'.'.repeat(10)}#`, inner, inner, wall],
  legend: { '#': 'wall', '.': 'wood' },
  ...extra,
});

/** Juno is a slacker and dot is diligent, on opposite sides of the lobby. */
function smallWorld(): WorldData {
  return parseWorld({
    version: 1, tileSize: 32, startMap: 'lobby', characters: {}, props: {}, ui: {},
    tiles: { wood: { image: 'w.png', solid: false }, wall: { image: 'x.png', solid: true } },
    maps: {
      lobby: room('lobby', {
        doors: [{ id: 'a', x: 11, y: 3, w: 1, h: 1, target: 'dev', targetX: 1, targetY: 4, facing: 'right', label: 'Dev' }],
        npcs: [npc('dot', 2, 2), npc('juno', 8, 2)],
      }),
      dev: room('dev', {
        doors: [{ id: 'b', x: 0, y: 4, w: 1, h: 1, target: 'lobby', targetX: 10, targetY: 3, facing: 'left', label: 'Lobby' }],
        npcs: [npc('gigi', 6, 3, 'wander')],
      }),
    },
  }).world;
}

function setup(world: WorldData = smallWorld()) {
  const calls = <T extends string>(...names: T[]) =>
    Object.fromEntries(names.map((name) => [name, vi.fn()])) as Record<T, ReturnType<typeof vi.fn>>;
  const ui = {
    ...calls('hideTitle', 'setProgress', 'showBanner', 'setPrompt', 'showDialogue', 'hideDialogue', 'openDirectory'),
    ...calls('closeDirectory', 'toast', 'setFade', 'setProductivity'),
    finishReveal: vi.fn(() => false),
  };
  const touch = calls('setVisible', 'setTalkEnabled', 'setWhipHot', 'setLaptopNear', 'reset');
  const draw = vi.fn();
  const sound = { crack: vi.fn() };
  const win = new EventTarget();
  const input = new Input(win as unknown as Window);
  input.attach();
  const game = new Game({
    world, ui, touch, input, sound,
    renderer: { draw, characterHeight: () => 46 },
    progress: new Progress(null),
    rng: seededRng(7),
  } as unknown as GameDeps);
  const run = (seconds: number): void => {
    for (let t = 0; t < seconds - 1e-9; t += STEP) game.frame(STEP);
  };
  const press = (code: string, repeat = false): void => {
    const event = new Event('keydown', { cancelable: true });
    Object.defineProperties(event, { code: { value: code }, repeat: { value: repeat } });
    win.dispatchEvent(event);
    game.frame(STEP);
  };
  const bot = (id: string) => {
    const found = game.getState().npcs.find((candidate) => candidate.id === id);
    if (!found) throw new Error(`${id} is not here`);
    return found;
  };
  const scene = (): Scene => draw.mock.lastCall![0] as Scene;
  return { game, ui, touch, sound, input, run, press, bot, scene };
}

describe('whipping slackers', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
    t.game.start();
  });
  const go = (x: number, y: number): void => {
    expect(t.game.teleport('lobby', x, y)).toBe(true);
    t.run(STEP);
  };

  it('opens with a slacker at the desk and a diligent coworker', () => {
    expect(t.bot('juno').activity).toMatchObject({ mode: 'slacking', slack: 'doze', diligent: false });
    expect(t.bot('dot').activity).toMatchObject({ mode: 'working', diligent: true, secondsLeft: null });
    t.run(0.1);
    expect(t.scene().actors.map((actor) => actor.overlay)).toEqual([null, 'zzz']);
  });

  it.each(['KeyF', 'Space'])('%s startles a slacker, who then hustles and returns to normal', (code) => {
    go(8, 4);
    expect(t.game.getState().whip).toMatchObject({ phase: 'ready', target: 'juno' });
    expect(t.touch.setWhipHot).toHaveBeenLastCalledWith(true);
    t.press(code);
    expect(t.game.getState()).toMatchObject({ mode: 'play', player: { facing: 'up' }, whip: { phase: 'windup', cracks: 0 } });
    expect(t.scene().swing).not.toBeNull();
    t.run(0.25);
    const line = reactionLines('juno', 'startled')[0];
    const state = t.game.getState();
    expect(state.dialogue.open).toBe(false);
    expect(state.whip).toMatchObject({
      cracks: 1, productivity: 1, sparks: 1, last: { botId: 'juno', reaction: 'startled', line },
    });
    expect(t.bot('juno').activity).toMatchObject({ mode: 'startled', speech: line });
    expect(t.scene().actors[1]).toMatchObject({ overlay: 'startled' });
    expect(t.scene().actors[1]!.lift).toBeGreaterThan(0);
    expect(t.scene().bubbles[0]).toMatchObject({ text: line });
    expect(t.sound.crack).toHaveBeenCalledExactlyOnceWith(true);
    expect(t.ui.setProductivity).toHaveBeenCalledExactlyOnceWith(1);

    t.run(STARTLED_TIME);
    expect(t.bot('juno').activity.mode).toBe('hustling');
    expect(t.scene().actors[1]!.overlay).toBe('hustle');
    expect(t.touch.setWhipHot).toHaveBeenLastCalledWith(false);
    t.run(3);
    expect(t.game.getState().whip.sparks).toBe(0);
    expect(t.bot('juno').activity.speech).toBeNull();
    t.run(HUSTLE_TIME);
    expect(t.bot('juno').activity.mode).toBe('working');
    t.run(60);
    expect(t.bot('juno').activity.mode).toBe('slacking');
  });

  it('annoys a coworker who was not slacking, without counting it', () => {
    go(2, 4);
    t.press('KeyF');
    t.run(0.3);
    expect(t.bot('dot').activity).toMatchObject({ mode: 'working', annoyed: true });
    expect(t.game.getState().whip).toMatchObject({
      productivity: 0, last: { botId: 'dot', reaction: 'annoyed', line: reactionLines('dot', 'annoyed')[0] },
    });
    expect(t.scene().actors[0]!.overlay).toBe('annoyed');
    expect(t.sound.crack).toHaveBeenCalledExactlyOnceWith(false);
    t.run(3);
    expect(t.bot('dot').activity).toMatchObject({ annoyed: false, speech: null });
  });

  it('cracks harmlessly in the air when nobody is near', () => {
    go(5, 5);
    const before = t.game.getState().npcs.map((n) => n.activity.mode);
    t.press('KeyF');
    t.run(0.5);
    const state = t.game.getState();
    expect(state.whip).toMatchObject({ cracks: 1, sparks: 0, productivity: 0, last: { botId: null, line: null } });
    expect(state.npcs.map((n) => n.activity.mode)).toEqual(before);
    expect(t.sound.crack).toHaveBeenCalledTimes(1);
  });

  it('keeps to the cooldown and ignores a held key', () => {
    go(5, 5);
    t.press('KeyF');
    for (let i = 0; i < 120; i++) t.press('KeyF', true);
    expect(t.game.getState().whip.cracks).toBe(1);
    for (let i = 0; i < 180; i++) t.press('KeyF');
    expect(t.game.getState().whip.cracks).toBeGreaterThanOrEqual(3);
    expect(t.game.getState().whip.cracks).toBeLessThanOrEqual(5);
  });

  it('plants the feet during the swing', () => {
    go(5, 5);
    t.input.setStick(1, 0);
    t.press('KeyF');
    const { x } = t.game.getState().player;
    t.run(0.3);
    expect(t.game.getState().player).toMatchObject({ x, moving: false });
    t.run(0.3);
    expect(t.game.getState().player.x).toBeGreaterThan(x);
  });

  it('never talks and whips with one key press', () => {
    go(8, 3);
    expect(t.game.getState().nearby?.id).toBe('juno');
    t.press('Space');
    t.run(1.5);
    expect(t.game.getState()).toMatchObject({ mode: 'play', met: [], whip: { cracks: 1 } });
    for (const code of ['KeyE', 'Enter']) {
      t.press(code);
      expect(t.game.getState().dialogue).toMatchObject({ open: true, id: 'juno' });
      t.run(0.5);
      t.press('KeyF');
      expect(t.game.getState().dialogue.open).toBe(true);
      t.press('Space');
      expect(t.game.getState().dialogue.open).toBe(false);
      t.press('Space', true);
      t.run(1);
      expect(t.game.getState().whip.cracks).toBe(1);
    }
  });

  it('talks instead of whipping when both keys land together', () => {
    go(8, 3);
    t.input.pressWhip();
    t.press('KeyE');
    expect(t.game.getState()).toMatchObject({ mode: 'dialogue', whip: { phase: 'ready' } });
  });

  it('freezes during dialogue and the directory, and ignores the whip there', () => {
    go(8, 3);
    t.press('KeyF');
    t.run(1.5);
    const frozen = () => {
      const { npcs, whip } = t.game.getState();
      return { activity: npcs.map((n) => n.activity), cracks: whip.cracks, cooldown: whip.cooldown };
    };
    t.press('KeyE');
    let before = frozen();
    t.press('KeyF');
    t.run(30);
    expect(frozen()).toEqual(before);
    expect(t.scene().bubbles).toEqual([]);
    t.press('Space');
    t.press('KeyM');
    expect(t.game.getState().mode).toBe('directory');
    expect(t.ui.setPrompt.mock.lastCall!.filter(Boolean)).toEqual([]);
    before = frozen();
    t.press('Space');
    t.press('KeyF');
    t.run(30);
    expect(frozen()).toEqual(before);
    t.press('Escape');
    t.run(STEP);
    expect(t.game.getState().whip.cracks).toBe(1);
  });

  it('does nothing on the title screen', () => {
    const title = setup();
    title.press('Space');
    title.run(60);
    expect(title.game.getState()).toMatchObject({ mode: 'title', whip: { phase: 'ready', cracks: 0 } });
    title.game.start();
    title.run(1);
    expect(title.game.getState().whip.cracks).toBe(0);
  });

  it('clears effects when the room changes', () => {
    go(8, 4);
    t.press('KeyF');
    t.run(0.25);
    t.game.teleport('dev', 2, 2);
    t.run(STEP);
    expect(t.game.getState().whip).toMatchObject({ sparks: 0, target: null });
    expect(t.scene()).toMatchObject({ swing: null, sparks: [], bubbles: [] });
    go(5, 5);
    expect(t.bot('juno').activity).toMatchObject({ mode: 'hustling', speech: null });
  });

  it('drops a swing that a room change interrupts', () => {
    go(8, 4);
    t.press('KeyF');
    t.game.teleport('dev', 2, 2);
    t.run(2);
    expect(t.game.getState().whip.cracks).toBe(0);
    go(5, 5);
    expect(t.bot('juno').activity.mode).toBe('slacking');
  });

  it('sends a wanderer back to the home spot', () => {
    t.game.teleport('dev', 8, 4);
    t.run(20);
    expect(t.bot('gigi').activity).toMatchObject({ mode: 'slacking', slack: 'shuffle' });
    const { x, y } = t.bot('gigi');
    const spots = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [Math.floor(x) + dx!, Math.floor(y) + dy!] as const);
    expect(spots.some(([sx, sy]) => t.game.teleport('dev', sx, sy) && !(sx === 6 && sy === 3))).toBe(true);
    t.run(STEP);
    t.press('KeyF');
    t.run(0.4);
    expect(t.bot('gigi').activity.mode).toBe('startled');
    t.game.teleport('dev', 1, 6);
    t.run(5);
    expect(t.bot('gigi')).toMatchObject({ x: 6.5, y: 3.5, activity: { mode: 'hustling' } });
  });

  it('resets the counter together with the progress', () => {
    go(8, 4);
    t.press('KeyF');
    t.run(0.3);
    t.game.resetProgress();
    expect(t.game.getState().whip.productivity).toBe(0);
    expect(t.ui.setProductivity).toHaveBeenLastCalledWith(0);
  });

  it('has a debug switch for slacking and hands out copies of the state', () => {
    expect(t.game.slack('dot', 'phone')).toBe(true);
    expect(t.bot('dot').activity).toMatchObject({ mode: 'slacking', slack: 'phone' });
    expect(t.game.slack('dot', 'shuffle')).toBe(true);
    expect(t.bot('dot').activity.slack).toBe('phone');
    expect(t.game.slack('gigi')).toBe(true);
    expect(t.game.slack('nobody')).toBe(false);
    expect(t.game.slack('dot', 'dance' as never)).toBe(false);
    t.game.getState().npcs[0]!.activity.mode = 'working';
    expect(t.bot('dot').activity.mode).toBe('slacking');
  });
});

describe('the real office', () => {
  it('starts with a slacker within reach wherever slackers work, and somebody diligent in the office', () => {
    const t = setup(world);
    t.game.start();
    let diligent = 0;
    let rooms = 0;
    for (const map of Object.values(world.maps)) {
      expect(t.game.teleport(map.id, map.spawn.x, map.spawn.y)).toBe(true);
      const { npcs } = t.game.getState();
      diligent += npcs.filter((n) => n.activity.diligent).length;
      const slackers = npcs.filter((n) => n.activity.mode === 'slacking');
      expect(slackers, map.id).toHaveLength(map.npcs.some((n) => slackHabits(n.id).length > 0) ? 1 : 0);
      if (slackers.length === 0) continue;
      rooms += 1;
      const { id, x, y } = slackers[0]!;
      expect(slackHabits(id).length).toBeGreaterThan(0);
      const spots = [-2, -1, 0, 1, 2].flatMap((dx) => [-2, -1, 1, 2].map((dy) => [Math.floor(x) + dx, Math.floor(y) + dy] as const));
      const whipped = spots.some(([sx, sy]) => {
        if (!t.game.teleport(map.id, sx, sy)) return false;
        t.run(STEP);
        return t.game.getState().whip.target === id;
      });
      expect(whipped, `${id} can be reached`).toBe(true);
      t.press('KeyF');
      t.run(1);
      expect(t.game.getState().whip.last, id).toMatchObject({ botId: id, reaction: 'startled' });
    }
    expect(diligent).toBeGreaterThanOrEqual(4);
    expect(rooms).toBeGreaterThanOrEqual(5);
  });
});
