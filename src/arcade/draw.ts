import { BALL, BRICK_H, BRICK_W, PADDLE_H, PADDLE_W, PADDLE_Y, type BricksGame } from './bricks';
import { ROW_COLORS, type Effects } from './effects';
import type { ArcadeGame } from './session';
import { BIG_ROCK, SHOT_H, SHOT_W, type ShooterGame } from './shooter';
import { SNAKE_CELL, SNAKE_COLS, SNAKE_ROWS, type Cell, type SnakeGame } from './snake';
import { VIEW_H, VIEW_W, type GameId } from './types';

const SHIP = [
  '......w......',
  '.....www.....',
  '.....wcw.....',
  '....wcccw....',
  '....wwwww....',
  '..m.wwwww.m..',
  '..mwwwwwwwm..',
  'mmwwwwwwwwwmm',
  'mwww.www.wwwm',
  'mm...o.o...mm',
  '.....y.y.....',
];
const SHIP_COLORS: Readonly<Record<string, string>> = {
  w: '#e8f1ff',
  c: '#37e6ff',
  m: '#ff4fd8',
  o: '#ff9a3c',
  y: '#ffe26a',
};

const SMALL = [
  '...gggg...',
  '.ggllgggg.',
  '.gllgggddg',
  'gglgggggdg',
  'gggggddggg',
  'ggdggddggg',
  'gdddggggdg',
  '.gdggggddg',
  '.ggggdddg.',
  '...gggg...',
];
const ROCK_COLORS: Readonly<Record<string, string>> = { g: '#9a8a80', l: '#c9bab0', d: '#62544e' };

const FLASH_COLORS: Readonly<Record<string, string>> = { g: '#ffffff', l: '#ffffff', d: '#ffe26a' };

/** Small digits for the points, three pixels wide. Each number holds the five rows of one digit. */
const DIGITS: Readonly<Record<string, readonly number[]>> = {
  '+': [0, 2, 7, 2, 0],
  '0': [7, 5, 5, 5, 7],
  '1': [2, 6, 2, 2, 7],
  '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 7, 1, 7],
  '4': [5, 5, 7, 1, 1],
  '5': [7, 4, 7, 1, 7],
};

/** Pictures for the game picker, in the colors of the games. */
const ICONS: Readonly<Record<GameId, readonly string[]>> = {
  snake: [
    '............',
    '.gggggggg...',
    '.gggggggg...',
    '.......gg...',
    '.......gg...',
    '.gggggggg...',
    '.gggggggg...',
    '.gg.........',
    '.gg.....pp..',
    '.ggggl.pwpp.',
    '.ggggl.pppp.',
    '........pp..',
  ],
  bricks: [
    'ppp.ppp.ppp.',
    'ppp.ppp.ppp.',
    '............',
    '.ooo.ooo.ooo',
    '.ooo.ooo.ooo',
    '............',
    '.......ww...',
    '.......ww...',
    '............',
    '............',
    '...yyyyyy...',
    '...bbbbbb...',
  ],
  shooter: [
    '..rr....y...',
    '.rlrr...y...',
    '.rrrd.......',
    '..rd........',
    '......w.....',
    '......w.....',
    '.....wcw....',
    '.....wcw....',
    '....wwwww...',
    '..pwwwwwwwp.',
    '..pww.w.wwp.',
    '.....o.o....',
  ],
};
const ICON_COLORS: Readonly<Record<string, string>> = {
  g: '#6dff8f', l: '#c6ffd3', p: '#ff4fd8', w: '#ffffff', o: '#ff9a3c', y: '#ffe394', b: '#e4a93a', c: '#37e6ff', r: '#9a8a80', d: '#62544e',
};
export const ICON_SIZE = 12;

type Ctx = CanvasRenderingContext2D;

function rect(ctx: Ctx, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}

function sprite(ctx: Ctx, rows: readonly string[], colors: Readonly<Record<string, string>>, x: number, y: number, size: number): void {
  const pixel = size / rows[0]!.length;
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const color = colors[row[i]!];
      if (color) rect(ctx, color, Math.round(x) + Math.floor(i * pixel), Math.round(y) + Math.floor(j * pixel), Math.ceil(pixel), Math.ceil(pixel));
    }
  });
}

