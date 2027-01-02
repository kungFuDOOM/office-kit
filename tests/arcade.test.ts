import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BricksGame, BRICK_H, LIVES, PADDLE_W, PADDLE_Y } from '../src/arcade/bricks';
import { addCabinets } from '../src/arcade/cabinets';
import { Effects } from '../src/arcade/effects';
import { HighScores } from '../src/arcade/scores';
import { ArcadeSession, RESUME_TIME } from '../src/arcade/session';
import { DODGE_POINTS, ShooterGame, SHIP_LIVES, SMALL_ROCK, BIG_ROCK } from '../src/arcade/shooter';
import { LAST_CHANCE, SnakeGame, SNACK_POINTS, SNAKE_COLS, SNAKE_ROWS } from '../src/arcade/snake';
import { idleInput, RESTART_DELAY, VIEW_H, VIEW_W, type ArcadeInput, type Dir } from '../src/arcade/types';
import { ArcadeAudio } from '../src/audio/arcade';
import type { StorageLike } from '../src/state/progress';
import { padDirs } from '../src/ui/arcade';
import { parseWorld } from '../src/world/loader';
import { validateWorld } from '../src/world/validate';
import { seededRng } from './helpers';

const input = (extra: Partial<ArcadeInput> = {}): ArcadeInput => ({ ...idleInput(), ...extra });
const go = input({ action: true });

