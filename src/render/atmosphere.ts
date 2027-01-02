import type { MapDef, PropDef, PropPlacement, Vec2, WorldData } from '../types';
import type { DeskLaptop } from './renderer';

/**
 * Procedural lighting, cached floor/wall surface variation, grounded contact shadows,
 * and 60fps-friendly ambient micro-animations.
 *
 * Design rules:
 * - Zero extra offscreen canvases: floor/wall details bake onto the single cached floor canvas.
 * - All Canvas 2D gradient calls are null-guarded for headless test doubles.
 * - All animations freeze cleanly when reducedMotion is true.
 */

export interface AtmosphereFrame {
  ctx: CanvasRenderingContext2D;
  map: MapDef;
  world: WorldData;
  laptops: readonly DeskLaptop[];
  camX: number;
  camY: number;
  width: number;
  height: number;
  scale: number;
  time: number;
  reducedMotion: boolean;
}

interface WindowRun {
  x: number;
  y: number;
  width: number;
  tileType: string;
}

interface RoomLayoutCache {
  windows: readonly WindowRun[];
}

interface RoomMood {
  /** Subtle sunbeam color and opacity multiplier. */
  beamColor: [number, number, number];
  beamAlpha: number;
  /** Default monitor/screen glow RGB for desks and laptops in this room. */
  screenColor: [number, number, number];
  /** Secondary accent glow RGB (e.g. gold in Operations, magenta in Media). */
  accentColor: [number, number, number];
  /** Ambient color grade wash applied lightly over room bounds. */
  gradeColor: string;
  gradeAlpha: number;
  /** Outer vignette edge color and intensity. */
  vignetteRgb: [number, number, number];
  vignetteAlpha: number;
}

const DEFAULT_MOOD: RoomMood = {
  beamColor: [255, 236, 184],
  beamAlpha: 0.14,
  screenColor: [72, 198, 255],
  accentColor: [255, 206, 120],
  gradeColor: '#ffe8c2',
  gradeAlpha: 0.02,
  vignetteRgb: [28, 18, 12],
  vignetteAlpha: 0.12,
};

const ROOM_MOODS: Readonly<Record<string, RoomMood>> = {
  lobby: {
    beamColor: [255, 236, 178],
    beamAlpha: 0.18,
    screenColor: [96, 205, 255],
    accentColor: [255, 212, 130],
    gradeColor: '#ffda9e',
    gradeAlpha: 0.035,
    vignetteRgb: [46, 28, 14],
    vignetteAlpha: 0.16,
  },
  boss: {
    beamColor: [255, 224, 152],
    beamAlpha: 0.19,
    screenColor: [255, 205, 118],
    accentColor: [255, 192, 96],
    gradeColor: '#ffca7a',
    gradeAlpha: 0.045,
    vignetteRgb: [42, 22, 10],
    vignetteAlpha: 0.24,
  },
  breakroom: {
    beamColor: [255, 226, 162],
    beamAlpha: 0.19,
    screenColor: [110, 214, 245],
    accentColor: [255, 196, 108],
    gradeColor: '#ffc880',
    gradeAlpha: 0.045,
    vignetteRgb: [48, 26, 12],
    vignetteAlpha: 0.18,
  },
  dev: {
    beamColor: [232, 244, 255],
    beamAlpha: 0.15,
    screenColor: [56, 189, 248],
    accentColor: [125, 211, 252],
    gradeColor: '#cce8ff',
    gradeAlpha: 0.03,
    vignetteRgb: [16, 26, 44],
    vignetteAlpha: 0.17,
  },
  gamelab: {
    beamColor: [234, 242, 255],
    beamAlpha: 0.15,
    screenColor: [56, 189, 248],
    accentColor: [232, 121, 249],
    gradeColor: '#d0e2ff',
    gradeAlpha: 0.03,
    vignetteRgb: [20, 22, 46],
    vignetteAlpha: 0.18,
  },
  server: {
    beamColor: [218, 244, 255],
    beamAlpha: 0.14,
    screenColor: [45, 212, 191],
    accentColor: [56, 189, 248],
    gradeColor: '#bfeaff',
    gradeAlpha: 0.035,
    vignetteRgb: [12, 28, 40],
    vignetteAlpha: 0.2,
  },
  ops: {
    beamColor: [255, 228, 158],
    beamAlpha: 0.15,
    screenColor: [52, 211, 153],
    accentColor: [251, 191, 36],
    gradeColor: '#134e3a',
    gradeAlpha: 0.055,
    vignetteRgb: [8, 24, 18],
    vignetteAlpha: 0.28,
  },
  media: {
    beamColor: [255, 224, 196],
    beamAlpha: 0.14,
    screenColor: [232, 121, 249],
    accentColor: [251, 191, 36],
    gradeColor: '#3b1d5a',
    gradeAlpha: 0.04,
    vignetteRgb: [26, 14, 38],
    vignetteAlpha: 0.23,
  },
};

const layoutCache = new WeakMap<MapDef, RoomLayoutCache>();