/** One smooth piece of cable from one cell to another beside it. */
function cable(ctx: Ctx, color: string, a: Cell, b: Cell): void {
  const size = SNAKE_CELL - 2;
  const x = Math.round(Math.min(a.x, b.x) * SNAKE_CELL);
  const y = Math.round(Math.min(a.y, b.y) * SNAKE_CELL);
  const w = Math.round(Math.abs(a.x - b.x) * SNAKE_CELL);
  const h = Math.round(Math.abs(a.y - b.y) * SNAKE_CELL);
  rect(ctx, color, x + 1, y + 1, size + w, size + h);
}

const between = (a: Cell, b: Cell, t: number): Cell => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function drawSnake(ctx: Ctx, game: SnakeGame, still: boolean): void {
  const cell = SNAKE_CELL;
  for (let y = 0; y < SNAKE_ROWS; y++) {
    for (let x = y % 2; x < SNAKE_COLS; x += 2) rect(ctx, '#0f1b2c', x * cell, y * cell, cell, cell);
  }
  if (!game.won) {
    // A snack: a little donut.
    const sx = game.snack.x * cell;
    const sy = game.snack.y * cell;
    rect(ctx, '#ff4fd8', sx + 3, sy + 2, 6, 8);
    rect(ctx, '#ff4fd8', sx + 2, sy + 3, 8, 6);
    rect(ctx, '#ffd1f2', sx + 3, sy + 3, 2, 2);
    rect(ctx, '#0b1422', sx + 5, sy + 5, 2, 2);
  }
  const { body } = game;
  const t = still ? 1 : game.progress;
  const dead = game.status === 'over' && !game.won;
  const colors = dead ? (['#8a5560', '#a86a76'] as const) : (['#37d96a', '#6dff8f'] as const);
  const last = body[body.length - 1]!;
  if (game.trail && t < 1) cable(ctx, colors[1], between(game.trail, last, t), last);
  for (let i = body.length - 1; i > 1; i--) cable(ctx, colors[1], body[i]!, body[i - 1]!);
  const head = between(body[1]!, body[0]!, t);
  cable(ctx, colors[1], body[1]!, head);
  // Darker rings, so the length is easy to read.
  for (let i = 1; i < body.length; i += 2) rect(ctx, colors[0], body[i]!.x * cell + 3, body[i]!.y * cell + 3, cell - 6, cell - 6);

  const hx = Math.round(head.x * cell);
  const hy = Math.round(head.y * cell);
  rect(ctx, dead ? '#e0a3ad' : '#c6ffd3', hx + 1, hy + 1, cell - 2, cell - 2);
  // The eyes look where it goes.
  const ahead = { up: [0, -2], down: [0, 2], left: [-2, 0], right: [2, 0] }[game.dir];
  const across = ahead[0] === 0 ? [3, 0] : [0, 3];
  for (const side of [-1, 1]) {
    rect(ctx, '#0b1422', hx + 5 + ahead[0]! + across[0]! * side, hy + 5 + ahead[1]! + across[1]! * side, 2, 2);
  }
}

function drawBricks(ctx: Ctx, game: BricksGame, effects: Effects): void {
  for (const { x, y, row, hp } of game.bricks) {
    rect(ctx, ROW_COLORS[row % ROW_COLORS.length]!, x, y, BRICK_W, BRICK_H);
    rect(ctx, 'rgba(255,255,255,0.45)', x, y, BRICK_W, 2);
    rect(ctx, 'rgba(0,0,0,0.3)', x, y + BRICK_H - 2, BRICK_W, 2);
    if (hp > 1) {
      // A steel frame: this one takes two hits.
      rect(ctx, '#f4f7ff', x, y, BRICK_W, 1);
      rect(ctx, '#f4f7ff', x, y + BRICK_H - 1, BRICK_W, 1);
      rect(ctx, '#f4f7ff', x, y, 2, BRICK_H);
      rect(ctx, '#f4f7ff', x + BRICK_W - 2, y, 2, BRICK_H);
    }
  }
  rect(ctx, '#e4a93a', game.paddle, PADDLE_Y, PADDLE_W, PADDLE_H);
  rect(ctx, '#ffe394', game.paddle, PADDLE_Y, PADDLE_W, 2);
  effects.trail.forEach(({ x, y }, i) => {
    ctx.globalAlpha = 0.3 * (1 - i / effects.trail.length);
    rect(ctx, '#37e6ff', x + 1, y + 1, BALL - 2, BALL - 2);
  });
  ctx.globalAlpha = 1;
  rect(ctx, '#ffffff', game.ball.x, game.ball.y, BALL, BALL);
}

