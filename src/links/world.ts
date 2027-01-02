/**
 * Turns another office's floor into a world and a live status the game already knows how to show. A linked floor is
 * one room of its own with everybody at a desk, so that the whole team is in view on arrival. It is built here from
 * the tiles and furniture of the kit, and looks unlike any room of the home office.
 */
import { CONFIG, OWNER_SPRITE } from '../config/office';
import type { BotLive, LiveBots } from '../live/status';
import { PLAYER_ID, type LinkedRoom, type MapDef, type NpcDef, type PropPlacement, type Rect, type WorldData } from '../types';
import { ELEVATOR } from '../world/elevator';
import type { FloorBot } from './types';

/** Which other office a floor shows: `guest:<inviteId>` or `link:<linkId>`. */
export const floorOffice = (kind: 'guest' | 'visit', id: number): string => `${kind === 'guest' ? 'guest' : 'link'}:${id}`;

/** No configured coworker can have an id with a colon, so a visitor never borrows the name or work of a local one. */
export const floorId = (office: string, botId: string): string => `${office}:${botId}`;

/** Their own sprite when this office has it, otherwise one of the first six workers. */
export function floorSprite(world: WorldData, sprite: string, index: number): string {
  return sprite && sprite !== OWNER_SPRITE && Object.hasOwn(world.characters, sprite) ? sprite : `worker-0${(index % 6) + 1}`;
}

export const FLOOR_MAP = 'floor';

export interface FloorLayout {
  /** Whose coworkers these are, see floorOffice. */
  office: string;
  /** A guest floor in this office, or a visit to theirs. Each has its own colors. */
  kind: 'guest' | 'visit';
  /** A screen taller than wide, which gets fewer desks side by side. */
  narrow: boolean;
  /** A tall screen with little height to spare, where a small team sits three across in two rows. */
  squat?: boolean;
  title: string;
  subtitle: string;
}

/** Desks are this many tiles apart, both ways. */
const PITCH = 3;
/** The chairs of the first row. */
const FIRST_ROW = 4;
/**
 * What a tall screen shows of a floor: the dark top of the back wall is left out, and everything from there down to
 * the name plates of the third row is in view.
 */
const TALL_VIEW = { top: 1, high: 10.75 };
/** The same for two rows of three. A hair less across than the desks take, which lets a small phone zoom in. */
const SQUAT_VIEW = { across: 7.8, top: 1, high: 7.75 };
const DESKS = ['dev_desk_code', 'dev_desk_art', 'dev_desk_extra', 'dev_desk_print'] as const;
const COLORS = ['#d9542b', '#4f86f7', '#22c55e', '#a855f7', '#eab308', '#06b6d4'] as const;

const STYLES = {
  guest: { floor: 'floor_dev_carpet', wall: 'dev' },
  visit: { floor: 'floor_mahogany', wall: 'boss' },
} as const;

/** Two or three desks side by side on a tall screen. On a wide one, six make two full rows. */
const columns = (count: number, narrow: boolean, squat: boolean): number => {
  if (squat && count <= 6) return Math.max(1, Math.min(count, 3));
  if (narrow) return Math.max(1, count <= 8 ? Math.min(count, 2) : 3);
  return Math.max(1, count <= 4 ? count : count <= 6 ? 3 : count <= 8 ? 4 : count <= 10 ? 5 : 6);
};

/** A small team gets more space between its desks where the screen is wide. */
const pitchAcross = (cols: number, narrow: boolean): number => (!narrow && cols <= 4 ? PITCH + 1 : PITCH);

/** Chosen so that the desks sit exactly in the middle. */
function roomWidth(cols: number, narrow: boolean, squat: boolean): number {
  if (squat && cols === 3) return 9;
  if (narrow) return cols === 1 ? 7 : cols === 2 ? 8 : 11;
  return (20 - pitchAcross(cols, narrow) * (cols - 1) - 1) % 2 === 0 ? 20 : 21;
}

const prop = (type: string, x: number, y: number, collision?: Rect, layer: PropPlacement['layer'] = 'sorted'): PropPlacement => ({
  id: `${type}_${x}_${y}`,
  type,
  x,
  y,
  layer,
  ...(collision ? { collision } : {}),
});

/** A piece of furniture that stands on the floor, solid around its foot. */
const standing = (type: string, x: number, y: number, w: number, h = 0.65): PropPlacement =>
  prop(type, x, y, { x: x - w / 2, y: y - h - 0.05, w, h });

