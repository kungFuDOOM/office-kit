import { RESTART_DELAY, VIEW_H, VIEW_W, type ArcadeEvent, type ArcadeInput, type Rng, type Status } from './types';

export const PADDLE_W = 36;
export const PADDLE_H = 5;
export const PADDLE_Y = VIEW_H - 12;
export const BALL = 4;
export const BRICK_COLS = 8;
export const BRICK_ROWS = 5;
export const BRICK_W = 27;
export const BRICK_H = 8;
const BRICK_GAP = 2;
const BRICK_LEFT = (VIEW_W - BRICK_COLS * BRICK_W - (BRICK_COLS - 1) * BRICK_GAP) / 2;
const BRICK_TOP = 16;
export const LIVES = 3;
const PADDLE_SPEED = 225;
const BASE_SPEED = 135;
const TOP_SPEED = 250;
/** Every level starts this much faster than the first one did. */
const LEVEL_SPEED_UP = 0.08;
/** Every brick since the last serve makes the ball this much faster, up to a limit. */
const RALLY_SPEED_UP = 0.014;
const RALLY_LIMIT = 0.5;
/** Steepest bounce off the paddle, from straight up, in radians. */
const MAX_ANGLE = 1.1;

/** One picture per level, over and over. `#` is a brick, `O` one that takes two hits. */
const LAYOUTS: readonly (readonly string[])[] = [
  ['########', '########', '########', '########', '########'],
  ['#O#..#O#', '########', '##.##.##', '########', '.######.'],
  ['...OO...', '..####..', '.######.', '########', '########'],
  ['O#O#O#O#', '#.#.#.#.', '.#.#.#.#', '#.#.#.#.', '########'],
  ['OOOOOOOO', '#......#', '#.####.#', '#......#', '########'],
];

export interface Brick {
  x: number;
  y: number;
  row: number;
  /** Hits it still takes. */
  hp: number;
}

export class BricksGame {
  readonly kind = 'bricks';
  status: Status = 'ready';
  score = 0;
  lives = LIVES;
  level = 1;
  /** Left edge of the paddle. */
  paddle = 0;
  /** Top left corner of the ball. */
  ball = { x: 0, y: 0, vx: 0, vy: 0 };
  /** The ball waits on the paddle for the action button. */
  serving = true;
  bricks: Brick[] = [];
  /** Seconds since the game ended. */
  overFor = 0;
  readonly events: ArcadeEvent[] = [];
  /** Bricks hit since the last serve. */
  private rally = 0;

  constructor(private readonly rng: Rng = Math.random) {
    this.reset();
  }

  get speed(): number {
    const level = 1 + (this.level - 1) * LEVEL_SPEED_UP;
    const rally = 1 + Math.min(this.rally * RALLY_SPEED_UP, RALLY_LIMIT);
    return Math.min(BASE_SPEED * level * rally, TOP_SPEED);
  }

  reset(): void {
    this.status = 'ready';
    this.score = 0;
    this.lives = LIVES;
    this.level = 1;
    this.paddle = (VIEW_W - PADDLE_W) / 2;
    this.overFor = 0;
    this.build();
    this.serve();
  }

  update(dt: number, input: ArcadeInput): void {
    if (this.status === 'over') {
      this.overFor += dt;
      if (!input.action || this.overFor < RESTART_DELAY) return;
      this.reset();
      this.begin();
      return;
    }
    const dir = Number(input.right) - Number(input.left);
    this.paddle = Math.min(Math.max(this.paddle + dir * PADDLE_SPEED * dt + input.dragX, 0), VIEW_W - PADDLE_W);
    if (this.serving) this.carry();
    if (this.status === 'ready') {
      if (input.action) this.begin();
      else return;
    }
    if (this.serving) {
      if (input.action) this.launch();
      return;
    }
    // Small steps, so a fast ball cannot pass through anything.
    const steps = Math.max(Math.ceil((this.speed * dt) / 2), 1);
    for (let i = 0; i < steps && !this.serving && this.status === 'playing'; i++) this.step(dt / steps);
  }

  private begin(): void {
    this.status = 'playing';
    this.emit('start');
  }

  private emit(cue: ArcadeEvent['cue'], extra: Partial<ArcadeEvent> = {}): void {
    this.events.push({ cue, x: this.ball.x + BALL / 2, y: this.ball.y + BALL / 2, ...extra });
  }

