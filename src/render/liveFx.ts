import type { SlackKind } from '../sim/activity';
import type { Mood, Vec2 } from '../types';

/**
 * Small pictures for the live status, drawn from squares: the badge of someone at work, the helpers of a swarm, the
 * burst when the whip calls for one more, and what everybody is up to in the Break Room. Coordinates are art pixels
 * from the feet, with up being negative.
 */

/** How long the burst of a swarm boost lasts. */
export const BURST_TIME = 0.8;
/** How long the puff of somebody coming or going lasts. */
export const PUFF_TIME = 0.5;

const INK = '#3a2418';
const PAPER = '#fff7e2';
const GREEN = '#4d9a4a';
const GREEN_SOFT = '#b9d8a5';
const HOLO = '#22b8e6';
const HOLO_LIGHT = '#a5f3fc';
const HOLO_DARK = '#0e3a5c';
const GOLD = '#ffd95e';

type Box = (x: number, y: number, w: number, h: number, color: string) => void;

export interface Pen {
  ctx: CanvasRenderingContext2D;
  /** Device pixels per art pixel. */
  scale: number;
  /** The feet, in device pixels. */
  at: Vec2;
  time: number;
  /** Everything holds still when motion is unwelcome. */
  still: boolean;
}

function boxes({ ctx, scale, at }: Pen): Box {
  return (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(at.x + Math.round(x) * scale, at.y + Math.round(y) * scale, w * scale, h * scale);
  };
}

/** A panel with its corners cut off, two pixels larger than what goes inside. */
function pill(box: Box, x: number, y: number, w: number, h: number, edge: string, fill: string): void {
  box(x + 1, y, w - 2, h, edge);
  box(x, y + 1, w, h - 2, edge);
  box(x + 1, y + 1, w - 2, h - 2, fill);
}

/** Three by five pixels each. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  x: ['...', '#.#', '.#.', '#.#', '...'],
  1: ['.#.', '##.', '.#.', '.#.', '###'],
  2: ['##.', '..#', '.#.', '#..', '###'],
  3: ['##.', '..#', '.#.', '..#', '##.'],
  4: ['#.#', '#.#', '###', '..#', '..#'],
  5: ['###', '#..', '##.', '..#', '##.'],
};

function write(box: Box, text: string, x: number, y: number, color: string): void {
  [...text].forEach((char, i) => paint(box, GLYPHS[char] ?? [], x + i * 4, y, { '#': color }));
}

function paint(box: Box, rows: readonly string[], x: number, y: number, colors: Readonly<Record<string, string>>): void {
  rows.forEach((row, dy) => {
    [...row].forEach((char, dx) => {
      const color = colors[char];
      if (color) box(x + dx, y + dy, 1, 1, color);
    });
  });
}

const BADGE_W = 19;
const SWARM_W = 13;
const BADGE_H = 9;

/** Typing dots above the head, with the size of the swarm next to them. */
export function drawWorkBadge(pen: Pen, height: number, swarm: number, busy: boolean): void {
  const box = boxes(pen);
  const width = BADGE_W + (swarm > 0 ? SWARM_W - 1 : 0);
  const left = -Math.floor(width / 2);
  const top = -height - BADGE_H;
  pill(box, left, top, BADGE_W, BADGE_H, INK, PAPER);
  const beat = Math.floor(pen.time * (busy ? 12 : 4)) % 4;
  for (let i = 0; i < 3; i++) {
    const up = !pen.still && beat === i;
    box(left + 4 + i * 4, top + (up ? 2 : 3), 3, 3, up || pen.still ? GREEN : GREEN_SOFT);
  }
  if (swarm <= 0) return;
  pill(box, left + BADGE_W - 1, top, SWARM_W, BADGE_H, HOLO_DARK, '#0b6f9e');
  write(box, `x${swarm}`, left + BADGE_W + 2, top + 2, '#ffffff');
}

/** A round little helper with two eyes. */
const ORB: readonly string[] = [
  '..ooo..',
  '.olllo.',
  'olwlwlo',
  'ollllho',
  'olllhho',
  '.ohhho.',
  '..ooo..',
];
const ORB_COLORS = { o: HOLO_DARK, l: HOLO_LIGHT, h: HOLO, w: HOLO_DARK };

/** The helpers circle the desk. Call once for those behind the coworker and once for those in front. */
export function drawSwarm(pen: Pen, swarm: number, busy: boolean, front: boolean): void {
  const box = boxes(pen);
  const time = pen.still ? 0 : pen.time;
  for (let i = 0; i < swarm; i++) {
    const angle = time * 1.6 + (i / swarm) * Math.PI * 2 + 0.6;
    if (Math.sin(angle) >= 0 !== front) continue;
    const at = (behind: number): Vec2 => ({
      x: Math.cos(angle - behind) * 25,
      y: -17 + Math.sin(angle - behind) * 9 + (pen.still ? 0 : Math.sin(time * 5 + i * 2)),
    });
    if (!pen.still) {
      for (const [behind, size] of [[0.45, 1], [0.3, 2]] as const) {
        const tail = at(behind);
        box(tail.x, tail.y, size, size, HOLO);
      }
    }
    const { x, y } = at(0);
    paint(box, ORB, Math.round(x) - 3, Math.round(y) - 3, ORB_COLORS);
    if (busy && Math.floor(time * 10 + i) % 2 === 0) box(x - 1, y - 6, 2, 2, GOLD);
  }
}