/** Fast deterministic unsigned 32-bit hash for coordinates and seeds. */
function hashInt(seed: number, x: number, y: number): number {
  let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function hashFloat(seed: number, x: number, y: number): number {
  return (hashInt(seed, x, y) & 0xffff) / 0x10000;
}

function stringSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function tileIdAt(map: MapDef, x: number, y: number): string {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return '';
  const ch = map.ground[y]?.[x];
  return ch ? (map.legend[ch] ?? '') : '';
}

function isSolidTile(map: MapDef, world: WorldData, x: number, y: number): boolean {
  const id = tileIdAt(map, x, y);
  return Boolean(id && world.tiles[id]?.solid);
}

function getRoomLayout(map: MapDef): RoomLayoutCache {
  const cached = layoutCache.get(map);
  if (cached) return cached;
  const windows: WindowRun[] = [];
  for (let y = 0; y < map.height; y++) {
    let x = 0;
    while (x < map.width) {
      const id = tileIdAt(map, x, y);
      if (id.startsWith('win_') && id.endsWith('_top')) {
        const start = x;
        while (x < map.width && tileIdAt(map, x, y) === id) x++;
        windows.push({ x: start, y, width: x - start, tileType: id });
      } else {
        x++;
      }
    }
  }
  const cache: RoomLayoutCache = { windows };
  layoutCache.set(map, cache);
  return cache;
}

/**
 * Deterministic surface texture variation painted once onto the cached floor canvas
 * immediately after ground tiles are drawn (and before overlay tiles).
 */
export function decorateFloorBase(ctx: CanvasRenderingContext2D, map: MapDef, world: WorldData): void {
  const size = world.tileSize;
  const mapSeed = stringSeed(map.id);

  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const id = tileIdAt(map, x, y);
      if (!id) continue;
      const px = x * size;
      const py = y * size;
      const r1 = hashFloat(mapSeed + 11, x, y);
      const r2 = hashFloat(mapSeed + 37, x, y);

      if (id.startsWith('floor_oak') || id.startsWith('floor_mahogany') || id === 'floor_dev_wood') {
        const warm = id.startsWith('floor_oak');
        const rich = id.startsWith('floor_mahogany');
        // Subtle per-tile tonal variance so planks feel naturally varied.
        if (r1 < 0.42) {
          ctx.fillStyle = warm ? 'rgba(255, 224, 168, 0.055)' : rich ? 'rgba(255, 190, 128, 0.045)' : 'rgba(255, 240, 215, 0.045)';
          ctx.fillRect(px, py, size, size);
        } else if (r1 > 0.64) {
          ctx.fillStyle = rich ? 'rgba(22, 8, 4, 0.075)' : 'rgba(54, 28, 12, 0.055)';
          ctx.fillRect(px, py, size, size);
        }
        // Subtle horizontal plank tone bands (4 planks per 32px tile).
        const plankH = Math.max(4, size >> 2);
        for (let p = 0; p < 4; p++) {
          const pr = hashFloat(mapSeed + 101 + p * 17, x, y);
          const pyBand = py + p * plankH;
          if (pr < 0.25) {
            ctx.fillStyle = 'rgba(255, 232, 190, 0.04)';
            ctx.fillRect(px, pyBand, size, plankH - 1);
          } else if (pr > 0.78) {
            ctx.fillStyle = 'rgba(38, 18, 8, 0.05)';
            ctx.fillRect(px, pyBand, size, plankH - 1);
          }
          // Staggered vertical board butt-joint.
          if (pr > 0.56) {
            const jx = px + 4 + (hashInt(mapSeed + p * 29, x, y) % Math.max(1, size - 8));
            ctx.fillStyle = 'rgba(42, 20, 10, 0.14)';
            ctx.fillRect(jx, pyBand, 1, plankH);
            ctx.fillStyle = 'rgba(255, 232, 194, 0.06)';
            ctx.fillRect(jx + 1, pyBand, 1, plankH - 1);
          }
        }
        // Occasional wood grain knot or subtle scuff.
        if (r2 > 0.74) {
          const kx = px + 4 + (hashInt(mapSeed + 211, x, y) % (size - 8));
          const ky = py + 3 + (hashInt(mapSeed + 223, x, y) % (size - 6));
          ctx.fillStyle = rich ? 'rgba(24, 10, 6, 0.16)' : 'rgba(66, 36, 16, 0.12)';
          ctx.fillRect(kx, ky, 3, 1);
          ctx.fillRect(kx + 1, ky + 1, 2, 1);
        }
      } else if (id === 'floor_dev_carpet') {
        // Subtle carpet square alternating sheen + woven fiber flecks.
        const checker = (x + y) % 2 === 0;
        ctx.fillStyle = checker ? 'rgba(255, 255, 255, 0.025)' : 'rgba(12, 22, 42, 0.035)';
        ctx.fillRect(px, py, size, size);
        if (r1 < 0.35) {
          ctx.fillStyle = 'rgba(148, 196, 255, 0.035)';
          ctx.fillRect(px, py, size, size);
        } else if (r1 > 0.7) {
          ctx.fillStyle = 'rgba(10, 18, 34, 0.045)';
          ctx.fillRect(px, py, size, size);
        }
        // Crisp woven pixel texture specks.
        for (let i = 0; i < 6; i++) {
          const sx = px + 2 + (hashInt(mapSeed + 307 + i * 13, x, y) % (size - 4));
          const sy = py + 2 + (hashInt(mapSeed + 353 + i * 19, x, y) % (size - 4));
          ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 255, 255, 0.045)' : 'rgba(15, 23, 42, 0.07)';
          ctx.fillRect(sx, sy, 2, 1);
        }
      } else if (id === 'floor_cafe_tile') {
        // Warm bistro ceramic glaze sheen and soft grout recess.
        if (r1 < 0.45) {
          ctx.fillStyle = 'rgba(255, 240, 210, 0.05)';
          ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
        } else if (r1 > 0.7) {
          ctx.fillStyle = 'rgba(64, 34, 18, 0.045)';
          ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
        }
        ctx.fillStyle = 'rgba(255, 248, 228, 0.07)';
        ctx.fillRect(px + 1, py + 1, size - 2, 1);
        ctx.fillStyle = 'rgba(54, 30, 14, 0.08)';
        ctx.fillRect(px, py + size - 1, size, 1);
        ctx.fillRect(px + size - 1, py, 1, size);
      } else if (id === 'floor_server_grate') {
        if (r1 < 0.4) {
          ctx.fillStyle = 'rgba(125, 211, 252, 0.03)';
          ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
        } else if (r1 > 0.72) {
          ctx.fillStyle = 'rgba(8, 16, 28, 0.06)';
          ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
        }
        ctx.fillStyle = 'rgba(186, 230, 253, 0.06)';
        ctx.fillRect(px + 1, py + 1, size - 2, 1);
        ctx.fillStyle = 'rgba(8, 15, 26, 0.12)';
        ctx.fillRect(px, py + size - 1, size, 1);
        ctx.fillRect(px + size - 1, py, 1, size);
      } else if (id.startsWith('wall_') && (id.endsWith('_top') || id.endsWith('_bot'))) {
        // Gentle plaster/wainscot tone variation so long wall spans stay rich and organic.
        if (r1 < 0.36) {
          ctx.fillStyle = 'rgba(255, 244, 224, 0.032)';
          ctx.fillRect(px, py, size, size);
        } else if (r1 > 0.68) {
          ctx.fillStyle = 'rgba(28, 16, 10, 0.04)';
          ctx.fillRect(px, py, size, size);
        }
        if (id.endsWith('_bot')) {
          // Subtle baseboard grounding line right where wall meets floor.
          ctx.fillStyle = 'rgba(24, 14, 8, 0.16)';
          ctx.fillRect(px, py + size - 2, size, 2);
        }
      }
    }
  }
}

