import { CONFIG } from '../../src/config/office.js';

/** The coworkers of office.config.json, the only ids the API accepts. */
export const BOT_IDS: readonly string[] = CONFIG.coworkers.map((c) => c.id);

/** The GitHub account whose links may be stored, empty when there is none. */
export const OWNER = CONFIG.github.owner;

export const isBotId = (value: unknown): value is string => typeof value === 'string' && BOT_IDS.includes(value);
