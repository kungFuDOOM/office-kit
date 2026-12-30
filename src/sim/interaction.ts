import type { Facing, ObjectDef, Vec2 } from '../types';

export const NPC_RANGE = 1.9;
export const OBJECT_RANGE = 1.6;

const FACING_BONUS = 0.35;
const NPC_BONUS = 0.15;
/** Cosine of the half angle of the cone that counts as "in front". */
export const FRONT_COS = 0.6;

export interface Target {
  kind: 'npc' | 'object';
  id: string;
  name: string;
  distance: number;
}

export const DIRECTION: Record<Facing, Vec2> = {
  down: { x: 0, y: 1 },
  up: { x: 0, y: -1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export function findTarget(
  player: Vec2 & { facing: Facing },
  npcs: readonly { id: string; name: string; x: number; y: number }[],
  objects: readonly ObjectDef[],
): Target | null {
  const dir = DIRECTION[player.facing];
  let best: Target | null = null;
  let bestScore = Infinity;

  const consider = (kind: Target['kind'], id: string, name: string, x: number, y: number): void => {
    const dx = x - player.x;
    const dy = y - player.y;
    const distance = Math.hypot(dx, dy);
    if (!(distance <= (kind === 'npc' ? NPC_RANGE : OBJECT_RANGE))) return;
    let score = distance;
    if (dx * dir.x + dy * dir.y >= distance * FRONT_COS) score -= FACING_BONUS;
    if (kind === 'npc') score -= NPC_BONUS;
    if (score < bestScore) {
      bestScore = score;
      best = { kind, id, name, distance };
    }
  };

  for (const n of npcs) consider('npc', n.id, n.name, n.x, n.y);
  for (const o of objects) consider('object', o.id, o.name, o.x + 0.5, o.y + 0.5);
  return best;
}

export function facingToward(from: Vec2, to: Vec2): Facing {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy < 0 ? 'up' : 'down';
}
