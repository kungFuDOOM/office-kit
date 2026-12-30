import { describe, expect, it } from 'vitest';
import { pickReaction, reactionLines, slackHabits } from '../src/content/reactions';
import { STAFF_ORDER } from '../src/content/staff';
import { seededRng } from './helpers';

describe('reactions', () => {
  it('has short, distinct lines for both reactions and never uses long dashes', () => {
    for (const id of [...STAFF_ORDER, 'newbie', 'constructor', '__proto__']) {
      const startled = reactionLines(id, 'startled');
      const annoyed = reactionLines(id, 'annoyed');
      expect(startled.filter((line) => annoyed.includes(line))).toEqual([]);
      for (const line of [...startled, ...annoyed]) {
        expect(line.length).toBeLessThanOrEqual(45);
        expect(line).not.toMatch(/[\u2012-\u2015]/);
      }
    }
    const own = STAFF_ORDER.map((id) => reactionLines(id, 'startled')[0]);
    expect(new Set(own).size).toBeGreaterThanOrEqual(5);
  });

  it('opens with a personal line and never repeats itself', () => {
    const rng = seededRng(5);
    let last: string | undefined;
    const heard = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const line = pickReaction('byte', 'startled', last, rng);
      if (i === 0) expect(line).toBe(reactionLines('byte', 'startled')[0]);
      expect(line).not.toBe(last);
      heard.add((last = line));
    }
    expect(heard.size).toBe(reactionLines('byte', 'startled').length);
  });

  it('mixes slackers and diligent coworkers', () => {
    const slackers = STAFF_ORDER.filter((id) => slackHabits(id).length > 0);
    expect(slackers.length).toBeGreaterThanOrEqual(5);
    expect(STAFF_ORDER.length - slackers.length).toBeGreaterThanOrEqual(4);
  });
});
