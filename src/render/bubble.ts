export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The side of the bubble its tail sticks out of. None when the bubble has to sit on top of the speaker. */
export type TailSide = 'bottom' | 'top' | 'left' | 'right' | 'none';

export interface BubbleSpot {
  left: number;
  top: number;
  tail: TailSide;
}

export interface BubbleSpace {
  /** Screen size. */
  width: number;
  height: number;
  /** Room kept around the bubble, also for its tail. */
  gap: number;
  /** The character and the picture above the head. */
  speaker: Rect;
  /** Buttons and signs on top of the game. */
  hud: readonly Rect[];
  /** Bubbles already placed. */
  others: readonly Rect[];
}

// Far larger than any distance on screen. When space runs out, covering the speaker is the lesser evil.
const COVERS_HUD = 1e12;
const COVERS_BUBBLE = 1e9;
const COVERS_SPEAKER = 1e7;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, high));

/** The free spot closest to right above the speaker. */
export function placeBubble(width: number, height: number, space: BubbleSpace): BubbleSpot {
  const { gap, speaker, hud, others } = space;
  const clampX = (x: number): number => Math.round(clamp(x, gap, Math.max(space.width - width - gap, gap)));
  const clampY = (y: number): number => Math.round(clamp(y, gap, Math.max(space.height - height - gap, gap)));
  const idealX = clampX(speaker.left + (speaker.width - width) / 2);
  const idealY = clampY(speaker.top - gap - height);

  const obstacles = [
    ...hud.map((rect) => ({ rect, cost: COVERS_HUD })),
    ...others.map((rect) => ({ rect, cost: COVERS_BUBBLE })),
    { rect: speaker, cost: COVERS_SPEAKER },
  ];
  // The closest free spot always lines up with the ideal one or with the edge of an obstacle.
  const xs = new Set([idealX]);
  const ys = new Set([idealY]);
  for (const { rect } of obstacles) {
    xs.add(clampX(Math.floor(rect.left - gap - width))).add(clampX(Math.ceil(rect.left + rect.width + gap)));
    ys.add(clampY(Math.floor(rect.top - gap - height))).add(clampY(Math.ceil(rect.top + rect.height + gap)));
  }

  let best = { left: idealX, top: idealY };
  let bestCost = Infinity;
  for (const left of xs) {
    for (const top of ys) {
      let cost = Math.hypot(left - idealX, top - idealY);
      for (const { rect, cost: extra } of obstacles) {
        // Rounding to whole pixels may eat up to one pixel of the gap.
        if (overlaps({ left, top, width, height }, rect, gap - 1)) cost += extra;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = { left, top };
      }
    }
  }
  return { ...best, tail: tailSide({ ...best, width, height }, speaker) };
}

function overlaps(a: Rect, b: Rect, gap: number): boolean {
  return (
    a.left < b.left + b.width + gap &&
    b.left < a.left + a.width + gap &&
    a.top < b.top + b.height + gap &&
    b.top < a.top + a.height + gap
  );
}

function tailSide(box: Rect, speaker: Rect): TailSide {
  if (box.top + box.height <= speaker.top) return 'bottom';
  if (box.top >= speaker.top + speaker.height) return 'top';
  if (box.left + box.width <= speaker.left) return 'right';
  if (box.left >= speaker.left + speaker.width) return 'left';
  return 'none';
}
