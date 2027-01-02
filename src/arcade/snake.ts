import { RESTART_DELAY, VIEW_W, type ArcadeEvent, type ArcadeInput, type Dir, type Rng, type Status } from './types';

export const SNAKE_COLS = 20;
export const SNAKE_ROWS = 14;
export const SNACK_POINTS = 10;
export const SNAKE_CELL = VIEW_W / SNAKE_COLS;
const START_STEP = 0.155;
const FASTEST_STEP = 0.078;
/** Each snack takes this share off the step, so the speed creeps up evenly. */
const SPEED_UP = 0.97;
/** A snake about to crash waits this long, so a turn that is a touch late still counts. */
export const LAST_CHANCE = 0.09;

export interface Cell {
  x: number;
  y: number;
}

const STEP: Readonly<Record<Dir, Cell>> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITE: Readonly<Record<Dir, Dir>> = { up: 'down', down: 'up', left: 'right', right: 'left' };

export class SnakeGame {
  readonly kind = 'snake';
  status: Status = 'ready';
  score = 0;
  /** Head first. */
  body: Cell[] = [];
  dir: Dir = 'right';
  snack: Cell = { x: 0, y: 0 };
  /** Seconds between two steps. */
  interval = START_STEP;
  /** The cell the tail left last, for a smooth picture. Null after growing. */
  trail: Cell | null = null;
  /** The board is full, there is nothing left to eat. */
  won = false;
  /** Seconds since the game ended. */
  overFor = 0;
  readonly events: ArcadeEvent[] = [];
  private moved = false;
  private waited = false;
  private turns: Dir[] = [];
  private wait = 0;

  constructor(private readonly rng: Rng = Math.random) {
    this.reset();
  }

  /** How far the picture is between the last step and this one, from 0 to 1. */
  get progress(): number {
    return this.moved && this.status !== 'over' ? Math.min(this.wait / this.interval, 1) : 1;
  }

  reset(): void {
    this.status = 'ready';
    this.score = 0;
    this.body = [
      { x: 5, y: 7 },
      { x: 4, y: 7 },
      { x: 3, y: 7 },
    ];
    this.dir = 'right';
    this.turns = [];
    this.interval = START_STEP;
    this.wait = 0;
    this.overFor = 0;
    this.trail = null;
    this.won = false;
    this.moved = false;
    this.waited = false;
    this.placeSnack();
  }

  update(dt: number, input: ArcadeInput): void {
    if (this.status === 'over') {
      this.overFor += dt;
      if (!input.action || this.overFor < RESTART_DELAY) return;
      this.reset();
      this.begin();
      return;
    }
    for (const dir of input.turns) this.queue(dir);
    if (this.status === 'ready') {
      if (input.action || input.turns.length > 0) this.begin();
      return;
    }
    this.wait += dt;
    while (this.status === 'playing' && this.wait >= this.interval) {
      if (this.crashes(this.ahead())) {
        this.waited = true;
        if (this.wait < this.interval + LAST_CHANCE) return;
      }
      // A turn that saved the snake starts a fresh step, without hurrying to catch up.
      this.wait = this.waited ? 0 : this.wait - this.interval;
      this.waited = false;
      this.step();
    }
  }

  private begin(): void {
    this.status = 'playing';
    this.emit('start', this.body[0]!);
  }

  private emit(cue: ArcadeEvent['cue'], { x, y }: Cell, points?: number): void {
    this.events.push({ cue, x: (x + 0.5) * SNAKE_CELL, y: (y + 0.5) * SNAKE_CELL, points });
  }

  /** Keeps up to two turns, so a quick corner is not lost between two steps. Turning back is not a turn. */
  private queue(dir: Dir): void {
    const last = this.turns[this.turns.length - 1] ?? this.dir;
    if (dir !== last && dir !== OPPOSITE[last] && this.turns.length < 2) this.turns.push(dir);
  }

  /** The cell the next step leads to. */
  private ahead(): Cell {
    const { x, y } = STEP[this.turns[0] ?? this.dir];
    const head = this.body[0]!;
    return { x: head.x + x, y: head.y + y };
  }

  private crashes({ x, y }: Cell): boolean {
    if (x < 0 || y < 0 || x >= SNAKE_COLS || y >= SNAKE_ROWS) return true;
    // The tail moves out of the way, and a snack is never on the snake.
    return this.body.slice(0, -1).some((cell) => cell.x === x && cell.y === y);
  }

  private step(): void {
    const next = this.ahead();
    this.dir = this.turns.shift() ?? this.dir;
    if (this.crashes(next)) {
      this.status = 'over';
      this.emit('crash', this.body[0]!);
      this.emit('over', this.body[0]!);
      return;
    }
    const eats = next.x === this.snack.x && next.y === this.snack.y;
    this.moved = true;
    this.trail = eats ? null : this.body[this.body.length - 1]!;
    this.body = [next, ...(eats ? this.body : this.body.slice(0, -1))];
    if (!eats) return;
    this.score += SNACK_POINTS;
    this.interval = Math.max(this.interval * SPEED_UP, FASTEST_STEP);
    this.emit('eat', next, SNACK_POINTS);
    this.placeSnack();
  }

  private placeSnack(): void {
    const taken = new Set(this.body.map(({ x, y }) => y * SNAKE_COLS + x));
    const free = SNAKE_COLS * SNAKE_ROWS - taken.size;
    // A full board is a won game.
    if (free <= 0) {
      this.status = 'over';
      this.won = true;
      this.emit('over', this.body[0]!);
      return;
    }
    let skip = Math.min(Math.floor(this.rng() * free), free - 1);
    for (let i = 0; i < SNAKE_COLS * SNAKE_ROWS; i++) {
      if (taken.has(i) || skip-- > 0) continue;
      this.snack = { x: i % SNAKE_COLS, y: Math.floor(i / SNAKE_COLS) };
      return;
    }
  }
}
