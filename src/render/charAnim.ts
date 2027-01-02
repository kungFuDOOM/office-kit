import type { CharacterDef, Facing, Vec2 } from '../types';
import type { Actor } from './renderer';

/**
 * Smoother character animation system:
 * - Full 4-frame walk cadence with subtle stride bounce, weight sway, and shadow squash/stretch.
 * - Fixed-capacity pixel footstep dust puffs behind moving characters (player and NPCs).
 * - Individualized-phase idle micro-breathing anchored at the feet.
 * - Lively typing rhythm + screen-light reflection glint for working coworkers.
 * - Slacking personality: chest-rise nap sway, pulsing blue phone face glow, jaunty shuffle/coffee bounce.
 * - Freezes cleanly to neutral poses and zero dust when reducedMotion is true.
 */

export type ActorPose =
  | 'idle'
  | 'walk'
  | 'work'
  | 'doze'
  | 'phone'
  | 'shuffle'
  | 'hustle'
  | 'startled'
  | 'coffee'
  | 'talk';

export interface ActorAnimSample {
  pose: ActorPose;
  /** Index into the active animation frame list. */
  frameIndex: number;
  /** Horizontal micro-offset in art pixels. */
  offsetX: number;
  /** Vertical micro-offset in art pixels (negative moves upward). */
  offsetY: number;
  /** Horizontal sprite scale around anchorX. */
  scaleX: number;
  /** Vertical sprite scale around anchorY (feet stay grounded). */
  scaleY: number;
  /** Dynamic shadow width multiplier. */
  shadowScaleX: number;
  /** Dynamic shadow height multiplier. */
  shadowScaleY: number;
  /** Dynamic shadow opacity multiplier. */
  shadowAlpha: number;
  /** Monitor reflection glint intensity on face/front (0..1). */
  screenGlint: number;
  /** Phone screen blue glow intensity on face/hands (0..1). */
  phoneGlow: number;
}

const WALK_FPS = 8;
const SHUFFLE_WALK_FPS = 9;
const HUSTLE_WALK_FPS = 10.5;
const IDLE_FPS = 2;
const TAU = Math.PI * 2;

const NEUTRAL_SAMPLE: ActorAnimSample = {
  pose: 'idle',
  frameIndex: 0,
  offsetX: 0,
  offsetY: 0,
  scaleX: 1,
  scaleY: 1,
  shadowScaleX: 1,
  shadowScaleY: 1,
  shadowAlpha: 1,
  screenGlint: 0,
  phoneGlow: 0,
};

/** Deterministic [0, 1) phase derived from an actor id so crowds never move in lockstep. */
export function actorPhase(id: string, explicit?: number): number {
  if (explicit !== undefined && Number.isFinite(explicit)) {
    return ((explicit % 1) + 1) % 1;
  }
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h & 0xffff) / 0x10000;
}

/** Resolves an actor's animation pose from explicit state or fallback live/overlay hints. */
export function resolveActorPose(actor: Actor): ActorPose {
  if (actor.pose) return actor.pose;
  if (actor.overlay === 'startled') return 'startled';
  if (actor.overlay === 'hustle') return 'hustle';
  if (actor.overlay === 'zzz') return 'doze';
  if (actor.overlay === 'phone') return 'phone';
  if (actor.overlay === 'slacking') return 'shuffle';
  if (actor.moving) return 'walk';
  if (actor.work) return 'work';
  if (actor.mood && (actor.mood.picture === 'coffee' || actor.mood.picture === 'snack')) return 'coffee';
  return 'idle';
}

