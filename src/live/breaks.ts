import type { HangoutDef } from '../types';

/** How long somebody on a break stays with the same pastime. */
export const BREAK_TIME = 2 * 60 * 60_000;

/** An evenly spread number from 0 to 1 that is always the same for the same text (FNV-1a with a final mix). */
function roll(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0x100000000;
}

/**
 * Where a coworker spends the break right now. Half of the time that is the first spot, the one in the Break Room, and
 * otherwise one of the others. It depends on nothing but the name and the clock, so every poll, reload and screen
 * agrees. Everyone moves on at a different moment, so the office never reshuffles all at once.
 */
export function pickHangout<T extends Pick<HangoutDef, 'bot'>>(spots: readonly T[], now: number): T | undefined {
  const [first, ...others] = spots;
  if (!first || others.length === 0) return first;
  const turn = Math.floor(now / BREAK_TIME + roll(first.bot));
  const pick = roll(`${first.bot} ${turn}`) * 2;
  return pick < 1 ? first : others[Math.floor((pick - 1) * others.length)];
}
