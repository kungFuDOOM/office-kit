import type { Facing, Vec2 } from '../types';
import { isSolidTile, type CollisionWorld } from './collision';
import { DIRECTION, FRONT_COS } from './interaction';

/** Long enough to reach someone across their desk. */
export const WHIP_RANGE = 2.6;
/** Seconds from the key press to the crack. */
export const CRACK_AT = 0.18;
export const SWING_TIME = 0.42;
/** Seconds from one swing to the next. */
export const WHIP_COOLDOWN = 0.9;

/** A target may drift this much further away between the press and the crack. */
const REACH_SLACK = 0.4;
const FRONT_BONUS = 0.6;
const SLACKER_BONUS = 1.2;
const SIGHT_STEP = 0.05;

export interface WhipCandidate extends Vec2 {
  id: string;
  slacking: boolean;
  /** Still in the air from the last crack. */
  startled: boolean;
}

/** False when a wall stands between two points. Furniture is low enough to crack over. */
export function clearLine(world: CollisionWorld, a: Vec2, b: Vec2): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / SIGHT_STEP));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (isSolidTile(world, Math.floor(a.x + (b.x - a.x) * t), Math.floor(a.y + (b.y - a.y) * t))) return false;
  }
  return true;
}

export function canReach(world: CollisionWorld, from: Vec2, to: Vec2, range = WHIP_RANGE + REACH_SLACK): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) <= range && clearLine(world, from, to);
}

/** The closest coworker, with a strong preference for slackers and a mild one for whoever is in front. */
export function findWhipTarget<T extends WhipCandidate>(
  player: Vec2 & { facing: Facing },
  candidates: readonly T[],
  world: CollisionWorld,
): T | null {
  const dir = DIRECTION[player.facing];
  let best: T | null = null;
  let bestScore = Infinity;
  for (const candidate of candidates) {
    if (candidate.startled || !canReach(world, player, candidate, WHIP_RANGE)) continue;
    const dx = candidate.x - player.x;
    const dy = candidate.y - player.y;
    const distance = Math.hypot(dx, dy);
    let score = distance;
    if (dx * dir.x + dy * dir.y >= distance * FRONT_COS) score -= FRONT_BONUS;
    if (candidate.slacking) score -= SLACKER_BONUS;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

export type WhipPhase = 'ready' | 'windup' | 'recover' | 'cooldown';

/** Timing of a single whip: wind up, crack once, recover, then a short wait. */
export class Whip {
  private elapsed: number | null = null;
  private wait = 0;
  private target: string | null = null;

  get phase(): WhipPhase {
    if (this.elapsed !== null) return this.elapsed < CRACK_AT ? 'windup' : 'recover';
    return this.wait > 0 ? 'cooldown' : 'ready';
  }

  get swinging(): boolean {
    return this.elapsed !== null;
  }

  /** Seconds into the swing, or null between swings. */
  get time(): number | null {
    return this.elapsed;
  }

  get cooldown(): number {
    return this.wait;
  }

  get targetId(): string | null {
    return this.target;
  }

  start(targetId: string | null): boolean {
    if (this.phase !== 'ready') return false;
    this.elapsed = 0;
    this.wait = WHIP_COOLDOWN;
    this.target = targetId;
    return true;
  }

  /** Returns true on the one step where the whip cracks. */
  update(dt: number): boolean {
    if (!(dt > 0) || !Number.isFinite(dt)) return false;
    this.wait = Math.max(this.wait - dt, 0);
    if (this.elapsed === null) return false;
    const before = this.elapsed;
    this.elapsed += dt;
    const cracked = before < CRACK_AT && this.elapsed >= CRACK_AT;
    if (this.elapsed >= SWING_TIME) {
      this.elapsed = null;
      // The caller still needs the target when one long step covers the whole swing.
      if (!cracked) this.target = null;
    }
    return cracked;
  }

  /** Puts the whip away mid swing. */
  cancel(): void {
    this.elapsed = null;
    this.target = null;
  }
}
