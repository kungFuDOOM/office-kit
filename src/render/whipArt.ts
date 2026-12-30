import { FACINGS, type Facing, type Frame } from '../types';
import { assetUrl } from '../world/loader';
import { loadImages, type ImageMap } from './assets';

export const OVERLAYS = ['zzz', 'phone', 'slacking', 'startled', 'annoyed', 'hustle'] as const;
export type OverlayName = (typeof OVERLAYS)[number];

export interface SheetDef {
  sheet: string;
  frameWidth: number;
  frameHeight: number;
  anchorX: number;
  anchorY: number;
}

export interface StripDef extends SheetDef {
  frames: Frame[];
}

export interface SwingDef extends SheetDef {
  animations: Record<Facing, Frame[]>;
  /** Index of the frame where the whip cracks. */
  crackFrame: number;
}

/** Every part is optional, so one bad entry never costs the rest. */
export interface WhipManifest {
  player: SwingDef | null;
  spark: StripDef | null;
  overlays: Partial<Record<OverlayName, StripDef>>;
  button: string | null;
}

export interface WhipArt extends WhipManifest {
  images: ImageMap;
}

const MANIFEST = 'assets/whip/whip.json';
const TIMEOUT_MS = 8000;

const record = (raw: unknown): Record<string, unknown> =>
  typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
const text = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' ? raw : null);
const size = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw) && raw > 0;
const offset = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw);

function parseFrames(raw: unknown): Frame[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const frames: Frame[] = [];
  for (const item of raw as unknown[]) {
    if (!Array.isArray(item)) return null;
    const [column, row] = item as unknown[];
    if (!Number.isInteger(column) || !Number.isInteger(row)) return null;
    frames.push([column as number, row as number]);
  }
  return frames;
}

function parseSheet(data: Record<string, unknown>): SheetDef | null {
  const sheet = text(data['sheet']);
  const { frameWidth, frameHeight, anchorX, anchorY } = data;
  if (!sheet || !size(frameWidth) || !size(frameHeight) || !offset(anchorX) || !offset(anchorY)) return null;
  return { sheet, frameWidth, frameHeight, anchorX, anchorY };
}

function parseStrip(raw: unknown): StripDef | null {
  const data = record(raw);
  const sheet = parseSheet(data);
  const frames = parseFrames(data['frames']);
  return sheet && frames ? { ...sheet, frames } : null;
}

function parseSwing(raw: unknown): SwingDef | null {
  const data = record(raw);
  const sheet = parseSheet(data);
  if (!sheet) return null;
  const source = record(data['animations']);
  const animations: Partial<Record<Facing, Frame[]>> = {};
  for (const facing of FACINGS) {
    const frames = parseFrames(source[facing]);
    if (!frames) return null;
    animations[facing] = frames;
  }
  const crackFrame = Number.isInteger(data['crackFrame']) ? Math.max(data['crackFrame'] as number, 0) : 0;
  return { ...sheet, animations: animations as Record<Facing, Frame[]>, crackFrame };
}

export function parseWhipManifest(raw: unknown): WhipManifest {
  const data = record(raw);
  const source = record(data['overlays']);
  const overlays: WhipManifest['overlays'] = {};
  for (const name of OVERLAYS) {
    const strip = parseStrip(source[name]);
    if (strip) overlays[name] = strip;
  }
  return {
    player: parseSwing(data['player']),
    spark: parseStrip(data['spark']),
    overlays,
    button: text(data['button']),
  };
}

/** Splits the frames so the crack frame appears exactly when the crack happens. */
export function swingFrame(count: number, crackFrame: number, time: number, crackAt: number, length: number): number {
  if (count <= 1) return 0;
  const crack = Math.min(crackFrame, count - 1);
  const index =
    time < crackAt
      ? Math.min(Math.floor((time / crackAt) * crack), crack - 1)
      : crack + Math.floor(((time - crackAt) / (length - crackAt)) * (count - crack));
  return Math.max(0, Math.min(index, count - 1));
}

/** Null when the art is not there. The game then draws simple stand-ins. */
export async function loadWhipArt(
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
  /** The look of the player. Everyone but `owner` has a swing sheet of their own. */
  sprite = 'owner',
): Promise<WhipArt | null> {
  try {
    const response = await fetchFn(assetUrl(MANIFEST), {
      cache: 'no-cache',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const manifest = parseWhipManifest(JSON.parse(await response.text()));
    if (manifest.player && sprite !== 'owner') {
      manifest.player.sheet = manifest.player.sheet.replace(/player\.png$/, `player-${sprite}.png`);
    }
    const sheets = [manifest.player, manifest.spark, ...Object.values(manifest.overlays)].map((def) => def?.sheet);
    const paths = [...new Set(sheets.filter((path): path is string => !!path))];
    const images = await loadImages(paths, (path) => assetUrl(path), () => undefined);
    return { ...manifest, images };
  } catch (error) {
    console.warn('Whip art is not available, using simple shapes instead.', error);
    return null;
  }
}
