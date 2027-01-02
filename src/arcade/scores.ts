import { defaultStorage, type StorageLike } from '../state/progress';
import type { GameId } from './types';

const KEY = 'office.arcade.v1.';
const MAX_SCORE = 1_000_000_000;

/** The best score of each game. Never throws, whatever storage does. */
export class HighScores {
  private readonly best = new Map<GameId, number>();

  constructor(private readonly storage: StorageLike | null = defaultStorage()) {}

  get(id: GameId): number {
    return this.best.get(id) ?? this.reload(id);
  }

  /** Looks at the saved score again, since the office may be open in another tab too. */
  reload(id: GameId): number {
    const value = Math.max(this.best.get(id) ?? 0, this.read(id));
    this.best.set(id, value);
    return value;
  }

  /** True for a new best. */
  submit(id: GameId, score: number): boolean {
    if (!Number.isInteger(score) || score <= this.reload(id)) return false;
    const value = Math.min(score, MAX_SCORE);
    this.best.set(id, value);
    try {
      this.storage?.setItem(KEY + id, String(value));
    } catch {
      // Storage full or blocked: the score lasts for this visit only.
    }
    return true;
  }

  private read(id: GameId): number {
    try {
      const saved = Number(this.storage?.getItem(KEY + id) ?? 0);
      if (Number.isInteger(saved) && saved > 0 && saved <= MAX_SCORE) return saved;
    } catch {
      // Blocked storage: start from zero.
    }
    return 0;
  }
}
