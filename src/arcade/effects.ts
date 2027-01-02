import type { ArcadeGame } from './session';
import type { ArcadeEvent, Cue } from './types';

export const ROW_COLORS = ['#ff4fd8', '#ff9a3c', '#ffe26a', '#6dff8f', '#37e6ff'] as const;

export interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  age: number;
  life: number;
}

/** Points that float up from where they were earned. */
export interface Popup {
  x: number;
  y: number;
  text: string;
  age: number;
}

interface Burst {
  count: number;
  speed: number;
  size: number;
  life: number;
  colors: readonly string[];
}

const FIRE = ['#ff9a3c', '#ffe26a', '#ffffff'] as const;
const ROCK = ['#9a8a80', '#c9bab0', '#ff9a3c'] as const;
const BURSTS: Partial<Record<Cue, Burst>> = {
  eat: { count: 8, speed: 46, size: 2, life: 0.35, colors: ['#ff4fd8', '#ffd1f2'] },
  crash: { count: 18, speed: 70, size: 2, life: 0.6, colors: ['#6dff8f', '#c6ffd3', '#37d96a'] },
  paddle: { count: 3, speed: 30, size: 1, life: 0.2, colors: ['#ffe394'] },
  crack: { count: 4, speed: 40, size: 1, life: 0.3, colors: ['#ffffff'] },
  brick: { count: 9, speed: 58, size: 2, life: 0.45, colors: ['#ffffff'] },
  lost: { count: 12, speed: 60, size: 2, life: 0.5, colors: ['#ffffff', '#ffe394'] },
  chip: { count: 4, speed: 44, size: 1, life: 0.25, colors: FIRE },
  blast: { count: 14, speed: 64, size: 2, life: 0.45, colors: ROCK },
  hurt: { count: 24, speed: 90, size: 2, life: 0.7, colors: FIRE },
};
/** Seconds of shaking, and seconds of standing still, for the moments that deserve it. */
const SHAKES: Partial<Record<Cue, number>> = { crash: 0.3, lost: 0.25, hurt: 0.35 };
const STOPS: Partial<Record<Cue, number>> = { hurt: 0.08, lost: 0.05 };
const POPUP_LIFE = 0.7;
const TRAIL = 7;
const MAX_SPARKS = 160;

/** Everything that is only there to look good. Games never depend on it. */
export class Effects {
  sparks: Spark[] = [];
  popups: Popup[] = [];
  /** Where the ball just was, newest first. */
  trail: { x: number; y: number }[] = [];
  /** Seconds left of each. */
  shake = 0;
  stop = 0;
  /** Without it there are only the points, and they stay where they are. */
  motion = true;

  clear(): void {
    this.sparks = [];
    this.popups = [];
    this.trail = [];
    this.shake = 0;
    this.stop = 0;
  }

  add(event: ArcadeEvent): void {
    const { cue, x, y, points, row } = event;
    if (cue === 'start') this.clear();
    if (points) this.popups.push({ x, y, text: `+${points}`, age: 0 });
    if (!this.motion) return;
    this.shake = Math.max(this.shake, SHAKES[cue] ?? 0);
    this.stop = Math.max(this.stop, STOPS[cue] ?? 0);
    const burst = BURSTS[cue];
    if (!burst) return;
    const colors = row === undefined ? burst.colors : [ROW_COLORS[row % ROW_COLORS.length]!, '#ffffff'];
    for (let i = 0; i < burst.count && this.sparks.length < MAX_SPARKS; i++) {
      const angle = ((i + Math.random()) / burst.count) * Math.PI * 2;
      const speed = burst.speed * (0.4 + Math.random() * 0.6);
      this.sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color: colors[i % colors.length]!,
        size: burst.size,
        age: 0,
        life: burst.life * (0.6 + Math.random() * 0.4),
      });
    }
  }

  /** True while the game should hold still for a hit. */
  holds(dt: number): boolean {
    if (this.stop <= 0) return false;
    this.stop = Math.max(this.stop - dt, 0);
    return true;
  }

  update(dt: number, game: ArcadeGame | null): void {
    if (dt <= 0) return;
    this.shake = Math.max(this.shake - dt, 0);
    for (const popup of this.popups) popup.age += dt;
    this.popups = this.popups.filter(({ age }) => age < POPUP_LIFE);
    const slow = Math.exp(-3 * dt);
    for (const spark of this.sparks) {
      spark.age += dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vx *= slow;
      spark.vy *= slow;
    }
    this.sparks = this.sparks.filter(({ age, life }) => age < life);
    if (this.motion && game?.kind === 'bricks' && game.status === 'playing' && !game.serving) {
      this.trail = [{ x: game.ball.x, y: game.ball.y }, ...this.trail].slice(0, TRAIL);
    } else {
      this.trail = [];
    }
  }
}