function floorRoom(npcs: NpcDef[], cols: number, x0: number, { kind, narrow, squat = false, title, subtitle }: FloorLayout): MapDef {
  const rows = Math.max(1, Math.ceil(npcs.length / cols));
  const width = roomWidth(cols, narrow, squat);
  const end = FIRST_ROW + rows * PITCH;
  // Tall enough to fill the screen. A tall one needs no more than the wall below the last row.
  const height = narrow ? Math.max(13, end + 1) : Math.max(12, end + 2);
  const { floor, wall } = STYLES[kind];

  const line = (edge: string, fill: string): string => edge + fill.repeat(width - 2) + edge;
  const ground = [
    line('#', '#'),
    line('#', 'T'),
    line('#', 'B'),
    ...Array.from({ length: height - 4 }, () => line('#', '.')),
    line('#', '#'),
  ];
  const overlay = ground.map((_, y) => (y === 3 ? line(' ', 'S') : ' '.repeat(width)));

  const props: PropPlacement[] = npcs.map((npc, i) => {
    const x = npc.x + 0.5;
    const y = npc.y + 1.52;
    // Narrower than the picture, which leaves a way through between two desks.
    return { ...prop(DESKS[i % DESKS.length]!, x, y, { x: x - 0.7, y: y - 0.67, w: 1.4, h: 0.44 }), id: `desk_${i}` };
  });
  const bottom = height - 1.3;
  // Not where the last row of desks is.
  if (height - end >= 2) {
    props.push(standing('fengshui_bamboo', 1.7, bottom, 0.9), standing('fengshui_monstera', width - 1.7, bottom, 1));
  }
  // What is left below the desks becomes a corner to sit in.
  const middle = width / 2;
  if (height - 1 - end >= 3) {
    const y = end + 1.9;
    props.push(
      prop('fengshui_sage_rug', middle, y - 0.1, undefined, 'floor'),
      standing('sofa_teal', middle, y, 2.8, 0.8),
    );
    if (width >= 11) {
      props.push(standing('plant_potted', middle - 3, y, 0.8, 0.6), standing('plant_potted', middle + 3, y, 0.8, 0.6));
    }
  }
  if (!narrow) {
    props.push(
      prop('whiteboard', 4.5, 2.85, undefined, 'floor'),
      prop('framed_poster_dev', width - 4.5, 2.3, undefined, 'floor'),
    );
    if (x0 >= 4) props.push(standing('water_cooler', 2, 7.6, 0.9, 0.6), standing('plant_ficus', width - 2, 7.6, 1.2, 0.7));
  }

  // In the first aisle, between two desks and out of reach of both rows, so that nobody is covered on arrival. Not two
  // whole numbers, which teleport would take for a tile and move to its center.
  const pitch = pitchAcross(cols, narrow);
  const aisle = x0 + 0.5 + pitch * (Math.floor(cols / 2) - 0.5);
  const arrival = { x: cols > 1 ? aisle : x0 + 2, y: FIRST_ROW + 2.05 };
  // On a tall screen the sign hangs beside the elevator, which leaves it no room in the middle of the wall.
  const beside = { from: 2.65, to: width - 1.1 };
  const sign = narrow
    ? { title, subtitle, x: (beside.from + beside.to) / 2, width: beside.to - beside.from }
    : { title, subtitle, x: width / 2, width: Math.min(8, width - 5.4) };
  const linked: LinkedRoom = {
    sign,
    elevator: { x: 1.25, foot: ELEVATOR.foot },
    arrival,
    ...(narrow ? { fit: squat && cols === 3 ? SQUAT_VIEW : { across: cols > 2 ? 8.5 : 5.6, ...TALL_VIEW } } : {}),
  };

  return {
    id: FLOOR_MAP,
    name: title,
    width,
    height,
    spawn: { x: Math.floor(arrival.x), y: Math.floor(arrival.y) },
    ground,
    overlay,
    legend: {
      '.': floor,
      '#': `wall_${wall}_cap`,
      T: `wall_${wall}_top`,
      B: `wall_${wall}_bot`,
      S: 'ov_shadow_top',
    },
    props,
    doors: [],
    npcs,
    objects: [],
    lighting: kind === 'guest' ? { color: '#8ecbff', alpha: 0.06 } : { color: '#ffb870', alpha: 0.06 },
    linked,
  };
}

/** One room with the other team at its desks. `empty` still has its characters under their sprite names. */
export function floorWorld(empty: WorldData, bots: readonly FloorBot[], layout: FloorLayout): WorldData {
  const squat = layout.narrow && (layout.squat ?? false);
  const cols = columns(bots.length, layout.narrow, squat);
  const pitch = pitchAcross(cols, layout.narrow);
  const x0 = Math.floor((roomWidth(cols, layout.narrow, squat) - (pitch * (cols - 1) + 1)) / 2);
  const characters: WorldData['characters'] = {};
  const owner = empty.characters[CONFIG.owner.sprite];
  if (owner) characters[PLAYER_ID] = owner;
  const npcs = bots.map((bot, i): NpcDef => {
    const art = empty.characters[floorSprite(empty, bot.sprite, i)];
    const id = floorId(layout.office, bot.id);
    if (art) characters[id] = art;
    return {
      id,
      office: layout.office,
      name: bot.name,
      role: bot.role,
      // A last row that is not full moves to the middle.
      x: x0 + (i % cols) * pitch + Math.floor(((cols - Math.min(cols, bots.length - (i - (i % cols)))) * pitch) / 2),
      y: FIRST_ROW + Math.floor(i / cols) * PITCH,
      facing: 'down',
      behavior: 'desk',
      wanderRadius: 0,
      color: COLORS[i % COLORS.length]!,
    };
  });
  return { ...empty, startMap: FLOOR_MAP, characters, maps: { [FLOOR_MAP]: floorRoom(npcs, cols, x0, { ...layout, squat }) } };
}

export function floorStatus(bots: readonly FloorBot[], office: string): LiveBots {
  return new Map(
    bots.map((bot): [string, BotLive] => [
      floorId(office, bot.id),
      { status: bot.status, task: bot.task_summary ?? null, swarm: bot.swarm_level },
    ]),
  );
}

/** Changes when somebody has to be seated again. */
export const rosterKey = (bots: readonly FloorBot[]): string =>
  JSON.stringify(bots.map(({ id, name, role, sprite }) => [id, name, role, sprite]));