  private build(): void {
    this.bricks = [];
    LAYOUTS[(this.level - 1) % LAYOUTS.length]!.forEach((line, row) => {
      [...line].forEach((mark, col) => {
        if (mark === '.') return;
        this.bricks.push({
          x: BRICK_LEFT + col * (BRICK_W + BRICK_GAP),
          y: BRICK_TOP + row * (BRICK_H + BRICK_GAP),
          row,
          hp: mark === 'O' ? 2 : 1,
        });
      });
    });
  }

  private serve(): void {
    this.serving = true;
    this.rally = 0;
    this.ball.vx = 0;
    this.ball.vy = 0;
    this.carry();
  }

  private carry(): void {
    this.ball.x = this.paddle + (PADDLE_W - BALL) / 2;
    this.ball.y = PADDLE_Y - BALL;
  }

  private launch(): void {
    this.serving = false;
    this.aim((this.rng() - 0.5) * 1.2);
    this.emit('launch');
  }

  private aim(angle: number): void {
    this.ball.vx = Math.sin(angle) * this.speed;
    this.ball.vy = -Math.cos(angle) * this.speed;
  }

  /** Sideways and up or down one after the other, so it is always clear which side of a brick was hit. */
  private step(dt: number): void {
    const { ball } = this;
    const { x, y } = ball;
    ball.x += ball.vx * dt;
    if (ball.x < 0 || ball.x > VIEW_W - BALL) {
      ball.vx = ball.x < 0 ? Math.abs(ball.vx) : -Math.abs(ball.vx);
      ball.x = Math.min(Math.max(ball.x, 0), VIEW_W - BALL);
      this.emit('wall');
    }
    const beside = this.touched();
    if (beside) {
      ball.x = x;
      ball.vx = -ball.vx;
      this.strike(beside);
      if (this.serving) return;
    }

    ball.y += ball.vy * dt;
    if (ball.y < 0) {
      ball.y = 0;
      ball.vy = Math.abs(ball.vy);
      this.emit('wall');
    }
    const above = this.touched();
    if (above) {
      ball.y = y;
      ball.vy = -ball.vy;
      this.strike(above);
      return;
    }

    const overPaddle = ball.x + BALL > this.paddle && ball.x < this.paddle + PADDLE_W;
    // Any touch counts, so a paddle that arrives at the last moment still saves the ball.
    if (ball.vy > 0 && overPaddle && ball.y + BALL >= PADDLE_Y && ball.y < PADDLE_Y + PADDLE_H) {
      // Where it lands on the paddle decides where it goes.
      const off = (ball.x + BALL / 2 - this.paddle - PADDLE_W / 2) / ((PADDLE_W + BALL) / 2);
      ball.y = PADDLE_Y - BALL;
      this.aim(Math.min(Math.max(off, -1), 1) * MAX_ANGLE);
      this.emit('paddle');
      return;
    }

    if (ball.y > VIEW_H) {
      this.emit('lost', { y: VIEW_H - 2 });
      this.lives -= 1;
      if (this.lives > 0) {
        this.serve();
        return;
      }
      this.status = 'over';
      this.emit('over');
    }
  }

  /** The brick under the ball. Of two, the one that is hit more squarely. */
  private touched(): Brick | undefined {
    const { ball } = this;
    const off = (b: Brick): number => Math.abs(ball.x + BALL / 2 - b.x - BRICK_W / 2);
    return this.bricks
      .filter((b) => ball.x + BALL > b.x && ball.x < b.x + BRICK_W && ball.y + BALL > b.y && ball.y < b.y + BRICK_H)
      .sort((a, b) => off(a) - off(b))[0];
  }

  private strike(brick: Brick): void {
    const { ball } = this;
    const at = { x: brick.x + BRICK_W / 2, y: brick.y + BRICK_H / 2, row: brick.row };
    this.rally += 1;
    const faster = this.speed / Math.max(Math.hypot(ball.vx, ball.vy), 1);
    ball.vx *= faster;
    ball.vy *= faster;
    brick.hp -= 1;
    if (brick.hp > 0) {
      this.emit('crack', at);
      return;
    }
    const points = (BRICK_ROWS - brick.row) * 10;
    this.bricks.splice(this.bricks.indexOf(brick), 1);
    this.score += points;
    this.emit('brick', { ...at, points });
    if (this.bricks.length > 0) return;
    this.level += 1;
    this.build();
    this.serve();
    this.emit('clear');
  }
}
