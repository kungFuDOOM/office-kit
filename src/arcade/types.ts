export type GameId = 'snake' | 'bricks' | 'shooter';
export type Dir = 'up' | 'down' | 'left' | 'right';
export type Rng = () => number;
export type Status = 'ready' | 'playing' | 'over';

/** The size of every game's picture, in game pixels. */
export const VIEW_W = 240;
export const VIEW_H = 168;

/** A game over screen ignores the action button this long, so a late shot does not skip the score. */
export const RESTART_DELAY = 1;

/** Something that just happened in a game, for the sounds and the sparks. */
export type Cue =
  | 'start' | 'over' | 'record'
  | 'eat' | 'crash'
  | 'launch' | 'wall' | 'paddle' | 'crack' | 'brick' | 'lost' | 'clear'
  | 'shot' | 'chip' | 'blast' | 'hurt';

export interface ArcadeEvent {
  cue: Cue;
  /** Where it happened, in game pixels. */
  x: number;
  y: number;
  points?: number;
  /** The row of a brick, which decides its color. */
  row?: number;
}

export interface ArcadeInput {
  /** Directions held down right now. */
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  /** The action button is held down. */
  fire: boolean;
  /** Directions pressed or swiped since the last step, oldest first. */
  turns: readonly Dir[];
  /** The action button was pressed since the last step. */
  action: boolean;
  /** Finger travel since the last step, in game pixels. */
  dragX: number;
  dragY: number;
}

export const idleInput = (): ArcadeInput => ({
  left: false,
  right: false,
  up: false,
  down: false,
  fire: false,
  turns: [],
  action: false,
  dragX: 0,
  dragY: 0,
});

export interface GameInfo {
  id: GameId;
  name: string;
  blurb: string;
  /** What the action button does. */
  action: string;
  /** Whether up and down are of any use. */
  vertical: boolean;
  /** How to play, with keys and with fingers. */
  keys: string;
  touch: string;
}

export const GAMES: readonly GameInfo[] = [
  {
    id: 'snake',
    name: 'Cable Snake',
    blurb: 'Eat snacks, avoid your own tail',
    action: 'Start',
    vertical: true,
    keys: 'Arrows or WASD to steer',
    touch: 'Swipe or use the pad to steer',
  },
  {
    id: 'bricks',
    name: 'Desk Breaker',
    blurb: 'Bounce the ball, clear the desk',
    action: 'Launch',
    vertical: false,
    keys: 'Left and right to move, Space to launch',
    touch: 'Drag or use the pad to move, tap to launch',
  },
  {
    id: 'shooter',
    name: 'Star Shift',
    blurb: 'Dodge and blast the falling rocks',
    action: 'Fire',
    vertical: true,
    keys: 'Arrows or WASD to fly, hold Space to fire',
    touch: 'Drag to fly and fire, or use the buttons',
  },
];

export const gameInfo = (id: GameId): GameInfo => GAMES.find((game) => game.id === id)!;
