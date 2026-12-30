/**
 * The team in office.config.json, tidied up. Shared by the game, the API and the scripts, so this file imports
 * nothing but the JSON itself.
 */
import raw from '../../office.config.json' with { type: 'json' };
import customSprites from './custom-sprites.json' with { type: 'json' };

export const ZONES = ['boss', 'dev', 'gamelab', 'ops', 'media', 'server'] as const;
export type Zone = (typeof ZONES)[number];

/** One desk for everybody. */
export const MAX_COWORKERS = 30;
export const WORKER_SPRITES: readonly string[] = Array.from({ length: 12 }, (_, i) => `worker-${String(i + 1).padStart(2, '0')}`);
export const OWNER_SPRITE = 'owner';
/** Added by art-source/import_character.py --register. */
export const CUSTOM_SPRITES: readonly string[] = customSprites;

export interface Coworker {
  id: string;
  name: string;
  role: string;
  bio: string;
  sprite: string;
  zone: Zone | null;
  repos: string[];
  aliases: string[];
}

export interface OfficeConfig {
  officeName: string;
  owner: { name: string; sprite: string };
  github: { owner: string; defaultRepos: string[] };
  coworkers: Coworker[];
}

export interface ParsedConfig {
  config: OfficeConfig;
  /** What had to be left out or replaced. */
  warnings: string[];
}

/** Lowercase letters, digits, dashes and underscores. */
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const GITHUB_NAME = /^[\w.-]{1,100}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function text(value: unknown, fallback: string, max: number): string {
  const line = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return line ? Array.from(line).slice(0, max).join('') : fallback;
}

const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()) : [];

const repoNames = (value: unknown): string[] => list(value).filter((name) => name === '*' || GITHUB_NAME.test(name));

export function parseConfig(input: unknown): ParsedConfig {
  const warnings: string[] = [];
  const root = isObject(input) ? input : {};
  const owner = isObject(root.owner) ? root.owner : {};
  const github = isObject(root.github) ? root.github : {};

  const sprite = (value: unknown, fallback: string, where: string): string => {
    if (typeof value === 'string' && (value === OWNER_SPRITE || WORKER_SPRITES.includes(value) || CUSTOM_SPRITES.includes(value))) return value;
    if (value !== undefined) warnings.push(`${where}: unknown sprite, using ${fallback}`);
    return fallback;
  };

  const coworkers: Coworker[] = [];
  const ids = new Set<string>([OWNER_SPRITE]);
  for (const [index, entry] of (Array.isArray(root.coworkers) ? root.coworkers : []).entries()) {
    const where = `coworkers[${index}]`;
    if (!isObject(entry) || typeof entry.id !== 'string' || !ID.test(entry.id)) {
      warnings.push(`${where}: needs an id of lowercase letters, digits, - or _, left out`);
      continue;
    }
    const { id } = entry;
    if (ids.has(id)) {
      warnings.push(`${where}: the id ${id} is taken, left out`);
      continue;
    }
    if (coworkers.length >= MAX_COWORKERS) {
      warnings.push(`${where}: there are only ${MAX_COWORKERS} desks, ${id} is left out`);
      continue;
    }
    ids.add(id);
    const zone = ZONES.find((name) => name === entry.zone) ?? null;
    if (entry.zone !== undefined && entry.zone !== null && entry.zone !== '' && !zone) warnings.push(`${where}: unknown zone, ignored`);
    coworkers.push({
      id,
      name: text(entry.name, id, 40),
      role: text(entry.role, 'Team member', 60),
      bio: text(entry.bio, 'Part of the team.', 200),
      sprite: sprite(entry.sprite, WORKER_SPRITES[coworkers.length % WORKER_SPRITES.length]!, where),
      zone,
      repos: repoNames(entry.repos),
      aliases: list(entry.aliases),
    });
  }

  const account = text(github.owner, '', 100);
  return {
    config: {
      officeName: text(root.officeName, 'Bot Office', 60),
      owner: { name: text(owner.name, 'Owner', 40), sprite: sprite(owner.sprite, OWNER_SPRITE, 'owner') },
      github: { owner: GITHUB_NAME.test(account) ? account : '', defaultRepos: repoNames(github.defaultRepos) },
      coworkers,
    },
    warnings,
  };
}

export const CONFIG: OfficeConfig = parseConfig(raw).config;
