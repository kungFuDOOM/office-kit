/** Turns another office's floor into a world and a live status the game already knows how to show. */
import { CONFIG, OWNER_SPRITE, type Coworker, type OfficeConfig } from '../config/office';
import type { BotLive, LiveBots } from '../live/status';
import type { WorldData } from '../types';
import { staffWorld } from '../world/staffing';
import type { FloorBot } from './types';

/** No configured coworker can have an id like this, so a visitor never borrows the name or work of a local one. */
export const floorId = (index: number): string => `~${index}`;

/** Their own sprite when this office has it, otherwise one of the first six workers. */
export function floorSprite(world: WorldData, sprite: string, index: number): string {
  return sprite && sprite !== OWNER_SPRITE && Object.hasOwn(world.characters, sprite) ? sprite : `worker-0${(index % 6) + 1}`;
}

/** The empty office with the other team at its desks. `empty` still has its characters under their sprite names. */
export function floorWorld(empty: WorldData, officeName: string, bots: readonly FloorBot[]): WorldData {
  const coworkers: Coworker[] = bots.map((bot, i) => ({
    id: floorId(i),
    name: bot.name,
    role: bot.role,
    bio: `Works at ${officeName}.`,
    sprite: floorSprite(empty, bot.sprite, i),
    zone: null,
    repos: [],
    aliases: [],
  }));
  const config: OfficeConfig = { ...CONFIG, officeName, coworkers };
  return staffWorld(empty, config);
}

export function floorStatus(bots: readonly FloorBot[]): LiveBots {
  return new Map(
    bots.map((bot, i): [string, BotLive] => [
      floorId(i),
      { status: bot.status, task: bot.task_summary ?? null, swarm: bot.swarm_level },
    ]),
  );
}

/** Changes when somebody has to be seated again. */
export const rosterKey = (bots: readonly FloorBot[]): string =>
  JSON.stringify(bots.map(({ id, name, role, sprite }) => [id, name, role, sprite]));