/**
 * Baked soft wall-base ambient occlusion along north, west, east walls, room corners,
 * and recessed doorway jambs. Drawn once on the cached floor canvas after overlay tiles.
 */
export function decorateFloorAO(ctx: CanvasRenderingContext2D, map: MapDef, world: WorldData): void {
  const size = world.tileSize;
  const rgb = '30, 16, 10';

  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const id = tileIdAt(map, x, y);
      if (!id || isSolidTile(map, world, x, y)) continue;
      const px = x * size;
      const py = y * size;
      const isDoorMat = id.startsWith('door_mat_');

      const northId = tileIdAt(map, x, y - 1);
      const northSolid = isSolidTile(map, world, x, y - 1);
      const westSolid = isSolidTile(map, world, x - 1, y);
      const eastSolid = isSolidTile(map, world, x + 1, y);

      if (northSolid && !isDoorMat) {
        const isWindow = northId.startsWith('win_');
        if (isWindow) {
          ctx.fillStyle = `rgba(${rgb}, 0.065)`;
          ctx.fillRect(px, py, size, 2);
        } else {
          ctx.fillStyle = `rgba(${rgb}, 0.14)`;
          ctx.fillRect(px, py, size, 2);
          ctx.fillStyle = `rgba(${rgb}, 0.08)`;
          ctx.fillRect(px, py + 2, size, 2);
          ctx.fillStyle = `rgba(${rgb}, 0.035)`;
          ctx.fillRect(px, py + 4, size, 2);
        }
      }

      if (westSolid) {
        if (isDoorMat) {
          ctx.fillStyle = `rgba(${rgb}, 0.13)`;
          ctx.fillRect(px, py, 2, size);
        } else {
          ctx.fillStyle = `rgba(${rgb}, 0.105)`;
          ctx.fillRect(px, py, 2, size);
          ctx.fillStyle = `rgba(${rgb}, 0.055)`;
          ctx.fillRect(px + 2, py, 2, size);
          ctx.fillStyle = `rgba(${rgb}, 0.025)`;
          ctx.fillRect(px + 4, py, 1, size);
        }
      }

      if (eastSolid) {
        if (isDoorMat) {
          ctx.fillStyle = `rgba(${rgb}, 0.13)`;
          ctx.fillRect(px + size - 2, py, 2, size);
        } else {
          ctx.fillStyle = `rgba(${rgb}, 0.095)`;
          ctx.fillRect(px + size - 2, py, 2, size);
          ctx.fillStyle = `rgba(${rgb}, 0.045)`;
          ctx.fillRect(px + size - 4, py, 2, size);
        }
      }

      // Soft recessed corner pockets where north meets west/east walls.
      if (northSolid && westSolid && !isDoorMat) {
        ctx.fillStyle = `rgba(${rgb}, 0.075)`;
        ctx.fillRect(px, py, 5, 5);
      }
      if (northSolid && eastSolid && !isDoorMat) {
        ctx.fillStyle = `rgba(${rgb}, 0.075)`;
        ctx.fillRect(px + size - 5, py, 5, 5);
      }
    }
  }
}