/** Keystrokes flying off the keyboard. */
export function drawTyping(pen: Pen, swarm: number, busy: boolean): void {
  if (pen.still) return;
  const box = boxes(pen);
  const count = busy ? 7 : Math.min(swarm + 1, 4);
  for (let i = 0; i < count; i++) {
    const life = (pen.time * (busy ? 2.2 : 0.9) + i * 0.37) % 1;
    const x = -12 + ((i * 11) % 25);
    const size = life < 0.5 ? 2 : 1;
    box(x + Math.sin(life * 6 + i) * 2, -8 - life * 18, size, size, i % 2 ? HOLO_LIGHT : GOLD);
  }
}

/** Rings of energy around the desk, larger for a larger swarm. */
export function drawBurst(pen: Pen, age: number, swarm: number): void {
  const progress = Math.min(Math.max(age / BURST_TIME, 0), 1);
  const box = boxes(pen);
  const { ctx } = pen;
  const reach = 1 - (1 - progress) ** 3;
  ctx.globalAlpha = progress < 0.6 ? 1 : (1 - progress) / 0.4;
  if (progress < 0.18) {
    box(-9, -25, 18, 18, HOLO_LIGHT);
    box(-6, -28, 12, 24, '#ffffff');
    box(-12, -22, 24, 12, '#ffffff');
  }
  const rays = 10 + swarm * 2;
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2 + 0.2;
    const far = (i % 2 ? 24 : 32 + swarm * 2) * reach + 4;
    const size = progress < 0.35 ? 4 : progress < 0.7 ? 3 : 2;
    const color = i % 3 === 0 ? GOLD : i % 3 === 1 ? HOLO_LIGHT : '#ffffff';
    const x = Math.cos(angle) * far;
    const y = -16 + Math.sin(angle) * far * 0.7;
    box(x - size / 2 - 1, y - size / 2 - 1, size + 2, size + 2, HOLO_DARK);
    box(x - size / 2, y - size / 2, size, size, color);
  }
  ctx.globalAlpha = 1;
}

/** A soft puff of dust, for somebody who comes in or heads out. */
export function drawPuff(pen: Pen, age: number): void {
  const progress = Math.min(Math.max(age / PUFF_TIME, 0), 1);
  const box = boxes(pen);
  pen.ctx.globalAlpha = 1 - progress;
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2;
    const far = 6 + progress * 12;
    const size = Math.round(8 - progress * 5);
    box(Math.cos(angle) * far - size / 2, -14 + Math.sin(angle) * far - size / 2, size, size, i % 2 ? PAPER : '#ecd6a4');
  }
  pen.ctx.globalAlpha = 1;
}

/** Slackers have pictures of their own, see the overlays of the whip. */
export type MoodPicture = Exclude<Mood, SlackKind>;

const MOOD_COLORS: Readonly<Record<string, string>> = {
  k: INK,
  w: PAPER,
  b: '#8f5a33',
  t: '#d99a5b',
  p: '#e8739a',
  g: GREEN,
  l: '#9fd07f',
  y: '#f2b84b',
  c: '#7dd3fc',
  s: '#6b4a8e',
  r: '#d9542b',
};

const MOOD_PICTURES: Readonly<Record<MoodPicture, readonly string[]>> = {
  coffee: ['.........', 'kkkkkkk..', 'kbbbbbkk.', 'kwwwwwk.k', 'kwwwwwk.k', 'kwwwwwkk.', '.kwwwk...', '..kkk....'],
  snack: ['..kkkk...', '.kppppk..', 'kpypppck.', 'kppkkppk.', 'kpckkypk.', 'ktpppptk.', '.kttttk..', '..kkkk...'],
  chat: ['.kkkkkkk.', 'kwwwwwwwk', 'kwkwkwkwk', 'kwwwwwwwk', '.kkwkkkk.', '..kwk....', '..kk.....', '.........'],
  lounge: ['...kkkkk.', '...krrrk.', '...kkkrk.', '...k.krk.', '.kkk.krk.', 'krrkkkrk.', 'krrkrrrk.', '.kk.kkk..'],
  window: ['....k....', '.k.yyy.k.', '..yyyyy..', 'k.yyyyy.k', '..yyyyy..', '.k.yyy.k.', '....k....', '.........'],
  zen: ['......kk.', '...kkkgk.', '..kglggk.', '.kgglgk..', '.kglggk..', '.klggk...', 'k.kkk....', 'k........'],
  arcade: ['.........', '.kkkkkkk.', 'ksssssssk', 'kswsssrsk', 'kwwwsysck', 'kswsssssk', 'kskkkkksk', '.k.....k.'],
};

/** What somebody on a break is enjoying. Comes and goes, so a full room stays calm. */
export function drawMood(pen: Pen, height: number, mood: MoodPicture, phase: number): void {
  const cycle = (pen.time / 6 + phase) % 1;
  if (!pen.still && cycle > 0.6) return;
  const lift = pen.still ? 0 : Math.round(Math.sin((pen.time + phase * 6) * 2));
  const box = boxes(pen);
  const top = -height - 9 + lift;
  paint(box, MOOD_PICTURES[mood], -4, top, MOOD_COLORS);
  if (mood !== 'coffee' || pen.still) return;
  const steam = Math.floor(pen.time * 3 + phase * 6) % 2;
  box(-3 + steam, top - 3, 1, 2, PAPER);
  box(0 - steam, top - 4, 1, 3, PAPER);
}
