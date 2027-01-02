import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STAFF } from '../src/content/staff';
import { Game, type GameDeps } from '../src/game';
import { Input } from '../src/input/input';
import { Progress } from '../src/state/progress';
import { parseWorld } from '../src/world/loader';

const row = (width: number, char: string): string => char.repeat(width);

function room(id: string, extra: object): object {
  const inner = `#${row(10, '.')}#`;
  return {
    id,
    name: id.toUpperCase(),
    width: 12,
    height: 8,
    spawn: { x: 5, y: 4 },
    ground: [row(12, '#'), inner, inner, `#${row(10, '.')}.`, `.${row(10, '.')}#`, inner, inner, row(12, '#')],
    legend: { '#': 'wall', '.': 'wood' },
    ...extra,
  };
}

function setup(lobby: object = {}) {
  const { world } = parseWorld({
    version: 1,
    tileSize: 32,
    startMap: 'lobby',
    characters: {},
    tiles: { wood: { image: 'w.png', solid: false }, wall: { image: 'x.png', solid: true } },
    props: {},
    ui: {},
    maps: {
      lobby: room('lobby', {
        doors: [
          { id: 'a', x: 11, y: 3, w: 1, h: 1, target: 'dev', targetX: 1, targetY: 4, facing: 'right', label: 'Dev' },
        ],
        npcs: [{ id: 'cleo', name: 'F', role: 'r', x: 5, y: 2, facing: 'up', behavior: 'desk', color: '#f00' }],
        objects: [{ id: 'board', x: 2, y: 0, name: 'Board', text: 'Hello board' }],
        ...lobby,
      }),
      dev: room('dev', {
        doors: [
          { id: 'b', x: 0, y: 4, w: 1, h: 1, target: 'lobby', targetX: 10, targetY: 3, facing: 'left', label: 'Lobby' },
        ],
        npcs: [{ id: 'gigi', name: 'D', role: 'r', x: 6, y: 2, facing: 'down', behavior: 'desk', color: '#0f0' }],
      }),
    },
  });
  const ui = {
    applyArt: vi.fn(),
    setLoading: vi.fn(),
    setReady: vi.fn(),
    showError: vi.fn(),
    hideTitle: vi.fn(),
    setProgress: vi.fn(),
    showBanner: vi.fn(),
    setPrompt: vi.fn(),
    showDialogue: vi.fn(),
    finishReveal: vi.fn(() => false),
    hideDialogue: vi.fn(),
    openDirectory: vi.fn(),
    closeDirectory: vi.fn(),
    toast: vi.fn(),
    setFade: vi.fn(),
    openArcade: vi.fn(),
    closeArcade: vi.fn(),
    frameArcade: vi.fn(),
  };
  const touch = { setVisible: vi.fn(), setTalkEnabled: vi.fn(), reset: vi.fn(), setWhipHot: vi.fn() };
  const renderer = { draw: vi.fn(), characterHeight: () => 46 };
  const input = new Input(new EventTarget() as unknown as Window);
  const progress = new Progress(null);
  const game = new Game({ world, ui, touch, renderer, input, progress } as unknown as GameDeps);
  const run = (seconds: number): void => {
    for (let t = 0; t < seconds; t += 1 / 60) game.frame(1 / 60);
  };
  const hold = (x: number, y: number, seconds: number): void => {
    input.setStick(x, y);
    run(seconds);
    input.setStick(0, 0);
    run(1 / 60);
  };
  return { game, ui, touch, input, progress, run, hold };
}