/** Computes frame selection, subtle micro-motion, shadow squash/stretch, and face glints. */
export function sampleActorAnim(
  actor: Actor,
  def: CharacterDef | undefined,
  time: number,
  reducedMotion: boolean,
): ActorAnimSample {
  const pose = resolveActorPose(actor);
  if (reducedMotion) {
    return { ...NEUTRAL_SAMPLE, pose };
  }

  const frames = def ? def.animations[actor.moving ? 'walk' : 'idle'][actor.facing] : undefined;
  const frameCount = Math.max(frames?.length ?? 1, 1);
  const phase = actorPhase(actor.id, actor.phase);
  const phaseRad = phase * TAU;

  let frameIndex = 0;
  let offsetX = 0;
  let offsetY = 0;
  let scaleX = 1;
  let scaleY = 1;
  let shadowScaleX = 1;
  let shadowScaleY = 1;
  let shadowAlpha = 1;
  let screenGlint = 0;
  let phoneGlow = 0;

  if (actor.moving) {
    const isJaunty = pose === 'shuffle' || pose === 'coffee';
    const isHustle = pose === 'hustle';
    const fps = isHustle ? HUSTLE_WALK_FPS : isJaunty ? SHUFFLE_WALK_FPS : WALK_FPS;
    const rawCycle = actor.animTime * fps;
    frameIndex = Math.floor(rawCycle) % frameCount;

    // Two smooth stride arcs per 4-frame walk cycle so each footfall rebounds naturally.
    const strideAngle = (rawCycle / frameCount) * TAU;
    const bounce = Math.abs(Math.sin(strideAngle));
    const sway = Math.sin(strideAngle);

    const bounceAmp = isJaunty ? 1.85 : isHustle ? 1.55 : 1.15;
    offsetY = -bounce * bounceAmp;
    offsetX =
      actor.facing === 'up' || actor.facing === 'down'
        ? sway * (isJaunty ? 0.65 : 0.35)
        : sway * (isJaunty ? 0.3 : 0.15);

    // Subtle stride squash on footplant and vertical elongation at apex.
    const stretch = (bounce - 0.45) * (isJaunty ? 0.042 : 0.028);
    scaleY = 1 + stretch;
    scaleX = 1 - stretch * 0.65;

    // Grounded shadow compresses when feet lift off the floor and widens on footplant.
    shadowScaleX = 1.05 - bounce * 0.14;
    shadowScaleY = 1.04 - bounce * 0.16;
    shadowAlpha = 1.0 - bounce * 0.16;
  } else {
    // Individualized idle frame cadence so crowds shift naturally out of phase.
    const idleTime = Math.max(0, actor.animTime + phase * 1.8);
    frameIndex = Math.floor(idleTime * IDLE_FPS) % frameCount;

    switch (pose) {
      case 'work': {
        const busy = Boolean(actor.work?.busy);
        const swarm = actor.work?.swarm ?? 0;
        const speed = busy ? 18 : swarm > 0 ? 13 : 10.5;
        const keyTap = Math.sin(time * speed + phaseRad) * 0.55 + Math.sin(time * (speed * 1.63) + phaseRad * 1.7) * 0.45;
        const rhythm = Math.max(0, keyTap);
        // Lively shoulder/body typing micro-bob plus gentle horizontal keyboard sway.
        offsetY = -rhythm * (busy ? 0.95 : 0.6);
        offsetX = Math.sin(time * (speed * 0.52) + phaseRad) * (busy ? 0.55 : 0.35);
        scaleY = 1 - rhythm * (busy ? 0.018 : 0.012);
        scaleX = 1 + rhythm * (busy ? 0.012 : 0.008);
        shadowScaleX = 1 + rhythm * 0.025;
        // Monitor reflection glint pulses subtly with typing activity.
        const pulse = 0.55 + 0.45 * Math.sin(time * (busy ? 9 : 4.2) + phaseRad);
        screenGlint = (busy ? 0.92 : swarm > 0 ? 0.72 : 0.58) * pulse;
        break;
      }
      case 'doze': {
        // Slow deep chest-rise breathing and gentle sleepy sway.
        const breath = Math.sin(time * 1.65 + phaseRad);
        const chestRise = breath * 0.5 + 0.5;
        scaleY = 0.985 + chestRise * 0.032;
        scaleX = 1.012 - chestRise * 0.022;
        offsetX = Math.sin(time * 0.85 + phaseRad) * 0.65;
        // Avoid double-lifting if game.ts already supplies a doze lift.
        offsetY = actor.lift === undefined ? (breath - 0.5) * 0.75 : 0;
        shadowScaleX = 1.02 - chestRise * 0.03;
        shadowScaleY = 1.02 - chestRise * 0.03;
        break;
      }
      case 'phone': {
        // Subtle blue screen glow pulsing on face + occasional thumb-scroll micro-twitch.
        const breath = Math.sin(time * 2.0 + phaseRad) * 0.5 + 0.5;
        const scrollCycle = (time * 0.75 + phase) % 1;
        const twitch = scrollCycle < 0.14 ? Math.sin((scrollCycle / 0.14) * Math.PI) : 0;
        scaleY = 0.994 + breath * 0.016 - twitch * 0.008;
        scaleX = 1.004 - breath * 0.008;
        offsetY = -twitch * 0.45;
        offsetX = Math.sin(time * 1.3 + phaseRad) * 0.25;
        phoneGlow = 0.62 + 0.28 * Math.sin(time * 3.1 + phaseRad) + twitch * 0.15;
        break;
      }
      case 'shuffle':
      case 'coffee': {
        // Jaunty relaxed bounce and gentle hip sway while on break or sipping coffee.
        const groove = Math.sin(time * 4.4 + phaseRad);
        const hop = Math.abs(groove);
        offsetY = -hop * 0.95;
        offsetX = Math.sin(time * 2.2 + phaseRad) * 0.55;
        scaleY = 0.992 + hop * 0.022;
        scaleX = 1.006 - hop * 0.012;
        shadowScaleX = 1.02 - hop * 0.05;
        shadowScaleY = 1.02 - hop * 0.05;
        break;
      }
      case 'hustle': {
        const pulse = Math.abs(Math.sin(time * 12 + phaseRad));
        offsetY = actor.lift === undefined ? -pulse * 1.4 : -pulse * 0.45;
        scaleY = 0.985 + pulse * 0.03;
        scaleX = 1.01 - pulse * 0.02;
        shadowScaleX = 1.03 - pulse * 0.09;
        shadowScaleY = 1.03 - pulse * 0.09;
        break;
      }
      case 'startled': {
        scaleY = 1.025;
        scaleX = 0.975;
        break;
      }
      case 'talk':
      case 'idle':
      default: {
        // Gentle individualized-phase micro-breathing (~0.5 to 1.0 art px chest rise, feet grounded).
        const breath = Math.sin(time * 2.15 + phaseRad) * 0.5 + 0.5;
        scaleY = 1.0 + breath * 0.022;
        scaleX = 1.0 - breath * 0.012;
        offsetY = -breath * 0.25;
        shadowScaleX = 1.01 - breath * 0.025;
        shadowScaleY = 1.01 - breath * 0.025;
        break;
      }
    }
  }

  // Factor explicit lift (e.g. startled whip jump) into shadow scale so airborne characters separate cleanly.
  const lift = Math.max(0, actor.lift ?? 0);
  if (lift > 0.25) {
    const airFactor = Math.max(0.55, 1 - lift * 0.025);
    shadowScaleX *= airFactor;
    shadowScaleY *= airFactor;
    shadowAlpha *= Math.max(0.45, 1 - lift * 0.03);
  }

  return {
    pose,
    frameIndex,
    offsetX,
    offsetY,
    scaleX,
    scaleY,
    shadowScaleX,
    shadowScaleY,
    shadowAlpha,
    screenGlint,
    phoneGlow,
  };
}

