import { RESTART_DELAY, VIEW_H, VIEW_W, type ArcadeEvent, type ArcadeInput, type Rng, type Status } from './types';

export const SHIP_W = 13;
export const SHIP_H = 11;
export const SHOT_W = 2;
export const SHOT_H = 6;
export const SMALL_ROCK = 10;
export const BIG_ROCK = 18;
export const SHIP_LIVES = 3;
export const DODGE_POINTS = 2;
const SHIP_SPEED = 130;
const SHOT_SPEED = 220;
const COOLDOWN = 0.25;
/** Seconds until rocks also come in at an angle. */
const DRIFT_FROM = 25;
/** How long a rock lights up after a hit that did not break it. */
export const ROCK_FLASH = 0.12;
const SAFE_TIME = 1.5;
/** The ship stays in the lower part of the screen. */
export const SHIP_TOP = 88;
const MAX_STEP = 1 / 60;

export interface Shot {
  x: number;
  y: number;
}

export interface Rock {
  x: number;
  y: number;
  size: number;
  speed: number;
  /** Sideways speed. */
  drift: number;
  hp: number;
  /** Seconds left of the flash after a hit. */
  flash: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const hits = (a: Box, b: Box): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Rocks are round, so their empty corners hurt nobody. */
function bumps(a: Box, rock: Rock): boolean {
  const r = rock.size / 2;
  const x = rock.x + r;
  const y = rock.y + r;
  const dx = x - Math.min(Math.max(x, a.x), a.x + a.w);
  const dy = y - Math.min(Math.max(y, a.y), a.y + a.h);
  return Math.hypot(dx, dy) < r - 0.5;
}

export class ShooterGame {
  readonly kind = 'shooter';
  status: Status = 'ready';
  score = 0;
  lives = SHIP_LIVES;
  /** Top left corner of the ship. */
  ship = { x: 0, y: 0 };
  shots: Shot[] = [];
  rocks: Rock[] = [];
  /** Seconds left in which nothing can hurt the ship, after it was hit. */
  safe = 0;
  /** Seconds of play so far. Rocks come faster the longer it goes. */
  time = 0;
  /** Seconds since the game ended. */
  overFor = 0;
  readonly events: ArcadeEvent[] = [];
  private cooldown = 0;
  private spawnIn = 0;
  /** A tap that came while the gun was still cooling down. */
  private tapped = false;

  constructor(private readonly rng: Rng = Math.random) {
    this.reset();
  }

  reset(): void {
    this.status = 'ready';
    this.score = 0;
    this.lives = SHIP_LIVES;
    this.ship = { x: (VIEW_W - SHIP_W) / 2, y: VIEW_H - SHIP_H - 6 };
    this.shots = [];
    this.rocks = [];
    this.safe = 0;
    this.time = 0;
    this.cooldown = 0;
    this.spawnIn = 0.6;
    this.overFor = 0;
    this.tapped = false;
  }

  update(dt: number, input: ArcadeInput): void {
    if (this.status === 'over') {
      this.overFor += dt;
      if (!input.action || this.overFor < RESTART_DELAY) return;
      this.reset();
      this.begin();
      return;
    }
    if (this.status === 'ready') {
      if (input.action) this.begin();
      return;
    }
    this.move(input.dragX, input.dragY);
    if (input.action) this.tapped = true;
    const steps = Math.max(Math.ceil(dt / MAX_STEP), 1);
    for (let i = 0; i < steps && this.status === 'playing'; i++) {
      this.step(dt / steps, input);
    }
  }

  private begin(): void {
    this.status = 'playing';
    this.emit('start', this.ship.x + SHIP_W / 2, this.ship.y);
  }

  private emit(cue: ArcadeEvent['cue'], x: number, y: number, points?: number): void {
    this.events.push({ cue, x, y, points });
  }

  private move(dx: number, dy: number): void {
    const { ship } = this;
    ship.x = Math.min(Math.max(ship.x + dx, 0), VIEW_W - SHIP_W);
    ship.y = Math.min(Math.max(ship.y + dy, SHIP_TOP), VIEW_H - SHIP_H);
  }