describe('game', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it('waits on the title screen, then starts in the start room', () => {
    t.hold(1, 0, 0.5);
    expect(t.game.getState()).toMatchObject({ mode: 'title', map: 'lobby', player: { x: 5.5, y: 4.5 } });
    t.game.start();
    expect(t.game.getState().mode).toBe('play');
    expect(t.ui.showBanner).toHaveBeenCalledWith('LOBBY');
  });

  it('walks and faces the way it moves', () => {
    t.game.start();
    t.hold(1, 0, 0.5);
    const { player } = t.game.getState();
    expect(player.x).toBeGreaterThan(7);
    expect(player.facing).toBe('right');
    expect(player.moving).toBe(false);
  });

  it('goes through a door once and does not bounce back', () => {
    t.game.start();
    t.game.teleport('lobby', 10, 3);
    t.input.setStick(1, 0);
    t.run(1);
    expect(t.game.getState().map).toBe('dev');
    t.input.setStick(0, 0);
    t.run(2);
    expect(t.game.getState()).toMatchObject({ map: 'dev', mode: 'play' });
    expect(t.ui.showBanner).toHaveBeenLastCalledWith('DEV');
    t.hold(-1, 0, 1);
    t.hold(-1, 0, 1);
    expect(t.game.getState().map).toBe('lobby');
  });

  it('talks, freezes the player, records the coworker and cycles lines', () => {
    t.game.start();
    t.game.teleport('lobby', 5, 3);
    t.run(0.1);
    expect(t.game.getState().nearby).toMatchObject({ kind: 'npc', id: 'cleo' });
    const lines = STAFF['cleo']!.lines;
    const heard: (string | undefined)[] = [];
    for (let i = 0; i <= lines.length; i++) {
      t.input.pressInteract();
      t.run(0.05);
      const state = t.game.getState();
      expect(state.dialogue.open).toBe(true);
      expect(state.npcs[0]).toMatchObject({ facing: 'down', mode: 'talk' });
      expect(state.player.facing).toBe('up');
      heard.push(state.dialogue.text);
      t.hold(0, 1, 0.3);
      expect(t.game.getState().player.y).toBe(3.5);
      t.input.pressInteract();
      t.run(0.05);
      expect(t.game.getState().dialogue.open).toBe(false);
    }
    expect(heard).toEqual([...lines, lines[0]]);
    expect(t.game.getState().met).toEqual(['cleo']);
    expect(t.ui.toast).toHaveBeenCalledTimes(1);
  });

  it('inspects objects without counting them as coworkers', () => {
    t.game.start();
    t.game.teleport('lobby', 2, 1);
    t.run(0.05);
    t.input.pressInteract();
    t.run(0.05);
    expect(t.game.getState().dialogue).toMatchObject({ kind: 'object', text: 'Hello board' });
    expect(t.game.getState().met).toEqual([]);
  });

  it('lets the player squeeze past a coworker instead of being walled in', () => {
    t.game.start();
    t.game.teleport('lobby', 5, 3);
    t.hold(0, -1, 0.5);
    expect(t.game.getState().player.y).toBeGreaterThan(2.5);
    t.hold(0, -1, 1);
    expect(t.game.getState().player.y).toBeLessThan(2.4);
  });

  it('opens the directory with every coworker and their room', () => {
    t.game.start();
    t.input.pressDirectory();
    t.run(0.05);
    expect(t.game.getState().mode).toBe('directory');
    const [entries, rooms] = t.ui.openDirectory.mock.calls[0] as unknown as [
      { id: string; mapName: string }[],
      { id: string; current: boolean; exits: string[] }[],
    ];
    expect(entries.map((e) => [e.id, e.mapName])).toEqual([
      ['cleo', 'LOBBY'],
      ['gigi', 'DEV'],
    ]);
    expect(rooms[0]).toMatchObject({ id: 'lobby', current: true, exits: ['DEV'] });
    t.input.pressCancel();
    t.run(0.05);
    expect(t.game.getState().mode).toBe('play');
  });

  it('refuses bad teleports', () => {
    expect(t.game.teleport('lobby', 5, 3)).toBe(false);
    t.game.start();
    expect(t.game.teleport('nowhere', 1, 1)).toBe(false);
    expect(t.game.teleport('lobby', 0, 0)).toBe(false);
    expect(t.game.teleport('lobby', NaN, 1)).toBe(false);
  });
});

describe('arcade cabinets', () => {
  it('opens the arcade, holds the office still, and closes again', () => {
    const t = setup({
      props: [{ id: 'lab_arcade_r', type: 'arcade_cabinet', x: 5.5, y: 3.5 }],
    });
    t.game.start();
    t.run(0.1);
    expect(t.ui.setPrompt.mock.lastCall![0]).toBe('E  Play Retro Arcade Cabinet');
    expect(t.touch.setTalkEnabled).toHaveBeenLastCalledWith(true, 'Play');

    t.input.pressInteract();
    t.run(0.1);
    expect(t.game.getState().mode).toBe('arcade');
    expect(t.ui.openArcade).toHaveBeenCalledWith('bricks');
    expect(t.ui.showDialogue).not.toHaveBeenCalled();
    expect(t.touch.setVisible).toHaveBeenLastCalledWith(false);
    expect(t.ui.frameArcade).toHaveBeenCalled();

    const before = t.game.getState().player;
    t.input.pressWhip();
    t.hold(1, 0, 0.5);
    expect(t.game.getState().player).toEqual(before);
    expect(t.game.getState().whip.cracks).toBe(0);

    t.game.closeArcade();
    expect(t.game.getState().mode).toBe('play');
    expect(t.ui.closeArcade).toHaveBeenCalled();
    expect(t.touch.setVisible).toHaveBeenLastCalledWith(true);
  });
});