function memory(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('Cable Snake', () => {
  const started = (): SnakeGame => {
    const game = new SnakeGame(seededRng(1));
    game.update(0, go);
    game.snack = { x: 0, y: 0 };
    return game;
  };
  const step = (game: SnakeGame, ...turns: Dir[]): void => game.update(game.interval, input({ turns }));

  it('waits for a start, then moves and turns', () => {
    const game = new SnakeGame(seededRng(1));
    game.update(1, input());
    expect(game.status).toBe('ready');
    expect(game.body[0]).toEqual({ x: 5, y: 7 });
    game.update(0, go);
    step(game);
    expect(game.body[0]).toEqual({ x: 6, y: 7 });
    step(game, 'up');
    expect(game.body[0]).toEqual({ x: 6, y: 6 });
    expect(game.body).toHaveLength(3);
  });

  it('cannot turn back on itself', () => {
    const game = started();
    step(game, 'left');
    expect(game.body[0]).toEqual({ x: 6, y: 7 });
    expect(game.status).toBe('playing');
  });

  it('grows, scores and speeds up on a snack, which moves to a free cell', () => {
    const game = started();
    const before = game.interval;
    game.snack = { x: 6, y: 7 };
    step(game);
    expect(game.score).toBe(SNACK_POINTS);
    expect(game.body).toHaveLength(4);
    expect(game.interval).toBeLessThan(before);
    expect(game.body).not.toContainEqual(game.snack);
  });

  it('dies on the wall', () => {
    const game = started();
    for (let i = 0; i < SNAKE_COLS; i++) step(game);
    expect(game.status).toBe('over');
    expect(game.body[0]!.x).toBe(SNAKE_COLS - 1);
  });

  it('dies on itself, but may follow its own tail', () => {
    const square = [{ x: 5, y: 5 }, { x: 5, y: 6 }, { x: 6, y: 6 }, { x: 6, y: 5 }];
    const game = started();
    game.body = square.map((cell) => ({ ...cell }));
    game.dir = 'up';
    step(game, 'right');
    expect(game.status).toBe('playing');
    game.body = [...square, { x: 7, y: 5 }];
    game.dir = 'up';
    step(game, 'right');
    game.update(LAST_CHANCE, input());
    expect(game.status).toBe('over');
  });

  it('takes two quick turns from the same moment, in order', () => {
    const game = started();
    step(game, 'up', 'left');
    expect(game.body[0]).toEqual({ x: 5, y: 6 });
    step(game);
    expect(game.body[0]).toEqual({ x: 4, y: 6 });
  });

  it('gives a last chance to turn away from a wall', () => {
    const atWall = (): SnakeGame => {
      const game = started();
      while (game.body[0]!.x < SNAKE_COLS - 1) step(game);
      game.update(game.interval + LAST_CHANCE / 2, input());
      expect(game.status).toBe('playing');
      return game;
    };
    const saved = atWall();
    saved.update(0.001, input({ turns: ['up'] }));
    expect(saved.status).toBe('playing');
    expect(saved.body[0]).toEqual({ x: SNAKE_COLS - 1, y: 6 });
    const late = atWall();
    late.update(LAST_CHANCE, input());
    expect(late.status).toBe('over');
    expect(late.progress).toBe(1);
  });

  it('gets faster evenly, down to a limit', () => {
    const game = started();
    const steps = [game.interval];
    for (let i = 0; i < 40; i++) {
      game.body = [{ x: 5, y: 7 }, { x: 4, y: 7 }, { x: 3, y: 7 }];
      game.snack = { x: 6, y: 7 };
      step(game);
      steps.push(game.interval);
    }
    steps.slice(1).forEach((time, i) => expect(time).toBeLessThanOrEqual(steps[i]!));
    expect(steps[40]).toBe(steps[39]);
    expect(steps[40]).toBeGreaterThan(0.06);
  });

  it('wins on a full board', () => {
    const game = started();
    const cells = [];
    for (let y = 0; y < SNAKE_ROWS; y++) {
      for (let i = 0; i < SNAKE_COLS; i++) cells.push({ x: y % 2 ? SNAKE_COLS - 1 - i : i, y });
    }
    game.snack = cells.shift()!;
    game.body = cells;
    game.dir = 'left';
    step(game);
    expect(game.won).toBe(true);
    expect(game.status).toBe('over');
    expect(game.score).toBe(SNACK_POINTS);
  });

  it('restarts only after a moment', () => {
    const game = started();
    game.score = 50;
    while (game.status === 'playing') step(game);
    game.update(0, go);
    expect(game.status).toBe('over');
    game.update(RESTART_DELAY, go);
    expect(game.status).toBe('playing');
    expect(game.score).toBe(0);
    expect(game.body).toHaveLength(3);
  });
});

describe('Desk Breaker', () => {
  const started = (): BricksGame => {
    const game = new BricksGame(seededRng(2));
    game.update(0, go);
    return game;
  };

  it('moves the paddle within the screen and carries the ball', () => {
    const game = new BricksGame(seededRng(2));
    game.update(5, input({ left: true }));
    expect(game.paddle).toBe(0);
    expect(game.ball.x).toBeLessThan(PADDLE_W);
    game.update(0, input({ dragX: 1000 }));
    expect(game.paddle).toBe(VIEW_W - PADDLE_W);
  });

  it('launches the ball upward', () => {
    const game = started();
    expect(game.serving).toBe(false);
    expect(game.ball.vy).toBeLessThan(0);
  });

  it('breaks a brick, scores and bounces', () => {
    const game = started();
    const count = game.bricks.length;
    const brick = game.bricks[count - 1]!;
    game.ball = { x: brick.x + 5, y: brick.y + BRICK_H + 1, vx: 0, vy: -100 };
    game.update(0.03, input());
    expect(game.bricks).toHaveLength(count - 1);
    expect(game.score).toBeGreaterThan(0);
    expect(game.ball.vy).toBeGreaterThan(0);
  });

  it('bounces off the paddle toward the side it hit', () => {
    const game = started();
    game.ball = { x: game.paddle + PADDLE_W - 4, y: PADDLE_Y - 5, vx: 0, vy: 100 };
    game.update(0.02, input());
    expect(game.ball.vy).toBeLessThan(0);
    expect(game.ball.vx).toBeGreaterThan(0);
  });

  it('bounces back from a wall of bricks wherever it hits, without turning sideways', () => {
    for (let x = 60; x < 150; x++) {
      for (const vx of [-80, -40, 40, 80]) {
        const game = started();
        const count = game.bricks.length;
        game.ball = { x, y: 70, vx, vy: -90 };
        for (let i = 0; i < 60 && game.bricks.length === count; i++) game.update(1 / 60, input());
        expect(game.bricks).toHaveLength(count - 1);
        expect(game.ball.vy).toBeGreaterThan(0);
        expect(Math.sign(game.ball.vx)).toBe(Math.sign(vx));
      }
    }
  });

  it('saves the ball with a paddle that arrives at the last moment', () => {
    const game = started();
    game.paddle = 100;
    game.ball = { x: 92, y: PADDLE_Y - 2, vx: 0, vy: 100 };
    game.update(1 / 60, input({ dragX: -12 }));
    expect(game.ball.vy).toBeLessThan(0);
  });

  it('speeds up during a rally and starts over calmly after a lost ball', () => {
    const game = started();
    const calm = game.speed;
    const brick = game.bricks[game.bricks.length - 1]!;
    game.ball = { x: brick.x + 5, y: brick.y + BRICK_H + 1, vx: 0, vy: -calm };
    game.update(0.03, input());
    expect(game.speed).toBeGreaterThan(calm);
    expect(Math.hypot(game.ball.vx, game.ball.vy)).toBeCloseTo(game.speed);
    game.ball = { x: 0, y: VIEW_H, vx: 0, vy: 100 };
    game.update(0.02, input());
    expect(game.serving).toBe(true);
    expect(game.speed).toBe(calm);
  });

  it('needs two hits for a framed brick, and pays once', () => {
    const game = started();
    game.bricks = [{ ...game.bricks[0]!, hp: 2 }, game.bricks[39]!];
    const brick = game.bricks[0]!;
    const hit = (): void => {
      game.ball = { x: brick.x + 5, y: brick.y + BRICK_H + 1, vx: 0, vy: -100 };
      game.update(0.02, input());
    };
    hit();
    expect(game.score).toBe(0);
    expect(game.bricks).toHaveLength(2);
    hit();
    expect(game.score).toBe(50);
    expect(game.bricks).toHaveLength(1);
  });

  it('loses lives, ends, and restarts', () => {
    const game = started();
    for (let i = 0; i < LIVES; i++) {
      game.update(0, go);
      game.ball = { x: 0, y: VIEW_H, vx: 0, vy: 100 };
      game.update(0.02, input());
    }
    expect(game.lives).toBe(0);
    expect(game.status).toBe('over');
    game.update(1, go);
    expect(game.status).toBe('playing');
    expect(game.lives).toBe(LIVES);
  });

  it('brings a faster level when the desk is clear', () => {
    const game = started();
    const speed = game.speed;
    game.bricks = [game.bricks[0]!];
    const brick = game.bricks[0]!;
    game.ball = { x: brick.x + 5, y: brick.y + BRICK_H + 1, vx: 0, vy: -100 };
    game.update(0.03, input());
    expect(game.level).toBe(2);
    expect(game.bricks.length).toBeGreaterThan(1);
    expect(game.serving).toBe(true);
    expect(game.speed).toBeGreaterThan(speed);
  });
});

describe('Star Shift', () => {
  const started = (): ShooterGame => {
    const game = new ShooterGame(seededRng(3));
    game.update(0, go);
    return game;
  };
  const rock = (x: number, y: number, size = SMALL_ROCK) => ({ x, y, size, speed: 0, drift: 0, flash: 0, hp: size === BIG_ROCK ? 2 : 1 });

  it('moves the ship within its area', () => {
    const game = started();
    game.update(0.1, input({ left: true }));
    expect(game.ship.x).toBeLessThan((VIEW_W - 13) / 2);
    game.update(0, input({ dragX: -1000, dragY: -1000 }));
    expect(game.ship.x).toBe(0);
    expect(game.ship.y).toBeGreaterThan(0);
  });

  it('shoots rocks, a big one twice', () => {
    const game = started();
    game.rocks = [rock(game.ship.x, 60, BIG_ROCK)];
    for (let i = 0; i < 90; i++) game.update(1 / 60, input({ fire: i < 40 }));
    expect(game.score).toBe(30);
  });

  it('keeps a tap that came too early for the next shot', () => {
    const game = started();
    game.update(1 / 60, go);
    game.update(1 / 60, go);
    expect(game.shots).toHaveLength(1);
    for (let i = 0; i < 20; i++) game.update(1 / 60, input());
    expect(game.shots).toHaveLength(2);
  });

  it('flies no faster at an angle', () => {
    const straight = started();
    const angled = started();
    const from = { ...straight.ship, y: 120 };
    straight.ship = { ...from };
    angled.ship = { ...from };
    straight.update(0.1, input({ left: true }));
    angled.update(0.1, input({ left: true, up: true }));
    const moved = (game: ShooterGame): number => Math.hypot(game.ship.x - from.x, game.ship.y - from.y);
    expect(moved(angled)).toBeCloseTo(moved(straight));
  });

  it('lets the empty corner of a rock pass', () => {
    const game = started();
    game.rocks = [rock(game.ship.x + 2 - BIG_ROCK + 2, game.ship.y + 2 - BIG_ROCK + 2, BIG_ROCK)];
    game.update(1 / 60, input());
    expect(game.lives).toBe(SHIP_LIVES);
  });

  it('keeps drifting rocks on the screen', () => {
    const game = started();
    game.rocks = [{ ...rock(1, 20), drift: -60 }, { ...rock(VIEW_W - SMALL_ROCK - 1, 20), drift: 60 }];
    for (let i = 0; i < 30; i++) game.update(1 / 60, input());
    expect(game.rocks[0]!.drift).toBeGreaterThan(0);
    expect(game.rocks[1]!.drift).toBeLessThan(0);
  });

  it('is hurt once by a crash, then safe for a while, and ends', () => {
    const game = started();
    for (let i = 0; i < SHIP_LIVES; i++) {
      game.safe = 0;
      game.rocks = [rock(game.ship.x, game.ship.y), rock(game.ship.x, game.ship.y)];
      game.update(1 / 60, input());
      expect(game.lives).toBe(SHIP_LIVES - i - 1);
    }
    expect(game.status).toBe('over');
    game.update(1, go);
    expect(game.status).toBe('playing');
    expect(game.lives).toBe(SHIP_LIVES);
    expect(game.rocks).toEqual([]);
  });

  it('pays for a dodged rock and spawns new ones', () => {
    const game = started();
    game.rocks = [rock(0, VIEW_H)];
    game.update(1 / 60, input());
    expect(game.score).toBe(DODGE_POINTS);
    for (let i = 0; i < 60; i++) game.update(1 / 60, input());
    expect(game.rocks.length).toBeGreaterThan(0);
  });
});

describe('the arcade visit', () => {
  it('keeps high scores per game, and survives a broken storage', () => {
    const storage = memory();
    expect(new HighScores(storage).submit('snake', 40)).toBe(true);
    const scores = new HighScores(storage);
    expect(scores.get('snake')).toBe(40);
    expect(scores.get('bricks')).toBe(0);
    expect(scores.submit('snake', 30)).toBe(false);
    const broken = (): never => {
      throw new Error('blocked');
    };
    const blocked = new HighScores({ getItem: broken, setItem: broken, removeItem: broken });
    expect(blocked.get('shooter')).toBe(0);
    expect(blocked.submit('shooter', 10)).toBe(true);
    expect(blocked.get('shooter')).toBe(10);
  });

  it('never writes a lower score over a better one from another tab', () => {
    const storage = memory();
    const here = new HighScores(storage);
    expect(here.get('snake')).toBe(0);
    new HighScores(storage).submit('snake', 100);
    expect(here.submit('snake', 50)).toBe(false);
    expect(new HighScores(storage).get('snake')).toBe(100);
    expect(here.get('snake')).toBe(100);
  });

  it('counts down after a pause, and keeps a turn made meanwhile', () => {
    const session = new ArcadeSession(new HighScores(memory()), seededRng(6));
    session.play('snake');
    session.update(0, go);
    session.pause();
    session.update(0.1, go);
    expect(session.paused).toBe(false);
    const game = session.game as SnakeGame;
    session.update(RESUME_TIME / 2, input({ turns: ['up'] }));
    expect(game.body[0]).toEqual({ x: 5, y: 7 });
    session.pause();
    session.togglePause();
    expect(session.resumeIn).toBe(RESUME_TIME);
    session.update(RESUME_TIME, input());
    session.update(game.interval, input());
    expect(game.body[0]).toEqual({ x: 5, y: 6 });
  });

  it('still calls it a new best when the score was saved along the way', () => {
    const scores = new HighScores(memory());
    scores.submit('snake', 20);
    const session = new ArcadeSession(scores, seededRng(7));
    session.play('snake');
    session.update(0, go);
    const game = session.game as SnakeGame;
    game.score = 30;
    session.update(0, input());
    session.save();
    expect(session.takeEvents().filter(({ cue }) => cue === 'record')).toHaveLength(1);
    while (game.status === 'playing') session.update(0.05, input());
    expect(session.newBest).toBe(true);
    session.update(RESTART_DELAY, go);
    expect(game.status).toBe('playing');
    expect(session.newBest).toBe(false);
  });

  it('picks, pauses, records and goes back', () => {
    const session = new ArcadeSession(new HighScores(memory()), seededRng(4));
    session.open('bricks');
    expect(session.game).toBeNull();
    session.move(1);
    expect(session.selected).toBe('shooter');
    session.move(1);
    expect(session.selected).toBe('snake');
    session.play();
    session.update(0, go);
    session.togglePause();
    const head = { ...(session.game as SnakeGame).body[0]! };
    session.update(1, input());
    expect((session.game as SnakeGame).body[0]).toEqual(head);
    session.togglePause();
    (session.game as SnakeGame).score = 70;
    session.leave();
    expect(session.game).toBeNull();
    expect(session.scores.get('snake')).toBe(70);
  });

  it('marks a new best when a game ends', () => {
    const session = new ArcadeSession(new HighScores(memory()), seededRng(5));
    session.play('shooter');
    session.update(0, go);
    const game = session.game as ShooterGame;
    game.score = 90;
    game.lives = 1;
    game.rocks = [{ x: game.ship.x, y: game.ship.y, size: SMALL_ROCK, speed: 0, drift: 0, flash: 0, hp: 1 }];
    session.update(1 / 60, input());
    expect(session.newBest).toBe(true);
    expect(session.scores.get('shooter')).toBe(90);
  });
});

describe('the arcade controls and effects', () => {
  it('reads a thumb anywhere on the pad', () => {
    expect(padDirs(0.05, 0.05, 'one')).toEqual([]);
    expect(padDirs(0.6, 0.3, 'one')).toEqual(['right']);
    expect(padDirs(-0.2, -0.7, 'one')).toEqual(['up']);
    expect(padDirs(-0.6, 0.6, 'both')).toEqual(['left', 'down']);
    expect(padDirs(0.7, 0.1, 'both')).toEqual(['right']);
    expect(padDirs(-0.4, -0.9, 'sideways')).toEqual(['left']);
  });

  it('leaves only the points without motion', () => {
    const effects = new Effects();
    effects.add({ cue: 'hurt', x: 50, y: 50 });
    expect(effects.sparks.length).toBeGreaterThan(0);
    expect(effects.holds(1)).toBe(true);
    expect(effects.holds(1)).toBe(false);
    for (let i = 0; i < 60; i++) effects.update(1 / 30, null);
    expect([effects.sparks.length, effects.shake]).toEqual([0, 0]);
    effects.motion = false;
    effects.add({ cue: 'hurt', x: 50, y: 50 });
    effects.add({ cue: 'eat', x: 50, y: 50, points: 10 });
    expect([effects.sparks.length, effects.shake, effects.stop, effects.popups.length]).toEqual([0, 0, 0, 1]);
  });

  it('remembers the sound switch, and is silent without Web Audio', () => {
    const storage = memory();
    const audio = new ArcadeAudio(storage);
    expect(audio.muted).toBe(false);
    audio.unlock();
    audio.play('eat');
    audio.sleep();
    audio.toggle();
    expect(new ArcadeAudio(storage).muted).toBe(true);
  });
});

describe('the cabinets in the office', () => {
  const { world } = parseWorld(JSON.parse(readFileSync('public/assets/world.json', 'utf8')));
  const all = Object.values(world.maps).map(addCabinets);

  it('gives every cabinet a game without doubling the Break Room one', () => {
    const games = all.flatMap(({ games }) => [...games]);
    expect(games.sort()).toEqual([
      ['arcade_cabinet', 'shooter'],
      ['play_lab_arcade_l', 'snake'],
      ['play_lab_arcade_r', 'bricks'],
    ]);
    const room = addCabinets(world.maps['breakroom']!);
    expect(room.map.objects).toHaveLength(world.maps['breakroom']!.objects.length);
  });

  it('keeps the world valid, with every cabinet in reach', () => {
    const maps = Object.fromEntries(all.map(({ map }) => [map.id, map]));
    expect(validateWorld({ ...world, maps })).toEqual(validateWorld(world));
  });
});