  private step(dt: number, input: ArcadeInput): void {
    this.time += dt;
    this.safe = Math.max(this.safe - dt, 0);
    this.cooldown = Math.max(this.cooldown - dt, 0);
    const dx = Number(input.right) - Number(input.left);
    const dy = Number(input.down) - Number(input.up);
    // No faster at an angle than straight.
    const pace = (SHIP_SPEED * dt) / Math.max(Math.hypot(dx, dy), 1);
    this.move(dx * pace, dy * pace);
    if ((input.fire || this.tapped) && this.cooldown <= 0) {
      this.shots.push({ x: this.ship.x + (SHIP_W - SHOT_W) / 2, y: this.ship.y - SHOT_H });
      this.cooldown = COOLDOWN;
      this.tapped = false;
      this.emit('shot', this.ship.x + SHIP_W / 2, this.ship.y);
    }
    this.spawnIn -= dt;
    if (this.spawnIn <= 0) this.spawn();

    for (const shot of this.shots) shot.y -= SHOT_SPEED * dt;
    for (const rock of this.rocks) {
      rock.y += rock.speed * dt;
      rock.x += rock.drift * dt;
      rock.flash = Math.max(rock.flash - dt, 0);
      if (rock.x < 0) rock.drift = Math.abs(rock.drift);
      if (rock.x > VIEW_W - rock.size) rock.drift = -Math.abs(rock.drift);
    }
    this.shots = this.shots.filter((shot) => {
      const rock = this.rocks.find(
        (r) => r.hp > 0 && hits({ ...shot, w: SHOT_W, h: SHOT_H }, { x: r.x, y: r.y, w: r.size, h: r.size }),
      );
      if (!rock) return shot.y + SHOT_H > 0;
      rock.hp -= 1;
      if (rock.hp <= 0) {
        const points = rock.size === BIG_ROCK ? 30 : 10;
        this.score += points;
        this.emit('blast', rock.x + rock.size / 2, rock.y + rock.size / 2, points);
      } else {
        rock.flash = ROCK_FLASH;
        this.emit('chip', shot.x + SHOT_W / 2, shot.y);
      }
      return false;
    });

    // A little smaller than the picture, so a near miss is a miss.
    const ship = { x: this.ship.x + 2, y: this.ship.y + 2, w: SHIP_W - 4, h: SHIP_H - 3 };
    this.rocks = this.rocks.filter((rock) => {
      if (rock.hp <= 0) return false;
      if (this.safe <= 0 && this.lives > 0 && bumps(ship, rock)) {
        const at = [this.ship.x + SHIP_W / 2, this.ship.y + SHIP_H / 2] as const;
        this.emit('hurt', ...at);
        this.lives -= 1;
        this.safe = SAFE_TIME;
        if (this.lives <= 0) {
          this.status = 'over';
          this.safe = 0;
          this.emit('over', ...at);
        }
        return false;
      }
      if (rock.y < VIEW_H) return true;
      this.score += DODGE_POINTS;
      return false;
    });
  }

  private spawn(): void {
    const { time, rng } = this;
    const size = rng() < 0.25 ? BIG_ROCK : SMALL_ROCK;
    // Quickly harder for two minutes, then slowly for as long as it lasts.
    const faster = Math.min(time, 120) * 0.5 + Math.max(time - 120, 0) * 0.15;
    const drifts = time > DRIFT_FROM && rng() < 0.35;
    this.rocks.push({
      x: rng() * (VIEW_W - size),
      y: -size,
      size,
      speed: (size === BIG_ROCK ? 32 : 46) + rng() * 24 + faster,
      drift: drifts ? (rng() < 0.5 ? -1 : 1) * (12 + rng() * 18) : 0,
      hp: size === BIG_ROCK ? 2 : 1,
      flash: 0,
    });
    this.spawnIn = Math.max(0.9 - time * 0.006, 0.3 - Math.max(time - 120, 0) * 0.0005, 0.22);
  }
}