const RUG_FLOOR_TYPES = new Set([
  'rug_lobby', 'rug_runner_v', 'rug_boss', 'rug_lounge', 'rug_dev',
  'fengshui_sage_rug', 'fengshui_welcome_mat',
]);

const WALL_BOARD_TYPES = new Set([
  'notice_board', 'whiteboard', 'monitor_wall', 'wall_clock', 'framed_art_warm',
  'framed_poster_dev', 'fire_extinguisher', 'cafe_menu',
]);

/** Grounded rim or wall drop shadow baked once beneath static floor-layer props. */
export function drawStaticFloorPropShadow(
  ctx: CanvasRenderingContext2D,
  prop: PropPlacement,
  def: PropDef,
  tileSize: number,
): void {
  const left = Math.round(prop.x * tileSize - def.anchorX);
  const top = Math.round(prop.y * tileSize - def.anchorY);
  if (RUG_FLOOR_TYPES.has(prop.type)) {
    ctx.fillStyle = 'rgba(28, 16, 8, 0.12)';
    ctx.fillRect(left + 2, top + def.height - 1, def.width - 2, 2);
    ctx.fillRect(left + def.width - 1, top + 2, 2, def.height - 2);
  } else if (WALL_BOARD_TYPES.has(prop.type) || prop.type.startsWith('sign_')) {
    ctx.fillStyle = 'rgba(24, 14, 8, 0.16)';
    ctx.fillRect(left + 3, top + def.height - 1, Math.max(4, def.width - 4), 2);
  }
}

const ROUND_SHADOW_TYPES = new Set([
  'fengshui_fountain', 'fengshui_koi_pond', 'fengshui_bonsai', 'fengshui_bamboo',
  'fengshui_monstera', 'plant_ficus', 'plant_palm', 'plant_potted', 'plant_tech',
  'floor_lamp', 'studio_light', 'coat_rack', 'brass_globe',
  'bistro_stool', 'water_cooler', 'art_easel', 'camera_rig',
]);

