import { CONFIG } from '../../src/config/office.js';

/** The coworkers of office.config.json, the only ids the API accepts. */
export const BOT_IDS: readonly string[] = CONFIG.coworkers.map((c) => c.id);

/** The GitHub account whose links may be stored, empty when there is none. */
export const OWNER = CONFIG.github.owner;

export const isBotId = (value: unknown): value is string => typeof value === 'string' && BOT_IDS.includes(value);

/**
 * Whether this office's own roster has the bot. Anything only an owner may do with a bot asks this, so a coworker of
 * a linked office, whose id carries a prefix such as `guest:3:ada`, is never taken for one of ours.
 */
export const isOwnBot = (id: string): boolean => BOT_IDS.includes(id);

export const botName = (id: string): string => CONFIG.coworkers.find((c) => c.id === id)?.name ?? id;
