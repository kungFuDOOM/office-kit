/** Shared types. World types mirror the data contract after normalization by the loader. */

export type Facing = 'down' | 'up' | 'left' | 'right';
export const FACINGS: readonly Facing[] = ['down', 'up', 'left', 'right'];

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** [column, row] in the sprite sheet. */
export type Frame = readonly [number, number];
export type AnimationSet = Record<Facing, Frame[]>;

export interface CharacterDef {
  sheet: string;
  portrait: string;
  frameWidth: number;
  frameHeight: number;
  anchorX: number;
  anchorY: number;
  animations: { idle: AnimationSet; walk: AnimationSet };
}

export interface TileDef {
  image: string;
  solid: boolean;
}

export interface PropDef {
  image: string;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
}

export type PropLayer = 'floor' | 'sorted' | 'above';

export interface PropPlacement {
  id: string;
  type: string;
  /** Anchor position in tile units, may be fractional. */
  x: number;
  y: number;
  collision?: Rect;
  layer: PropLayer;
}

export interface DoorDef extends Rect {
  id: string;
  target: string;
  /** Tile the player arrives on in the target map. */
  targetX: number;
  targetY: number;
  facing: Facing;
  label: string;
}

export type NpcBehavior = 'wander' | 'desk';

export interface NpcDef {
  id: string;
  name: string;
  role: string;
  /** Home tile (integer tile coordinates). */
  x: number;
  y: number;
  facing: Facing;
  behavior: NpcBehavior;
  wanderRadius: number;
  color: string;
  /** Which office the coworker belongs to. Left out means this one. */
  office?: string;
}

/** The office marker of this office's own coworkers. */
export const OWN_OFFICE = 'own';

/** A chair behind a desk. */
export interface DeskDef {
  x: number;
  y: number;
  facing: Facing;
}

export interface ObjectDef {
  id: string;
  x: number;
  y: number;
  name: string;
  text: string;
}

/** What an idle coworker is up to at a hangout. Picks the little picture beside the head. */
export type Mood =
  | 'coffee' | 'snack' | 'chat' | 'lounge' | 'window' | 'zen' | 'arcade' | 'doze' | 'phone' | 'shuffle';
export const MOODS: readonly Mood[] = [
  'coffee', 'snack', 'chat', 'lounge', 'window', 'zen', 'arcade', 'doze', 'phone', 'shuffle',
];

/** A spot that belongs to one coworker while they have nothing to do. */
export interface HangoutDef {
  id: string;
  /** The coworker this spot is reserved for, empty until somebody gets it. */
  bot: string;
  zone: string;
  mood: Mood;
  /** Integer tile coordinates. */
  x: number;
  y: number;
  facing: Facing;
  /** How many tiles around the spot they stroll, 0 for someone who stays put. */
  wander: number;
}

/** What the one room of a linked floor has on top of an ordinary map. Never comes from world.json. */
export interface LinkedRoom {
  /** The plaque on the back wall. */
  sign: { title: string; subtitle: string; x: number; width: number };
  /** Tall screens zoom so that this many tiles fit across, and at least this many from top to bottom,
   *  below the `top` tiles that are left out on arrival. */
  fit?: { across: number; high: number; top: number };
  /** Left edge and foot of the elevator doors, in tiles. */
  elevator: { x: number; foot: number };
  /** Where the player steps in, next to the desks. */
  arrival: Vec2;
}

export interface MapDef {
  linked?: LinkedRoom;
  id: string;
  name: string;
  width: number;
  height: number;
  spawn: Vec2;
  ground: string[];
  overlay: string[] | null;
  legend: Record<string, string>;
  props: PropPlacement[];
  doors: DoorDef[];
  npcs: NpcDef[];
  /** Where somebody can be seated, see world/staffing.ts. */
  desks?: DeskDef[];
  /** Everybody has one in the Break Room and a few elsewhere. */
  hangouts?: HangoutDef[];
  objects: ObjectDef[];
  lighting: { color: string; alpha: number } | null;
}

export interface WorldData {
  version: number;
  tileSize: number;
  startMap: string;
  characters: Record<string, CharacterDef>;
  tiles: Record<string, TileDef>;
  props: Record<string, PropDef>;
  ui: Record<string, string>;
  maps: Record<string, MapDef>;
}

export const PLAYER_ID = 'owner';

/** Convert a contract tile coordinate to the walking position at its center. */
export function tileCenter(x: number, y: number): Vec2 {
  return { x: x + 0.5, y: y + 0.5 };
}
