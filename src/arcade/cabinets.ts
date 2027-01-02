import type { MapDef, ObjectDef } from '../types';
import type { GameId } from './types';

const CABINET = 'arcade_cabinet';
/** An object this close to a cabinet is that cabinet. */
const SAME_SPOT = 1.5;

/** Which game each cabinet has ready. */
const CABINET_GAMES: Readonly<Record<string, GameId>> = {
  lab_arcade_l: 'snake',
  lab_arcade_r: 'bricks',
  brk_arcade: 'shooter',
};

export interface Cabinets {
  /** The map with something to interact with on every cabinet. */
  map: MapDef;
  /** Object id to the game of that cabinet. */
  games: ReadonlyMap<string, GameId>;
}

export function addCabinets(map: MapDef): Cabinets {
  const objects: ObjectDef[] = [...map.objects];
  const games = new Map<string, GameId>();
  for (const prop of map.props) {
    if (prop.type !== CABINET) continue;
    const gap = (o: ObjectDef): number => Math.hypot(o.x + 0.5 - prop.x, o.y + 0.5 - prop.y);
    let object = map.objects.filter((o) => gap(o) <= SAME_SPOT).sort((a, b) => gap(a) - gap(b))[0];
    if (!object) {
      object = {
        id: `play_${prop.id}`,
        x: prop.x - 0.5,
        y: prop.y - 0.5,
        name: 'Retro Arcade Cabinet',
        text: 'A glowing cabinet, waiting for a player.',
      };
      objects.push(object);
    }
    games.set(object.id, CABINET_GAMES[prop.id] ?? 'snake');
  }
  return { map: { ...map, objects }, games };
}