/** Grounded two-tier soft elliptical shadow with dynamic stride/breath/jump squash & stretch. */
export function drawActorShadowDynamic(
  ctx: CanvasRenderingContext2D,
  at: Vec2,
  scale: number,
  sample: ActorAnimSample,
): void {
  const rxOuter = 11 * scale * sample.shadowScaleX;
  const ryOuter = 4.5 * scale * sample.shadowScaleY;
  const rxInner = 7.5 * scale * sample.shadowScaleX;
  const ryInner = 2.8 * scale * sample.shadowScaleY;
  const alpha = sample.shadowAlpha;

  ctx.fillStyle = `rgba(26, 14, 8, ${(0.16 * alpha).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(at.x, at.y + Math.round(0.5 * scale), rxOuter, ryOuter, 0, 0, TAU);
  ctx.fill();

  ctx.fillStyle = `rgba(22, 11, 6, ${(0.16 * alpha).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(at.x, at.y, rxInner, ryInner, 0, 0, TAU);
  ctx.fill();
}

const ROOM_SCREEN_GLINT: Readonly<Record<string, [number, number, number]>> = {
  boss: [255, 224, 150],
  ops: [110, 238, 188],
  media: [240, 171, 252],
  server: [94, 234, 212],
};

/**
 * Draws subtle face/torso reflection lighting accents on top of a character sprite:
 * - Screen-light reflection glint when working at a desk.
 * - Soft pulsing blue phone glow on face and hands when scrolling a phone.
 */
export function drawActorLightingAccent(
  ctx: CanvasRenderingContext2D,
  actor: Actor,
  at: Vec2,
  scale: number,
  sample: ActorAnimSample,
  mapId: string,
): void {
  if (sample.screenGlint <= 0.01 && sample.phoneGlow <= 0.01) return;

  const faceDx = actor.facing === 'left' ? -4 : actor.facing === 'right' ? 4 : 0;
  const faceDy = actor.facing === 'up' ? -29 : -24;

  if (sample.screenGlint > 0.01) {
    const [r, g, b] = ROOM_SCREEN_GLINT[mapId] ?? [135, 222, 255];
    const gx = at.x + Math.round(faceDx * scale);
    const gy = at.y + Math.round(faceDy * scale);
    const radius = 11 * scale;
    const grad = ctx.createRadialGradient?.(gx, gy, scale, gx, gy, radius);
    if (grad) {
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.22 * sample.screenGlint).toFixed(3)})`);
      grad.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, ${(0.08 * sample.screenGlint).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(gx - radius, gy - radius, radius * 2, radius * 2);
    }
    // Crisp tiny pixel reflection glints on cheek/visor/glasses line.
    if (actor.facing !== 'up') {
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(0.42 * sample.screenGlint).toFixed(3)})`;
      ctx.fillRect(
        at.x + Math.round((faceDx - 3) * scale),
        at.y + Math.round(-26 * scale),
        Math.max(1, Math.round(2 * scale)),
        Math.max(1, Math.round(1 * scale)),
      );
      ctx.fillRect(
        at.x + Math.round((faceDx + 2) * scale),
        at.y + Math.round(-25 * scale),
        Math.max(1, Math.round(2 * scale)),
        Math.max(1, Math.round(1 * scale)),
      );
    }
  }

  if (sample.phoneGlow > 0.01) {
    const gx = at.x + Math.round((faceDx * 0.8) * scale);
    const gy = at.y + Math.round(-20 * scale);
    const radius = 13 * scale;
    const grad = ctx.createRadialGradient?.(gx, gy, scale, gx, gy, radius);
    if (grad) {
      grad.addColorStop(0, `rgba(96, 165, 250, ${(0.34 * sample.phoneGlow).toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(59, 130, 246, ${(0.14 * sample.phoneGlow).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(59, 130, 246, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(gx - radius, gy - radius, radius * 2, radius * 2);
    }
    // Tiny handheld blue screen glow pixels near hands and chin.
    if (actor.facing !== 'up') {
      ctx.fillStyle = `rgba(147, 197, 253, ${(0.65 * sample.phoneGlow).toFixed(3)})`;
      ctx.fillRect(
        at.x + Math.round((faceDx - 1) * scale),
        at.y + Math.round(-17 * scale),
        Math.max(1, Math.round(3 * scale)),
        Math.max(1, Math.round(2 * scale)),
      );
      ctx.fillStyle = `rgba(191, 219, 254, ${(0.45 * sample.phoneGlow).toFixed(3)})`;
      ctx.fillRect(
        at.x + Math.round((faceDx - 2) * scale),
        at.y + Math.round(-24 * scale),
        Math.max(1, Math.round(4 * scale)),
        Math.max(1, Math.round(1 * scale)),
      );
    }
  }
}

interface DustPuff {
  active: boolean;
  /** World tile coordinates. */
  x: number;
  y: number;
  /** Drift velocity in art pixels per second. */
  vx: number;
  vy: number;
  bornAt: number;
  life: number;
  size: number;
  tint: string;
}

interface TrackedFeet {
  x: number;
  y: number;
  accum: number;
  stepToggle: number;
}

const MAX_DUST_PUFFS = 48;
const STEP_STRIDE_TILES = 0.52;
const DUST_LIFE = 0.34;

const ROOM_DUST_COLORS: Readonly<Record<string, [string, string]>> = {
  lobby: ['#e8d4b2', '#d7bd94'],
  boss: ['#dfcaa6', '#cbb18a'],
  breakroom: ['#ead8b8', '#d5be98'],
  ops: ['#d9c7a8', '#bfb092'],
  dev: ['#cbd5e1', '#b0becf'],
  gamelab: ['#cbd5e1', '#c4b5fd'],
  media: ['#d6cfc7', '#bdb4aa'],
  server: ['#c8dfe8', '#a8cbd8'],
};

function behindVector(facing: Facing): Vec2 {
  if (facing === 'left') return { x: 0.16, y: 0.02 };
  if (facing === 'right') return { x: -0.16, y: 0.02 };
  if (facing === 'up') return { x: 0, y: 0.14 };
  return { x: 0, y: -0.1 };
}

/**
 * Fixed-capacity footstep dust puff tracker for moving player and NPCs.
 * Zero per-frame object allocations; clears and disables cleanly under reducedMotion.
 */
export class FootstepDust {
  private readonly puffs: DustPuff[] = Array.from({ length: MAX_DUST_PUFFS }, () => ({
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    bornAt: 0,
    life: DUST_LIFE,
    size: 2,
    tint: '#e8d4b2',
  }));
  private cursor = 0;
  private readonly feet = new Map<string, TrackedFeet>();
  private lastMapId = '';
  private lastTime = -1;

  clear(): void {
    for (const puff of this.puffs) puff.active = false;
    this.feet.clear();
  }

  private spawn(x: number, y: number, vx: number, vy: number, time: number, size: number, tint: string): void {
    const slot = this.puffs[this.cursor]!;
    this.cursor = (this.cursor + 1) % MAX_DUST_PUFFS;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.vx = vx;
    slot.vy = vy;
    slot.bornAt = time;
    slot.life = DUST_LIFE;
    slot.size = size;
    slot.tint = tint;
  }

  private trackActor(actor: Actor, time: number, palette: readonly [string, string]): void {
    const prev = this.feet.get(actor.id);
    if (!prev) {
      this.feet.set(actor.id, { x: actor.x, y: actor.y, accum: 0, stepToggle: 0 });
      return;
    }
    const dx = actor.x - prev.x;
    const dy = actor.y - prev.y;
    const dist = Math.hypot(dx, dy);
    prev.x = actor.x;
    prev.y = actor.y;

    // Ignore teleports or idle actors.
    if (!actor.moving || dist <= 0.0005 || dist > 1.5) {
      if (!actor.moving) prev.accum = Math.min(prev.accum, STEP_STRIDE_TILES * 0.5);
      return;
    }

    prev.accum += dist;
    if (prev.accum < STEP_STRIDE_TILES) return;
    prev.accum -= STEP_STRIDE_TILES;
    prev.stepToggle = 1 - prev.stepToggle;

    const behind = behindVector(actor.facing);
    const sideSign = prev.stepToggle === 0 ? -1 : 1;
    const sideX = actor.facing === 'up' || actor.facing === 'down' ? sideSign * 0.1 : 0;
    const sideY = actor.facing === 'left' || actor.facing === 'right' ? sideSign * 0.05 : 0;

    // Primary soft heel dust pixel cluster.
    this.spawn(
      actor.x + behind.x + sideX,
      actor.y + behind.y + sideY,
      (-dx / dist) * 6 + sideSign * 1.5,
      -5.5,
      time,
      3,
      palette[0],
    );
    // Tiny trailing speck.
    this.spawn(
      actor.x + behind.x * 1.35 - sideX * 0.5,
      actor.y + behind.y * 1.25,
      (-dx / dist) * 3.5 - sideSign * 1.2,
      -3.5,
      time,
      2,
      palette[1],
    );
  }

  updateAndDraw(
    ctx: CanvasRenderingContext2D,
    mapId: string,
    actors: readonly Actor[],
    player: Actor,
    toScreen: (x: number, y: number) => Vec2,
    scale: number,
    time: number,
    reducedMotion: boolean,
  ): void {
    if (reducedMotion) {
      if (this.feet.size > 0) this.clear();
      this.lastMapId = mapId;
      this.lastTime = time;
      return;
    }

    if (mapId !== this.lastMapId || time < this.lastTime - 0.5) {
      this.clear();
      this.lastMapId = mapId;
    }
    this.lastTime = time;

    const palette = ROOM_DUST_COLORS[mapId] ?? ROOM_DUST_COLORS.lobby!;
    this.trackActor(player, time, palette);
    for (const actor of actors) this.trackActor(actor, time, palette);

    for (const puff of this.puffs) {
      if (!puff.active) continue;
      const age = time - puff.bornAt;
      if (age < 0 || age >= puff.life) {
        puff.active = false;
        continue;
      }
      const progress = age / puff.life;
      const alpha = (1 - progress) * (1 - progress) * 0.42;
      if (alpha <= 0.01) continue;
      const base = toScreen(puff.x, puff.y);
      const px = base.x + Math.round(puff.vx * age * scale);
      const py = base.y + Math.round(puff.vy * age * scale);
      const artSize = Math.max(1, Math.round(puff.size * (1 - progress * 0.5)));
      const w = Math.max(1, Math.round(artSize * scale));
      const h = Math.max(1, Math.round(Math.max(1, artSize - 1) * scale));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = puff.tint;
      ctx.fillRect(px - Math.floor(w / 2), py - Math.floor(h / 2), w, h);
    }
    ctx.globalAlpha = 1;
  }
}
