import { BricksGame } from './bricks';
import type { HighScores } from './scores';
import { ShooterGame } from './shooter';
import { SnakeGame } from './snake';
import { GAMES, type ArcadeEvent, type ArcadeInput, type GameId, type Rng } from './types';

export type ArcadeGame = SnakeGame | BricksGame | ShooterGame;

/** A short countdown after a pause, so nobody is thrown straight back into it. */
export const RESUME_TIME = 0.9;

function createGame(id: GameId, rng: Rng): ArcadeGame {
  if (id === 'snake') return new SnakeGame(rng);
  if (id === 'bricks') return new BricksGame(rng);
  return new ShooterGame(rng);
}

/** One visit to a cabinet: the game picker, the running game, pause and high scores. */
export class ArcadeSession {
  /** The highlighted game in the picker, and the one that is running. */
  selected: GameId = 'snake';
  /** Null while the picker is up. */
  game: ArcadeGame | null = null;
  paused = false;
  /** The running or finished game beat the best score from before it. */
  newBest = false;
  /** Seconds left of the countdown after a pause. */
  resumeIn = 0;
  /** The best score when this game began. */
  bestBefore = 0;
  private ended = false;

  constructor(
    readonly scores: HighScores,
    private readonly rng: Rng = Math.random,
  ) {}

  open(id: GameId): void {
    this.leave();
    this.selected = id;
    for (const game of GAMES) this.scores.reload(game.id);
  }

  select(id: GameId): void {
    if (!this.game) this.selected = id;
  }

  /** Moves the highlight in the picker, around the ends. */
  move(delta: number): void {
    const index = GAMES.findIndex((game) => game.id === this.selected);
    this.select(GAMES[(index + delta + GAMES.length) % GAMES.length]!.id);
  }

  play(id: GameId = this.selected): void {
    this.leave();
    this.selected = id;
    this.game = createGame(id, this.rng);
    this.bestBefore = this.scores.get(id);
  }

  /** Back to the picker. A score reached so far still counts. */
  leave(): void {
    this.save();
    this.game = null;
    this.paused = false;
    this.resumeIn = 0;
    this.newBest = false;
    this.ended = false;
  }

  /** Keeps the score so far, for a page that may be gone in a moment. */
  save(): void {
    if (this.game) this.scores.submit(this.game.kind, this.game.score);
  }

  pause(): void {
    if (this.game?.status !== 'playing') return;
    this.paused = true;
    this.resumeIn = 0;
  }

  togglePause(): void {
    if (this.paused) this.resume();
    else this.pause();
  }

  /** What happened since the last call. */
  takeEvents(): ArcadeEvent[] {
    return this.game?.events.splice(0) ?? [];
  }

  update(dt: number, input: ArcadeInput): void {
    const { game } = this;
    if (!game) return;
    if (this.paused) {
      if (input.action) this.resume();
      return;
    }
    if (this.resumeIn > 0) {
      this.resumeIn = Math.max(this.resumeIn - dt, 0);
      // Time stands still, but a turn or a drag made now is not lost.
      game.update(0, { ...input, action: false, fire: false });
      return;
    }
    game.update(dt, input);
    if (this.ended && game.status !== 'over') {
      this.ended = false;
      this.newBest = false;
      this.bestBefore = this.scores.get(game.kind);
    }
    if (!this.newBest && game.score > this.bestBefore) {
      this.newBest = true;
      // The very first game has nothing to beat, so it is not worth a fanfare.
      if (this.bestBefore > 0) game.events.push({ cue: 'record', x: 0, y: 0 });
    }
    if (game.status === 'over' && !this.ended) {
      this.ended = true;
      this.save();
    }
  }

  private resume(): void {
    const { game } = this;
    this.paused = false;
    // A ball that still waits on the paddle needs no countdown.
    this.resumeIn = game?.kind === 'bricks' && game.serving ? 0 : RESUME_TIME;
  }
}