/** Soft two-layer floor contact shadow drawn directly beneath sorted furniture props. */
export function drawPropShadow(
  ctx: CanvasRenderingContext2D,
  prop: PropPlacement,
  def: PropDef,
  at: Vec2,
  scale: number,
  viewWidth: number,
  viewHeight: number,
): void {
  const rx = Math.max(6, Math.round(def.width * 0.46)) * scale;
  const isRound = ROUND_SHADOW_TYPES.has(prop.type);
  const ry = Math.max(3, Math.round((isRound ? Math.min(def.width * 0.17, 13) : Math.min(def.width * 0.11, 9)))) * scale;
  const cy = at.y + Math.round(scale);

  if (at.x + rx < 0 || at.x - rx > viewWidth || cy + ry < 0 || cy - ry > viewHeight) return;

  // Outer soft ambient contact penumbra.
  ctx.fillStyle = 'rgba(26, 14, 8, 0.14)';
  ctx.beginPath();
  ctx.ellipse(at.x, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();

  // Inner denser grounding core directly under the prop base.
  ctx.fillStyle = 'rgba(22, 11, 6, 0.13)';
  ctx.beginPath();
  ctx.ellipse(at.x, cy - Math.round(0.5 * scale), rx * 0.78, ry * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 60fps-friendly deterministic ambient life micro-animations:
 * steam wisps, fountain & pond sparkles/ripples, aquarium bubbles, and server/monitor LEDs.
 */
export function drawAmbientLife(frame: AtmosphereFrame): void {
  const { ctx, map, world, camX, camY, width, height, scale, reducedMotion } = frame;
  const t = reducedMotion ? 0 : frame.time;
  const unit = world.tileSize * scale;
  const mood = ROOM_MOODS[map.id] ?? DEFAULT_MOOD;

  const toScreenX = (tx: number): number => Math.round(tx * unit) - camX;
  const toScreenY = (ty: number): number => Math.round(ty * unit) - camY;
  const pix = (sx: number, sy: number, ox: number, oy: number, w: number, h: number, color: string, alpha: number): void => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(sx + Math.round(ox * scale), sy + Math.round(oy * scale), Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  };

  for (let idx = 0; idx < map.props.length; idx++) {
    const prop = map.props[idx]!;
    const def = world.props[prop.type];
    if (!def) continue;
    const sx = toScreenX(prop.x);
    const sy = toScreenY(prop.y);
    const margin = Math.max(def.width, def.height) * scale;
    if (sx < -margin || sx > width + margin || sy < -margin || sy > height + margin) continue;
    const seed = hashFloat(idx + 17, Math.round(prop.x * 10), Math.round(prop.y * 10));

    switch (prop.type) {
      case 'espresso_bar': {
        // Two gentle steam plumes from espresso heads + delicate wisp from stacked mugs.
        drawSteamWisp(pix, sx, sy, -27, -33, t, seed, 3);
        drawSteamWisp(pix, sx, sy, -19, -33, t, seed + 0.41, 3);
        drawSteamWisp(pix, sx, sy, 36, -44, t, seed + 0.77, 2);
        break;
      }
      case 'snack_counter': {
        drawSteamWisp(pix, sx, sy, -14, -36, t, seed + 0.2, 2);
        break;
      }
      case 'coffee_table':
      case 'cafe_table': {
        drawSteamWisp(pix, sx, sy, 6, -24, t, seed + 0.35, 2);
        break;
      }
      case 'dev_desk_code':
      case 'dev_desk_art': {
        drawSteamWisp(pix, sx, sy, -20, -24, t, seed + 0.15, 2);
        drawDeskMonitorGlint(pix, sx, sy, t, seed, mood.screenColor);
        break;
      }
      case 'dev_desk_print':
      case 'dev_desk_extra':
      case 'qa_bench':
      case 'bookkeeper_desk':
      case 'sec_console': {
        drawDeskMonitorGlint(pix, sx, sy, t, seed, mood.screenColor);
        break;
      }
      case 'fengshui_fountain': {
        // Sparkling water crest + 3 stream glints + expanding basin ripple pixels.
        const sparkle = 0.55 + 0.4 * Math.sin(t * 5.2 + seed * 6);
        pix(sx, sy, -1, -74, 2, 1, '#f0fdff', sparkle);
        pix(sx, sy, 2, -71, 1, 1, '#bae6fd', sparkle * 0.8);
        // Three falling stream glints.
        const drop1 = (t * 14 + seed * 10) % 24;
        const drop2 = (t * 14 + seed * 10 + 8) % 24;
        const drop3 = (t * 14 + seed * 10 + 16) % 24;
        pix(sx, sy, -16, -54 + drop1, 1, 2, '#e0f7ff', 0.72);
        pix(sx, sy, 0, -52 + drop2, 1, 2, '#f0fdff', 0.78);
        pix(sx, sy, 16, -54 + drop3, 1, 2, '#e0f7ff', 0.72);
        // Expanding basin ripple glints at splash zones.
        const splashes: readonly [number, number, number][] = [
          [-16, -34, 0],
          [0, -28, 0.35],
          [16, -34, 0.7],
        ];
        for (const [rx, ry, phase] of splashes) {
          const cycle = (t * 0.85 + phase + seed) % 1;
          const r = 2 + cycle * 9;
          const a = (1 - cycle) * 0.55;
          pix(sx, sy, rx - r, ry, 2, 1, '#e0faff', a);
          pix(sx, sy, rx + r - 1, ry, 2, 1, '#e0faff', a);
          pix(sx, sy, rx - r * 0.5, ry + r * 0.35, 3, 1, '#bae6fd', a * 0.85);
        }
        // Gentle dancing surface sparkles.
        for (let i = 0; i < 4; i++) {
          const blink = Math.sin(t * 3.6 + i * 1.9 + seed * 5);
          if (blink > 0.35) {
            const ox = -26 + i * 17 + Math.round(Math.sin(t + i) * 2);
            const oy = -38 + (i % 2) * 8;
            pix(sx, sy, ox, oy, 2, 1, '#ffffff', (blink - 0.35) * 1.1);
          }
        }
        break;
      }
      case 'fengshui_koi_pond': {
        // Gentle water surface shimmer and soft expanding koi ripples.
        for (let i = 0; i < 3; i++) {
          const cycle = (t * 0.55 + i * 0.33 + seed) % 1;
          const cx = -18 + i * 18;
          const cy = -36 + (i % 2) * 10;
          const r = 2 + cycle * 11;
          const a = (1 - cycle) * 0.42;
          pix(sx, sy, cx - r, cy, 2, 1, '#e0faff', a);
          pix(sx, sy, cx + r - 1, cy, 2, 1, '#e0faff', a);
        }
        for (let i = 0; i < 4; i++) {
          const blink = Math.sin(t * 2.8 + i * 2.1 + seed * 4);
          if (blink > 0.45) {
            pix(sx, sy, -28 + i * 19, -46 + (i % 2) * 12, 2, 1, '#f0fdff', (blink - 0.45) * 0.95);
          }
        }
        break;
      }
      case 'fengshui_aquarium': {
        // Rising tiny bubbles inside the aquarium glass + gentle top water caustic glint.
        for (let i = 0; i < 4; i++) {
          const life = (t * 0.55 + i * 0.27 + seed) % 1;
          const bx = -26 + i * 17 + Math.sin(life * 8 + i) * 1.8;
          const by = -34 - life * 28;
          pix(sx, sy, bx, by, 1.5, 1.5, '#e0faff', (1 - Math.abs(life - 0.5) * 1.6) * 0.72);
        }
        const wave = Math.sin(t * 2.5 + seed * 5) * 4;
        pix(sx, sy, -22 + wave, -66, 9, 1, '#d8f8ff', 0.32);
        pix(sx, sy, 8 - wave, -65, 8, 1, '#d8f8ff', 0.28);
        break;
      }
      case 'water_cooler': {
        // Occasional rising air bubble inside the blue jug + subtle glint.
        const cycle = (t * 0.45 + seed) % 1;
        if (cycle < 0.75) {
          const p = cycle / 0.75;
          pix(sx, sy, -2 + Math.sin(p * 6) * 2, -32 - p * 14, 1.5, 1.5, '#e0f7ff', (1 - p) * 0.7);
        }
        break;
      }
      case 'server_rack_a':
      case 'server_rack_b': {
        // Blinking 1x1 pixel status LEDs across the 7 blade rows.
        for (let row = 0; row < 7; row++) {
          const ry = -49 + row * 7;
          const phase = Math.floor(t * (2.5 + (row % 3) * 1.3) + row * 3 + seed * 11);
          const onA = (phase & 1) === 0;
          const onB = ((phase + row) % 3) === 0;
          if (onA) pix(sx, sy, 7, ry, 1.5, 1.5, row % 2 === 0 ? '#4ade80' : '#38bdf8', 0.85);
          if (onB) pix(sx, sy, 10, ry, 1.5, 1.5, row % 3 === 0 ? '#fbbf24' : '#67e8f9', 0.8);
          pix(sx, sy, 13, ry, 1.5, 1.5, '#38bdf8', 0.45 + 0.35 * Math.sin(t * 4 + row));
        }
        break;
      }
      case 'monitor_wall': {
        // Shifting pixel telemetry bars & activity LEDs across the 3x2 wall screen grid.
        for (let i = 0; i < 6; i++) {
          const col = i % 3;
          const row = Math.floor(i / 3);
          const mx = -34 + col * 26;
          const my = -30 + row * 12;
          const barW = 4 + Math.floor((Math.sin(t * 2.4 + i * 1.7 + seed * 5) * 0.5 + 0.5) * 10);
          pix(sx, sy, mx, my, barW, 1.5, i % 2 === 0 ? '#67e8f9' : '#4ade80', 0.55);
          if (Math.floor(t * 3 + i) % 2 === 0) {
            pix(sx, sy, mx + 14, my - 3, 2, 1.5, '#fbbf24', 0.7);
          }
        }
        break;
      }
      case 'arcade_cabinet': {
        // Shifting colorful attract-mode CRT pixels.
        const step = Math.floor(t * 4.5 + seed * 7) % 4;
        const colors = ['#38bdf8', '#f472b6', '#fbbf24', '#4ade80'];
        pix(sx, sy, -7 + step * 3, -44, 4, 2, colors[step]!, 0.75);
        pix(sx, sy, 3 - step * 2, -40, 5, 2, colors[(step + 2) % 4]!, 0.65);
        pix(sx, sy, -5 + (step % 2) * 8, -56, 3, 1.5, '#fef08a', 0.65);
        break;
      }
      case 'vending_machine': {
        // Subtle glowing selection button LED.
        const pulse = 0.4 + 0.45 * Math.sin(t * 2.8 + seed * 6);
        pix(sx, sy, 11, -34, 2, 2, '#4ade80', pulse);
        pix(sx, sy, 11, -30, 2, 2, '#38bdf8', 0.65 - pulse * 0.3);
        break;
      }
    }
  }

  ctx.globalAlpha = 1;
}

type PixFn = (sx: number, sy: number, ox: number, oy: number, w: number, h: number, color: string, alpha: number) => void;

function drawSteamWisp(pix: PixFn, sx: number, sy: number, baseX: number, baseY: number, t: number, seed: number, puffs: number): void {
  for (let i = 0; i < puffs; i++) {
    const life = (t * 0.42 + i / puffs + seed) % 1;
    const ox = baseX + Math.sin(life * Math.PI * 2.2 + seed * 6) * 2.2;
    const oy = baseY - life * 13;
    const alpha = Math.sin(life * Math.PI) * 0.42;
    const w = life > 0.55 ? 2 : 1.5;
    pix(sx, sy, ox, oy, w, 1.5, '#fffaf0', alpha);
  }
}

function drawDeskMonitorGlint(
  pix: PixFn,
  sx: number,
  sy: number,
  t: number,
  seed: number,
  rgb: readonly [number, number, number],
): void {
  const pulse = 0.24 + 0.22 * Math.sin(t * 3.1 + seed * 13);
  const step = Math.floor(t * 2.4 + seed * 9) % 3;
  const color = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  pix(sx, sy, -21 + step * 3, -36 + (step % 2) * 2, 4, 1, color, pulse);
  pix(sx, sy, 12 + ((step + 1) % 3) * 2, -35 - (step % 2) * 2, 4, 1, '#f0f9ff', pulse * 0.78);
}

/**
 * Multi-layer dynamic lighting pass:
 * 1. Window sunbeams + gentle drifting dust motes
 * 2. Golden radial lamp pools & studio lights
 * 3. Screen, laptop, server-rack & aquarium glow pools
 * 4. Room-specific ambient mood grade & soft outer vignette
 */
export function drawRoomAtmosphere(frame: AtmosphereFrame): void {
  const { ctx, map, world, laptops, camX, camY, width, height, scale, reducedMotion } = frame;
  const t = reducedMotion ? 0 : frame.time;
  const unit = world.tileSize * scale;
  const mood = ROOM_MOODS[map.id] ?? DEFAULT_MOOD;
  const mapLeft = -camX;
  const mapTop = -camY;
  const mapW = map.width * unit;
  const mapH = map.height * unit;

  const toScreenX = (tx: number): number => Math.round(tx * unit) - camX;
  const toScreenY = (ty: number): number => Math.round(ty * unit) - camY;

  const drawRadialPool = (
    cx: number,
    cy: number,
    radius: number,
    r: number,
    g: number,
    b: number,
    innerAlpha: number,
    midAlpha: number,
  ): void => {
    if (cx + radius < 0 || cx - radius > width || cy + radius < 0 || cy - radius > height) return;
    const grad = ctx.createRadialGradient?.(cx, cy, 0, cx, cy, radius);
    if (!grad) return;
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${innerAlpha.toFixed(3)})`);
    grad.addColorStop(0.48, `rgba(${r}, ${g}, ${b}, ${midAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  };

  // --- Layer 1: Additive light pools (sunbeams, lamps, screens) ---
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 1;

  // 1a. Window sunbeams + floating sunlit dust motes.
  const layout = getRoomLayout(map);
  if (mood.beamAlpha > 0 && layout.windows.length > 0) {
    const [br, bg, bb] = mood.beamColor;
    const shimmer = 1 + 0.06 * Math.sin(t * 0.7);
    for (let wIdx = 0; wIdx < layout.windows.length; wIdx++) {
      const win = layout.windows[wIdx]!;
      const topX = toScreenX(win.x) + Math.round(2 * scale);
      const topY = toScreenY(win.y + 1.3);
      const topW = win.width * unit - Math.round(4 * scale);
      const beamH = Math.round(4.2 * unit);
      const slant = Math.round(0.95 * unit);

      if (topX + topW + slant < 0 || topX > width || topY + beamH < 0 || topY > height) continue;

      const grad = ctx.createLinearGradient?.(topX, topY, topX + slant * 0.7, topY + beamH);
      if (grad) {
        const a0 = mood.beamAlpha * shimmer;
        grad.addColorStop(0, `rgba(${br}, ${bg}, ${bb}, ${a0.toFixed(3)})`);
        grad.addColorStop(0.45, `rgba(${br}, ${bg}, ${bb}, ${(a0 * 0.48).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${br}, ${bg}, ${bb}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(topX, topY);
        ctx.lineTo(topX + topW, topY);
        ctx.lineTo(topX + topW + slant, topY + beamH);
        ctx.lineTo(topX + slant * 0.55, topY + beamH);
        ctx.closePath();
        ctx.fill();
      }

      // Gentle drifting sunlit dust motes inside each window shaft.
      const motes = Math.min(7, 3 + win.width * 2);
      for (let m = 0; m < motes; m++) {
        const seedA = hashFloat(401 + wIdx * 19, m, win.x);
        const seedB = hashFloat(509 + wIdx * 23, m, win.y);
        const life = (t * (0.055 + seedA * 0.04) + seedB) % 1;
        const mx = topX + seedA * topW + life * slant * 0.75 + Math.sin(t * 1.1 + m * 2.3) * 4 * scale;
        const my = topY + unit * 0.5 + life * (beamH - unit * 0.8);
        const ma = Math.sin(life * Math.PI) * 0.48;
        ctx.globalAlpha = ma;
        ctx.fillStyle = `rgb(${br}, ${bg}, ${bb})`;
        const mSize = Math.max(1, Math.round((m % 2 === 0 ? 1.5 : 1) * scale));
        ctx.fillRect(Math.round(mx), Math.round(my), mSize, mSize);
      }
      ctx.globalAlpha = 1;
    }
  }

  // 1b. Lamp pools, studio lights, monitor/server/arcade/aquarium glows.
  const [sr, sg, sb] = mood.screenColor;
  const [ar, ag, ab] = mood.accentColor;

  for (let i = 0; i < map.props.length; i++) {
    const prop = map.props[i]!;
    const sx = toScreenX(prop.x);
    const sy = toScreenY(prop.y);
    const breath = 1 + 0.05 * Math.sin(t * 1.5 + i * 1.7);

    switch (prop.type) {
      case 'floor_lamp': {
        drawRadialPool(sx, sy - 40 * scale, 58 * scale, 255, 214, 122, 0.24 * breath, 0.095 * breath);
        drawRadialPool(sx, sy - 8 * scale, 78 * scale, 255, 196, 102, 0.14 * breath, 0.055 * breath);
        break;
      }
      case 'studio_light': {
        drawRadialPool(sx, sy - 38 * scale, 68 * scale, 255, 232, 186, 0.25 * breath, 0.1 * breath);
        drawRadialPool(sx, sy - 6 * scale, 92 * scale, ar, ag, ab, 0.14 * breath, 0.055 * breath);
        break;
      }
      case 'espresso_bar': {
        drawRadialPool(sx, sy - 24 * scale, 78 * scale, 255, 198, 112, 0.15 * breath, 0.06 * breath);
        break;
      }
      case 'exec_desk':
      case 'reception_desk': {
        drawRadialPool(sx, sy - 26 * scale, 76 * scale, 255, 206, 124, 0.14 * breath, 0.055 * breath);
        break;
      }
      case 'side_table': {
        if (map.id === 'lobby' || map.id === 'server') {
          drawRadialPool(sx, sy - 16 * scale, 48 * scale, 255, 208, 126, 0.11 * breath, 0.04 * breath);
        }
        break;
      }
      case 'trophy_case': {
        drawRadialPool(sx, sy - 34 * scale, 52 * scale, 255, 216, 128, 0.12 * breath, 0.045 * breath);
        break;
      }
      case 'fengshui_fountain': {
        drawRadialPool(sx, sy - 34 * scale, 74 * scale, 132, 224, 240, 0.11 * breath, 0.04 * breath);
        break;
      }
      case 'fengshui_aquarium': {
        drawRadialPool(sx, sy - 44 * scale, 68 * scale, 86, 220, 238, 0.15 * breath, 0.055 * breath);
        break;
      }
      case 'fengshui_koi_pond': {
        drawRadialPool(sx, sy - 30 * scale, 72 * scale, 112, 216, 230, 0.09 * breath, 0.035 * breath);
        break;
      }
      case 'office_safe': {
        if (map.id === 'ops') {
          drawRadialPool(sx, sy - 24 * scale, 52 * scale, 251, 191, 36, 0.13 * breath, 0.045 * breath);
        }
        break;
      }
      case 'server_rack_a':
      case 'server_rack_b': {
        drawRadialPool(sx, sy - 32 * scale, 64 * scale, sr, sg, sb, 0.17 * breath, 0.065 * breath);
        break;
      }
      case 'monitor_wall': {
        drawRadialPool(sx, sy - 16 * scale, 86 * scale, sr, sg, sb, 0.18 * breath, 0.07 * breath);
        break;
      }
      case 'arcade_cabinet': {
        drawRadialPool(sx, sy - 34 * scale, 56 * scale, 232, 121, 249, 0.14 * breath, 0.055 * breath);
        drawRadialPool(sx, sy - 24 * scale, 42 * scale, 56, 189, 248, 0.11 * breath, 0.04 * breath);
        break;
      }
      case 'vending_machine': {
        drawRadialPool(sx, sy - 30 * scale, 54 * scale, 148, 226, 255, 0.13 * breath, 0.05 * breath);
        break;
      }
      case 'dev_desk_code':
      case 'dev_desk_art':
      case 'dev_desk_print':
      case 'dev_desk_extra':
      case 'qa_bench':
      case 'bookkeeper_desk':
      case 'sec_console': {
        const useAccent = map.id === 'ops' && (i % 2 === 1);
        const gr = useAccent ? ar : sr;
        const gg = useAccent ? ag : sg;
        const gb = useAccent ? ab : sb;
        drawRadialPool(sx, sy - 30 * scale, 48 * scale, gr, gg, gb, 0.125 * breath, 0.045 * breath);
        break;
      }
    }
  }

  // Dynamic laptops placed on desks get a crisp localized screen glow.
  for (let i = 0; i < laptops.length; i++) {
    const laptop = laptops[i]!;
    const sx = toScreenX(laptop.x) + Math.round(laptop.offset.x * scale);
    const sy = toScreenY(laptop.y) + Math.round((laptop.offset.y - 8) * scale);
    drawRadialPool(sx, sy, 28 * scale, sr, sg, sb, 0.14, 0.05);
  }

  // --- Layer 2: Normal-blend room grade and vignette ---
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  // Subtle room-specific ambient color grade wash.
  if (mood.gradeAlpha > 0) {
    ctx.globalAlpha = mood.gradeAlpha;
    ctx.fillStyle = mood.gradeColor;
    ctx.fillRect(mapLeft, mapTop, mapW, mapH);
    ctx.globalAlpha = 1;
  }

  // Soft outer vignette to frame the room with depth while keeping the center crisp & cozy.
  if (mood.vignetteAlpha > 0) {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const outerR = Math.hypot(cx, cy) * 1.06;
    const innerR = Math.min(width, height) * 0.38;
    const vig = ctx.createRadialGradient?.(cx, cy, innerR, cx, cy, outerR);
    if (vig) {
      const [vr, vg, vb] = mood.vignetteRgb;
      vig.addColorStop(0, `rgba(${vr}, ${vg}, ${vb}, 0)`);
      vig.addColorStop(0.68, `rgba(${vr}, ${vg}, ${vb}, ${(mood.vignetteAlpha * 0.35).toFixed(3)})`);
      vig.addColorStop(1, `rgba(${vr}, ${vg}, ${vb}, ${mood.vignetteAlpha.toFixed(3)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
    }
  }

  ctx.globalAlpha = 1;
}
