import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../src/config/office';
import { parseWorld } from '../src/world/loader';
import { staffWorld } from '../src/world/staffing';

/** The sample team the tests run with, as a file for the command line helper. */
export const FIXTURE_CONFIG = fileURLToPath(new URL('./fixtures/office.config.json', import.meta.url));

/** The office as it ships, with nobody in it yet. */
export const { world: emptyWorld } = parseWorld(
  JSON.parse(readFileSync(new URL('../public/assets/world.json', import.meta.url), 'utf8')),
);

/** The office with the sample team at their desks, as the game shows it. */
export const world = staffWorld(emptyWorld, CONFIG);
