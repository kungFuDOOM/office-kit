import type {
  AnimationSet,
  CharacterDef,
  DeskDef,
  DoorDef,
  Facing,
  Frame,
  HangoutDef,
  MapDef,
  Mood,
  NpcDef,
  ObjectDef,
  PropDef,
  PropLayer,
  PropPlacement,
  Rect,
  TileDef,
  Vec2,
  WorldData,
} from '../types';
import { FACINGS, MOODS } from '../types';

export interface LoadedWorld {
  world: WorldData;
  warnings: string[];
}

type Raw = Record<string, unknown>;
type Warn = (message: string) => void;

const LAYERS: readonly PropLayer[] = ['floor', 'sorted', 'above'];
const DEFAULT_COLOR = '#8fa3b8';
function isObject(v: unknown): v is Raw {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Own entries of an object, minus the one key that would alter a prototype when copied. */
function entries(v: unknown): [string, unknown][] {
  return isObject(v) ? Object.entries(v).filter(([k]) => k !== '__proto__') : [];
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim() !== '' ? v : fallback;
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function positive(v: unknown, fallback: number): number {
  const n = num(v, fallback);
  return n > 0 ? n : fallback;
}

/** Array items that are objects; anything else is reported and skipped. A missing list is fine. */
function list(v: unknown, where: string, warn: Warn): Raw[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    warn(`${where} is not a list, ignored`);
    return [];
  }
  return v.filter((item, i): item is Raw => {
    if (isObject(item)) return true;
    warn(`${where}[${i}] is not an object, dropped`);
    return false;
  });
}

function parseFacing(v: unknown, where: string, warn: Warn): Facing {
  if (FACINGS.includes(v as Facing)) return v as Facing;
  warn(`${where} has no valid facing, using down`);
  return 'down';
}

/** Whole tile coordinates, or null when they are missing. */
function parseTile(x: unknown, y: unknown, where: string, warn: Warn): Vec2 | null {
  const tx = num(x, NaN);
  const ty = num(y, NaN);
  if (Number.isNaN(tx) || Number.isNaN(ty)) return null;
  if (!Number.isInteger(tx) || !Number.isInteger(ty)) warn(`${where} is not a whole tile, rounded down`);
  return { x: Math.floor(tx), y: Math.floor(ty) };
}

function parseImage(v: unknown, where: string, warn: Warn): string {
  const path = str(v, '');
  if (path === '') warn(`${where} has no image path`);
  return path;
}

function parseFrames(v: unknown, where: string, warn: Warn): Frame[] {
  if (!Array.isArray(v)) return [];
  const frames: Frame[] = [];
  for (const f of v as unknown[]) {
    const [col, row] = Array.isArray(f) ? (f as unknown[]) : [];
    if (Number.isInteger(col) && Number.isInteger(row) && (col as number) >= 0 && (row as number) >= 0) {
      frames.push([col as number, row as number]);
    } else {
      warn(`${where} has an invalid frame, dropped`);
    }
  }
  return frames;
}

function parseAnimations(raw: unknown, where: string, warn: Warn): CharacterDef['animations'] {
  const source = isObject(raw) ? raw : {};
  const read = (name: string): AnimationSet => {
    const set = isObject(source[name]) ? source[name] : {};
    const out = {} as AnimationSet;
    for (const f of FACINGS) out[f] = parseFrames(set[f], `${where} ${name} ${f}`, warn);
    return out;
  };
  const idle = read('idle');
  const walk = read('walk');
  const firstOf = (name: string, facing: Facing, ...options: Frame[][]): Frame[] => {
    const own = options[0] ?? [];
    if (own.length > 0) return own;
    warn(`${where} is missing the ${name} ${facing} animation`);
    return options.find((o) => o.length > 0) ?? [[0, 0]];
  };
  const out = { idle: {} as AnimationSet, walk: {} as AnimationSet };
  for (const f of FACINGS) {
    out.idle[f] = firstOf('idle', f, idle[f], idle.down);
    out.walk[f] = firstOf('walk', f, walk[f], idle[f], walk.down, idle.down);
  }
  return out;
}

function parseCharacter(raw: Raw, where: string, warn: Warn): CharacterDef {
  for (const key of ['frameWidth', 'frameHeight', 'anchorX', 'anchorY']) {
    if (typeof raw[key] !== 'number') warn(`${where} is missing ${key}`);
  }
  const frameWidth = positive(raw.frameWidth, 48);
  const frameHeight = positive(raw.frameHeight, 48);
  return {
    sheet: parseImage(raw.sheet, `${where} sheet`, warn),
    portrait: parseImage(raw.portrait, `${where} portrait`, warn),
    frameWidth,
    frameHeight,
    anchorX: num(raw.anchorX, frameWidth / 2),
    anchorY: num(raw.anchorY, frameHeight - 2),
    animations: parseAnimations(raw.animations, where, warn),
  };
}

function parseProp(raw: Raw, where: string, warn: Warn): PropDef {
  for (const key of ['width', 'height', 'anchorX', 'anchorY']) {
    if (typeof raw[key] !== 'number') warn(`${where} is missing ${key}`);
  }
  const width = positive(raw.width, 32);
  const height = positive(raw.height, 32);
  return {
    image: parseImage(raw.image, where, warn),
    width,
    height,
    anchorX: num(raw.anchorX, width / 2),
    anchorY: num(raw.anchorY, height),
  };
}

function parseRect(raw: unknown): Rect | null {
  if (!isObject(raw)) return null;
  const r = { x: num(raw.x, NaN), y: num(raw.y, NaN), w: num(raw.w, NaN), h: num(raw.h, NaN) };
  return Number.isNaN(r.x + r.y + r.w + r.h) || r.w <= 0 || r.h <= 0 ? null : r;
}

function parseRows(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((row) => (typeof row === 'string' ? row : '')) : [];
}

/** Pads and trims to the map size. Padding is a space, which has no ground tile and so stays solid. */
function fitRows(rows: string[], width: number, height: number, where: string, warn: Warn): string[] {
  if (rows.length !== height) warn(`${where} has ${rows.length} rows, expected ${height}`);
  return Array.from({ length: height }, (_, y) => {
    const row = rows[y] ?? '';
    if (y < rows.length && row.length !== width) {
      warn(`${where} row ${y} is ${row.length} wide, expected ${width}`);
    }
    return row.slice(0, width).padEnd(width, ' ');
  });
}

function parsePlacement(raw: Raw, index: number, where: string, props: Record<string, PropDef>, warn: Warn): PropPlacement | null {
  const id = str(raw.id, `prop_${index}`);
  const type = str(raw.type, '');
  const x = num(raw.x, NaN);
  const y = num(raw.y, NaN);
  if (type === '' || Number.isNaN(x + y)) {
    warn(`${where} prop ${id} needs a type and a position, dropped`);
    return null;
  }
  if (!Object.hasOwn(props, type)) warn(`${where} prop ${id} has unknown type ${type}`);
  if (raw.layer !== undefined && !LAYERS.includes(raw.layer as PropLayer)) {
    warn(`${where} prop ${id} has an unknown layer, using sorted`);
  }
  const out: PropPlacement = {
    id,
    type,
    x,
    y,
    layer: LAYERS.includes(raw.layer as PropLayer) ? (raw.layer as PropLayer) : 'sorted',
  };
  if (raw.collision !== undefined && raw.collision !== null) {
    const collision = parseRect(raw.collision);
    if (collision) out.collision = collision;
    else warn(`${where} prop ${id} has an invalid collision rectangle, ignored`);
  }
  return out;
}

function parseNpc(raw: Raw, where: string, warn: Warn): NpcDef | null {
  const id = str(raw.id, '');
  const at = parseTile(raw.x, raw.y, `${where} npc ${id}`, warn);
  if (id === '' || !at) {
    warn(`${where} npc ${id || 'without an id'} needs an id and a position, dropped`);
    return null;
  }
  const behavior = raw.behavior === 'wander' ? 'wander' : 'desk';
  if (raw.behavior !== 'wander' && raw.behavior !== 'desk') {
    warn(`${where} npc ${id} has no valid behavior, using desk`);
  }
  return {
    id,
    name: str(raw.name, id),
    role: str(raw.role, ''),
    x: at.x,
    y: at.y,
    facing: parseFacing(raw.facing, `${where} npc ${id}`, warn),
    behavior,
    wanderRadius: Math.max(0, num(raw.wanderRadius, behavior === 'wander' ? 2 : 0)),
    color: str(raw.color, DEFAULT_COLOR),
  };
}

function parseHangout(raw: Raw, index: number, where: string, warn: Warn): HangoutDef | null {
  const id = str(raw.id, `hangout_${index}`);
  const bot = str(raw.bot, '');
  const at = parseTile(raw.x, raw.y, `${where} hangout ${id}`, warn);
  if (!at) {
    warn(`${where} hangout ${id} needs a position, dropped`);
    return null;
  }
  const mood = MOODS.find((known) => known === raw.mood);
  if (!mood) warn(`${where} hangout ${id} has no valid mood, using lounge`);
  return {
    id,
    bot,
    zone: str(raw.zone, ''),
    mood: mood ?? ('lounge' satisfies Mood),
    x: at.x,
    y: at.y,
    facing: parseFacing(raw.facing, `${where} hangout ${id}`, warn),
    wander: Math.max(0, num(raw.wander, 0)),
  };
}

function parseObject(raw: Raw, index: number, where: string, warn: Warn): ObjectDef | null {
  const id = str(raw.id, `object_${index}`);
  const x = num(raw.x, NaN);
  const y = num(raw.y, NaN);
  if (Number.isNaN(x + y)) {
    warn(`${where} object ${id} has no position, dropped`);
    return null;
  }
  const text = str(raw.text, '');
  if (text === '') warn(`${where} object ${id} has no text`);
  return { id, x, y, name: str(raw.name, 'Something interesting'), text };
}

const opacity = (v: unknown): number => Math.min(1, Math.max(0, num(v, 0)));

function parseLighting(raw: unknown): MapDef['lighting'] {
  if (!isObject(raw) || typeof raw.color !== 'string') return null;
  return { color: raw.color, alpha: opacity(raw.alpha) };
}

const present = <T>(v: T | null): v is T => v !== null;

function parseDesk(raw: Raw, where: string, warn: Warn): DeskDef | null {
  const at = parseTile(raw.x, raw.y, `${where} desk`, warn);
  if (!at) {
    warn(`${where} desk has no position, dropped`);
    return null;
  }
  return { x: at.x, y: at.y, facing: parseFacing(raw.facing, `${where} desk`, warn) };
}

/** Everything except doors, which need all maps to be known first. */
function parseMap(key: string, raw: Raw, props: Record<string, PropDef>, warn: Warn): MapDef | null {
  const where = `map ${key}`;
  const rows = parseRows(raw.ground);
  const rowWidth = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (rowWidth === 0) {
    warn(`${where} has no ground, dropped`);
    return null;
  }
  if (typeof raw.width !== 'number' || typeof raw.height !== 'number') warn(`${where} is missing its size`);
  const width = Math.floor(positive(raw.width, rowWidth)) || rowWidth;
  const height = Math.floor(positive(raw.height, rows.length)) || rows.length;
  // Doors and lookups go by key, so a different inner id could only cause confusion.
  if (raw.id !== undefined && raw.id !== key) warn(`${where} has a different id inside, using ${key}`);

  const overlay = parseRows(raw.overlay);
  const legend: Record<string, string> = {};
  for (const [char, tile] of entries(raw.legend)) {
    if (char.length === 1 && typeof tile === 'string') legend[char] = tile;
    else warn(`${where} legend entry "${char}" is invalid, dropped`);
  }

  const hangouts = list(raw.hangouts, `${where} hangouts`, warn)
    .map((h, i) => parseHangout(h, i, where, warn))
    .filter(present);

  const desks = list(raw.desks, `${where} desks`, warn)
    .map((d) => parseDesk(d, where, warn))
    .filter(present);

  const rawSpawn = isObject(raw.spawn) ? raw.spawn : {};
  let spawn = parseTile(rawSpawn.x, rawSpawn.y, `${where} spawn`, warn);
  if (!spawn) {
    warn(`${where} has no spawn, using the center`);
    spawn = { x: Math.floor(width / 2), y: Math.floor(height / 2) };
  }

  return {
    id: key,
    name: str(raw.name, key),
    width,
    height,
    spawn,
    ground: fitRows(rows, width, height, `${where} ground`, warn),
    overlay: overlay.length > 0 ? fitRows(overlay, width, height, `${where} overlay`, warn) : null,
    legend,
    props: list(raw.props, `${where} props`, warn)
      .map((p, i) => parsePlacement(p, i, where, props, warn))
      .filter(present),
    doors: [],
    npcs: list(raw.npcs, `${where} npcs`, warn)
      .map((n) => parseNpc(n, where, warn))
      .filter(present),
    ...(hangouts.length > 0 ? { hangouts } : {}),
    ...(desks.length > 0 ? { desks } : {}),
    objects: list(raw.objects, `${where} objects`, warn)
      .map((o, i) => parseObject(o, i, where, warn))
      .filter(present),
    lighting: parseLighting(raw.lighting),
  };
}

function parseDoor(raw: Raw, index: number, where: string, maps: Record<string, MapDef>, warn: Warn): DoorDef | null {
  const id = str(raw.id, `door_${index}`);
  const targetId = str(raw.target, '');
  const target = Object.hasOwn(maps, targetId) ? maps[targetId] : undefined;
  if (!target) {
    warn(`${where} door ${id} leads to unknown map "${targetId}", dropped`);
    return null;
  }
  const rect = parseRect({ x: raw.x, y: raw.y, w: raw.w ?? 1, h: raw.h ?? 1 });
  if (!rect) {
    warn(`${where} door ${id} has an invalid rectangle, dropped`);
    return null;
  }
  let arrival = parseTile(raw.targetX, raw.targetY, `${where} door ${id} target`, warn);
  if (!arrival) {
    warn(`${where} door ${id} has no target tile, using the spawn of ${targetId}`);
    arrival = target.spawn;
  }
  return {
    id,
    ...rect,
    target: targetId,
    targetX: arrival.x,
    targetY: arrival.y,
    facing: parseFacing(raw.facing, `${where} door ${id}`, warn),
    label: str(raw.label, target.name),
  };
}

/** Turns loosely shaped JSON into complete world data. Throws only when no map can be used. */
export function parseWorld(raw: unknown): LoadedWorld {
  if (!isObject(raw)) throw new Error('The world file is not a JSON object.');
  const warnings: string[] = [];
  const warn: Warn = (message) => warnings.push(message);

  const tiles: Record<string, TileDef> = {};
  for (const [key, value] of entries(raw.tiles)) {
    if (!isObject(value)) {
      warn(`tile ${key} is not an object, dropped`);
      continue;
    }
    tiles[key] = { image: parseImage(value.image, `tile ${key}`, warn), solid: value.solid === true };
  }

  const props: Record<string, PropDef> = {};
  for (const [key, value] of entries(raw.props)) {
    if (isObject(value)) props[key] = parseProp(value, `prop ${key}`, warn);
    else warn(`prop ${key} is not an object, dropped`);
  }

  const characters: Record<string, CharacterDef> = {};
  for (const [key, value] of entries(raw.characters)) {
    if (isObject(value)) characters[key] = parseCharacter(value, `character ${key}`, warn);
    else warn(`character ${key} is not an object, dropped`);
  }

  const ui: Record<string, string> = {};
  for (const [key, value] of entries(raw.ui)) {
    if (typeof value === 'string' && value !== '') ui[key] = value;
    else warn(`ui image ${key} has no path, dropped`);
  }

  const maps: Record<string, MapDef> = {};
  const rawMaps = entries(raw.maps);
  for (const [key, value] of rawMaps) {
    const map = isObject(value) ? parseMap(key, value, props, warn) : null;
    if (map) maps[key] = map;
    else if (!isObject(value)) warn(`map ${key} is not an object, dropped`);
  }
  const firstMap = Object.keys(maps)[0];
  if (firstMap === undefined) throw new Error('The world file does not contain a usable map.');

  for (const [key, value] of rawMaps) {
    const map = maps[key];
    if (!map || !isObject(value)) continue;
    map.doors = list(value.doors, `map ${key} doors`, warn)
      .map((d, i) => parseDoor(d, i, `map ${key}`, maps, warn))
      .filter(present);
  }

  let startMap = str(raw.startMap, '');
  if (!Object.hasOwn(maps, startMap)) {
    const fallback = Object.hasOwn(maps, 'lobby') ? 'lobby' : firstMap;
    warn(`start map "${startMap}" does not exist, using ${fallback}`);
    startMap = fallback;
  }

  return {
    world: {
      version: num(raw.version, 1),
      tileSize: positive(raw.tileSize, 32),
      startMap,
      characters,
      tiles,
      props,
      ui,
      maps,
    },
    warnings,
  };
}

/** Resolves a contract image path against the deployed base url. */
export function assetUrl(path: string, base: string = import.meta.env.BASE_URL): string {
  if (/^(data:|blob:|https?:\/\/)/i.test(path)) return path;
  const clean = path.replace(/^(?:\.?\/+)*(?:public\/+)?/, '');
  return (base === '' || base.endsWith('/') ? base : `${base}/`) + clean;
}

export async function loadWorld(fetchFn: typeof fetch = (input, init) => fetch(input, init)): Promise<LoadedWorld> {
  const url = assetUrl('assets/world.json');
  let response: Response;
  try {
    response = await fetchFn(url, { cache: 'no-cache' });
  } catch {
    throw new Error('Could not reach the office. Check your connection and try again.');
  }
  if (response.status === 404) throw new Error(`The world file is missing (${url}).`);
  if (!response.ok) throw new Error(`The world file could not be loaded (status ${response.status}).`);

  const body = await response.text();
  // Dev servers and some hosts answer unknown paths with the index page and status 200.
  if (/^\s*</.test(body)) throw new Error(`The world file is missing (${url} returned a web page).`);
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    throw new Error('The world file is not valid JSON.');
  }
  return parseWorld(raw);
}
