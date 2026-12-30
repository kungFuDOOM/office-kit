import { ZONES, type Coworker, type OfficeConfig, type Zone } from '../config/office';
import type { CharacterDef, HangoutDef, MapDef, NpcDef, WorldData } from '../types';
import { PLAYER_ID } from '../types';

/** The order in which rooms fill up for people without a zone, or whose zone is full. The lead desk goes last. */
const FILL_ORDER: readonly Zone[] = ['dev', 'gamelab', 'ops', 'media', 'server', 'boss'];
const BREAK_ROOM = 'breakroom';
const COLORS = ['#d9542b', '#4f86f7', '#22c55e', '#a855f7', '#eab308', '#06b6d4', '#e85d75', '#84cc16'] as const;

interface Seat {
  zone: Zone;
  index: number;
}

/** Which desk everybody gets. People with a zone choose first, then everyone else in the order of the config. */
export function assignDesks(coworkers: readonly Coworker[], desks: Readonly<Record<Zone, number>>): Map<string, Seat> {
  const used: Record<Zone, number> = { boss: 0, dev: 0, gamelab: 0, ops: 0, media: 0, server: 0 };
  const seats = new Map<string, Seat>();
  const take = (id: string, zone: Zone): boolean => {
    if (used[zone] >= desks[zone]) return false;
    seats.set(id, { zone, index: used[zone]++ });
    return true;
  };
  for (const { id, zone } of coworkers) if (zone) take(id, zone);
  for (const { id } of coworkers) if (!seats.has(id)) FILL_ORDER.some((zone) => take(id, zone));
  return seats;
}

/** Picks entry number i of n so that a small team is spread over the whole list. */
function spread<T>(spots: readonly T[], i: number, n: number): T | undefined {
  return spots[Math.floor((i * spots.length) / Math.max(n, 1))];
}

/**
 * Puts the team of the config into an empty office: a desk and a few break spots for everyone, and the art of
 * the chosen look under their id. Coworkers there is no desk for stay away. The world is left as it was.
 */
export function staffWorld(world: WorldData, config: OfficeConfig): WorldData {
  const maps: Record<string, MapDef> = Object.fromEntries(
    Object.entries(world.maps).map(([id, map]) => [id, { ...map, npcs: [] as NpcDef[], hangouts: [] as HangoutDef[] }]),
  );
  const desks = Object.fromEntries(ZONES.map((zone) => [zone, world.maps[zone]?.desks?.length ?? 0])) as Record<Zone, number>;
  const seats = assignDesks(config.coworkers, desks);
  const team = config.coworkers.filter(({ id }) => seats.has(id));

  const characters: Record<string, CharacterDef> = {};
  const addCharacter = (id: string, sprite: string): void => {
    const art = world.characters[sprite];
    if (art) characters[id] = art;
  };
  addCharacter(PLAYER_ID, config.owner.sprite);

  const breakSpots = world.maps[BREAK_ROOM]?.hangouts ?? [];
  const otherSpots = Object.values(world.maps).flatMap((map) =>
    map.id === BREAK_ROOM ? [] : (map.hangouts ?? []).map((spot) => ({ map: map.id, spot })),
  );
  const strolls = otherSpots.filter(({ spot }) => (spot.wander ?? 0) > 0);
  const stands = otherSpots.filter(({ spot }) => !spot.wander);
  const taken = new Set<number>();
  /** A free place to stand that is not in the room of the stroll, looked for from an even share of the list on. */
  const standFor = (i: number, not: string | undefined): (typeof stands)[number] | undefined => {
    const from = Math.floor((i * stands.length) / Math.max(team.length, 1));
    for (let step = 0; step < stands.length; step++) {
      const at = (from + step) % stands.length;
      if (taken.has(at) || stands[at]!.map === not) continue;
      taken.add(at);
      return stands[at];
    }
    return undefined;
  };

  team.forEach((coworker, i) => {
    const { id, name, role, sprite } = coworker;
    addCharacter(id, sprite);
    const seat = seats.get(id)!;
    const desk = world.maps[seat.zone]!.desks![seat.index]!;
    maps[seat.zone]!.npcs.push({
      id, name, role, x: desk.x, y: desk.y, facing: desk.facing,
      behavior: 'desk', wanderRadius: 0, color: COLORS[i % COLORS.length]!,
    });
    // The Break Room first, then somewhere to stroll and somewhere to stand in two other rooms.
    const rest = spread(breakSpots, i, team.length);
    if (rest) maps[BREAK_ROOM]!.hangouts!.push({ ...rest, bot: id });
    const stroll = spread(strolls, i, team.length);
    for (const away of [stroll, standFor(i, stroll?.map)]) {
      if (away) maps[away.map]!.hangouts!.push({ ...away.spot, bot: id });
    }
  });

  return { ...world, characters, maps };
}