function drawShooter(ctx: Ctx, game: ShooterGame, still: boolean): void {
  for (let i = 0; i < 40; i++) {
    const speed = 8 + (i % 3) * 10;
    const y = still ? (i * 53) % VIEW_H : (i * 53 + game.time * speed) % VIEW_H;
    rect(ctx, i % 3 === 2 ? '#c6d6ff' : '#46567a', (i * 97) % VIEW_W, y, 1, 1);
  }
  for (const shot of game.shots) rect(ctx, '#ffe26a', shot.x, shot.y, SHOT_W, SHOT_H);
  for (const rock of game.rocks) {
    sprite(ctx, SMALL, rock.flash > 0 ? FLASH_COLORS : ROCK_COLORS, rock.x, rock.y, rock.size);
    if (rock.size !== BIG_ROCK || rock.hp > 1 || rock.flash > 0) continue;
    // A glowing crack: one more hit.
    for (const [dx, dy, w, h] of [[8, 3, 2, 4], [6, 7, 4, 2], [6, 9, 2, 3], [9, 11, 2, 4], [8, 11, 2, 2]] as const) {
      rect(ctx, '#ff9a3c', rock.x + dx, rock.y + dy, w, h);
    }
  }
  // Blinks while it cannot be hurt. Without motion it just turns faint.
  const hurt = game.safe > 0 && game.status === 'playing';
  if (hurt && !still && Math.floor(game.safe * 10) % 2 === 0) return;
  if (game.status === 'over') return;
  ctx.globalAlpha = hurt && still ? 0.5 : 1;
  sprite(ctx, SHIP, SHIP_COLORS, game.ship.x, game.ship.y, SHIP[0]!.length);
  ctx.globalAlpha = 1;
}

function drawEffects(ctx: Ctx, effects: Effects): void {
  for (const { x, y, color, size, age, life } of effects.sparks) {
    ctx.globalAlpha = Math.min((1 - age / life) * 2, 1);
    rect(ctx, color, x - size / 2, y - size / 2, size, size);
  }
  ctx.globalAlpha = 1;
  for (const { x, y, text, age } of effects.popups) {
    const width = text.length * 4 - 1;
    const left = Math.round(Math.min(Math.max(x - width / 2, 2), VIEW_W - width - 2));
    const top = Math.round(Math.max(y - 6 - (effects.motion ? age * 16 : 0), 2));
    for (const [color, shift] of [['#07050b', 1], ['#fff8e6', 0]] as const) {
      [...text].forEach((letter, i) => {
        DIGITS[letter]?.forEach((bits, j) => {
          for (let k = 0; k < 3; k++) if (bits & (4 >> k)) rect(ctx, color, left + i * 4 + k + shift, top + j + shift, 1, 1);
        });
      });
    }
  }
}

export function drawIcon(ctx: Ctx, id: GameId): void {
  sprite(ctx, ICONS[id], ICON_COLORS, 0, 0, ICON_SIZE);
}

/** Draws the playing field. Words are left to the page, which keeps them sharp. */
export function drawGame(ctx: Ctx, game: ArcadeGame | null, effects: Effects): void {
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  rect(ctx, '#0b1422', 0, 0, VIEW_W, VIEW_H);
  if (!game) return;
  const still = !effects.motion;
  // A short shake after a bad hit, fading out.
  if (effects.shake > 0) {
    const reach = effects.shake > 0.15 ? 2 : 1;
    const beat = Math.floor(effects.shake * 40);
    ctx.setTransform(1, 0, 0, 1, beat % 2 ? reach : -reach, beat % 4 < 2 ? 1 : -1);
  }
  if (game.kind === 'snake') drawSnake(ctx, game, still);
  else if (game.kind === 'bricks') drawBricks(ctx, game, effects);
  else drawShooter(ctx, game, still);
  drawEffects(ctx, effects);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
