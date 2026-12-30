import { describe, expect, it } from 'vitest';
import { placeBubble, type BubbleSpace, type Rect } from '../src/render/bubble';

const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height });
const GAP = 8;

// A phone in landscape, 844 by 390, with everything on screen at once.
const BANNER = rect(332, 12, 180, 44);
const CHIP = rect(682, 12, 150, 44);
const OUTPUT = rect(695, 66, 137, 25);
const STICK = rect(28, 246, 120, 120);
const WHIP = rect(634, 286, 76, 76);
const TALK = rect(724, 266, 96, 96);
const HUD = [BANNER, CHIP, OUTPUT, STICK, WHIP, TALK];

/** A speaker standing at a point, sized like a character with a picture above the head. */
const speakerAt = (x: number, y: number): Rect => rect(x - 16, y - 70, 32, 70);
const phone = (speaker: Rect, others: Rect[] = []): BubbleSpace => ({
  width: 844,
  height: 390,
  gap: GAP,
  speaker,
  hud: HUD,
  others,
});
const touching = (a: Rect, b: Rect): boolean =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

describe('speech bubble placement', () => {
  it('sits centered right above the speaker when there is room', () => {
    const spot = placeBubble(180, 46, phone(speakerAt(420, 250)));
    expect(spot).toEqual({ left: 330, top: 250 - 70 - GAP - 46, tail: 'bottom' });
  });

  it('slides out from behind the room banner and stays above the speaker', () => {
    const spot = placeBubble(174, 45, phone(speakerAt(264, 160)));
    expect(spot.left + 174).toBeLessThanOrEqual(BANNER.left - GAP);
    expect(spot.left).toBeGreaterThan(130);
    expect(spot.tail).toBe('bottom');
  });

  it('moves beside a speaker who stands right under the banner', () => {
    const speaker = speakerAt(420, 130);
    const spot = placeBubble(174, 45, phone(speaker));
    expect(['left', 'right']).toContain(spot.tail);
    expect(touching({ ...spot, width: 174, height: 45 }, speaker)).toBe(false);
  });

  it('stays on screen and off the HUD wherever the speaker is', () => {
    for (let x = -40; x <= 884; x += 12) {
      for (let y = -20; y <= 460; y += 12) {
        for (const [width, height] of [[90, 26], [206, 62]] as const) {
          const speaker = speakerAt(x, y);
          const box = { ...placeBubble(width, height, phone(speaker)), width, height };
          expect(box.left).toBeGreaterThanOrEqual(GAP);
          expect(box.top).toBeGreaterThanOrEqual(GAP);
          expect(box.left + width).toBeLessThanOrEqual(844 - GAP);
          expect(box.top + height).toBeLessThanOrEqual(390 - GAP);
          for (const part of [...HUD, speaker]) expect(touching(box, part), `speaker at ${x}, ${y}`).toBe(false);
        }
      }
    }
  });

  it('keeps two speakers readable', () => {
    const first = { ...placeBubble(180, 46, phone(speakerAt(420, 250))), width: 180, height: 46 };
    const second = { ...placeBubble(180, 46, phone(speakerAt(450, 250), [first])), width: 180, height: 46 };
    expect(touching(first, second)).toBe(false);
  });

  it('covers the speaker rather than the HUD when space runs out', () => {
    const speaker = rect(0, 60, 200, 140);
    const banner = rect(0, 0, 200, 50);
    const spot = placeBubble(180, 46, { width: 200, height: 200, gap: GAP, speaker, hud: [banner], others: [] });
    expect(spot.tail).toBe('none');
    expect(spot.top).toBeGreaterThanOrEqual(50);
  });
});
