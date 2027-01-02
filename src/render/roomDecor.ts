import type { MapDef, PropPlacement, WorldData } from '../types';

/**
 * Per-room personality decor painted once onto the SINGLE cached floorFor(map) canvas.
 *
 * Design rules:
 * - Zero extra offscreen canvases (preserves floors.length === 1).
 * - Zero changes to collisions, walkable paths, doors, or world.json.
 * - Every floor/wall accent is positioned carefully clear of signs, door labels, and windows.
 * - Palette matches the cozy Stardew/anime pixel-art office aesthetic.
 */

type PxFn = (x: number, y: number, w: number, h: number, color: string) => void;

function makePx(ctx: CanvasRenderingContext2D): PxFn {
  return (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
  };
}

/** Draws a crisp 1-2px framed rectangular border on the floor canvas. */
function drawBorderBox(
  px: PxFn,
  x: number,
  y: number,
  w: number,
  h: number,
  thickness: number,
  color: string,
): void {
  px(x, y, w, thickness, color);
  px(x, y + h - thickness, w, thickness, color);
  px(x, y, thickness, h, color);
  px(x + w - thickness, y, thickness, h, color);
}

/** Draws a tiny decorative diamond emblem centered at (cx, cy). */
function drawDiamond(px: PxFn, cx: number, cy: number, color: string, core?: string): void {
  px(cx, cy - 2, 1, 5, color);
  px(cx - 1, cy - 1, 3, 3, color);
  px(cx - 2, cy, 5, 1, color);
  if (core) px(cx, cy, 1, 1, core);
}

/** Draws a small wall-mounted brass plaque with subtle shadow and highlight. */
function drawBrassPlaque(px: PxFn, x: number, y: number, w: number, h: number): void {
  px(x + 1, y + 1, w, h, 'rgba(28, 16, 8, 0.25)');
  px(x, y, w, h, '#5c3b1e');
  px(x + 1, y + 1, w - 2, h - 2, '#d6a856');
  px(x + 2, y + 2, w - 4, h - 4, '#b88332');
  px(x + 2, y + 2, w - 4, 1, '#f3d48c');
  // Subtle engraved horizontal text ticks.
  if (w >= 12 && h >= 9) {
    px(x + 3, y + 4, w - 6, 1, '#6b441a');
    if (h >= 11) px(x + 4, y + 6, w - 8, 1, '#7a5022');
  }
}

/** Draws a cluster of colorful sticky notes on an open north wall panel. */
function drawStickyNoteCluster(px: PxFn, x: number, y: number, seed: number): void {
  const palette = ['#fef08a', '#f9a8d4', '#86efac', '#93c5fd', '#fdba74', '#fde047'];
  const spots: readonly [number, number, number][] = [
    [0, 0, 5],
    [7, 1, 5],
    [14, 0, 4],
    [20, 2, 5],
    [2, 7, 5],
    [9, 8, 4],
    [16, 7, 5],
    [23, 8, 4],
    [5, 14, 4],
    [13, 14, 5],
  ];
  for (let i = 0; i < spots.length; i++) {
    const [ox, oy, sz] = spots[i]!;
    const color = palette[(i + seed) % palette.length]!;
    // Soft drop shadow + peeled bottom-right corner highlight.
    px(x + ox + 1, y + oy + 1, sz, sz, 'rgba(20, 24, 34, 0.28)');
    px(x + ox, y + oy, sz, sz, color);
    px(x + ox, y + oy, sz, 1, 'rgba(255, 255, 255, 0.35)');
    px(x + ox + 1, y + oy + 2, Math.max(1, sz - 2), 1, 'rgba(55, 65, 81, 0.25)');
  }
}

/** Draws a crisp pixel-art framed game poster on an open Game Lab north wall panel. */
function drawGamePoster(px: PxFn, x: number, y: number, variant: number): void {
  const w = 22;
  const h = 26;
  // Drop shadow & slate frame.
  px(x + 1, y + 2, w, h, 'rgba(14, 18, 28, 0.32)');
  px(x, y, w, h, '#283042');
  px(x + 1, y + 1, w - 2, h - 2, '#475569');
  px(x + 2, y + 2, w - 4, h - 4, variant % 2 === 0 ? '#171c36' : '#1b2638');

  if (variant === 0) {
    // Neon synthwave sunset + pixel starship.
    px(x + 7, y + 5, 8, 7, '#f472b6');
    px(x + 8, y + 6, 6, 3, '#fde047');
    px(x + 2, y + 13, w - 4, 1, '#38bdf8');
    px(x + 2, y + 16, w - 4, 1, '#a855f7');
    px(x + 2, y + 19, w - 4, 1, '#38bdf8');
    px(x + 10, y + 14, 2, 4, '#f8fafc');
    px(x + 8, y + 17, 6, 2, '#38bdf8');
  } else if (variant === 1) {
    // Retro space alien pixel sprite.
    px(x + 6, y + 6, 10, 2, '#4ade80');
    px(x + 5, y + 8, 12, 5, '#4ade80');
    px(x + 7, y + 9, 2, 2, '#171c36');
    px(x + 13, y + 9, 2, 2, '#171c36');
    px(x + 6, y + 13, 2, 2, '#4ade80');
    px(x + 14, y + 13, 2, 2, '#4ade80');
    px(x + 4, y + 19, 14, 2, '#fbbf24');
  } else if (variant === 2) {
    // High-score leaderboard bars + trophy pixel icon.
    px(x + 9, y + 5, 4, 4, '#fbbf24');
    px(x + 10, y + 9, 2, 2, '#d97706');
    px(x + 5, y + 13, 12, 2, '#38bdf8');
    px(x + 5, y + 16, 9, 2, '#f472b6');
    px(x + 5, y + 19, 7, 2, '#a7f3d0');
  } else {
    // Top-down race track pixel map poster.
    px(x + 5, y + 6, 12, 14, '#334155');
    px(x + 7, y + 8, 8, 10, '#1b2638');
    px(x + 6, y + 7, 10, 1, '#f43f5e');
    px(x + 6, y + 18, 10, 1, '#fbbf24');
    px(x + 14, y + 10, 2, 3, '#38bdf8');
  }
}

/** Draws a framed executive award or golden chart plaque for the Boss Office. */
function drawExecutivePlaque(px: PxFn, x: number, y: number, w: number, h: number, chart: boolean): void {
  px(x + 1, y + 2, w, h, 'rgba(26, 14, 6, 0.3)');
  px(x, y, w, h, '#4a2b16');
  px(x + 1, y + 1, w - 2, h - 2, '#d4a34f');
  px(x + 2, y + 2, w - 4, h - 4, '#f7ebd2');
  if (chart) {
    // Upward golden/emerald growth bar chart.
    px(x + 4, y + h - 5, w - 8, 1, '#6b472a');
    px(x + 5, y + h - 8, 3, 3, '#4d9a4a');
    px(x + 10, y + h - 10, 3, 5, '#4d9a4a');
    px(x + 15, y + h - 12, 3, 7, '#d4a34f');
    if (w >= 26) px(x + 20, y + h - 14, 3, 9, '#c27d28');
  } else {
    // Framed certificate with gold wax seal.
    px(x + 4, y + 5, w - 8, 2, '#6b472a');
    px(x + 5, y + 9, w - 10, 1, '#9b7b5c');
    px(x + 5, y + 11, w - 12, 1, '#9b7b5c');
    px(x + w - 9, y + h - 8, 4, 4, '#c88d2c');
    px(x + w - 8, y + h - 7, 2, 2, '#f5d47a');
  }
}

/** Draws acoustic foam panels on open Media Studio north wall stretches. */
function drawAcousticPanels(px: PxFn, x: number, y: number, cols: number, rows: number): void {
  const tile = 11;
  const gap = 2;
  const totalW = cols * tile + (cols - 1) * gap + 4;
  const totalH = rows * tile + (rows - 1) * gap + 4;
  px(x - 2, y - 2, totalW, totalH, 'rgba(18, 20, 30, 0.22)');
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tx = x + c * (tile + gap);
      const ty = y + r * (tile + gap);
      px(tx, ty, tile, tile, '#272c3d');
      px(tx + 1, ty + 1, tile - 2, tile - 2, '#363d52');
      // Diagonal acoustic rib ridges (alternating direction per square).
      const alt = (r + c) % 2 === 0;
      for (let k = 2; k < tile - 2; k += 2) {
        if (alt) px(tx + 2, ty + k, tile - 4, 1, '#4c556e');
        else px(tx + k, ty + 2, 1, tile - 4, '#4c556e');
      }
      px(tx + 1, ty + 1, tile - 2, 1, 'rgba(255, 255, 255, 0.08)');
    }
  }
}

/** Draws a dark rubber floor cable raceway strip with subtle highlight and inner cable threads. */
function drawCableRacewayH(px: PxFn, x: number, y: number, w: number, accent = '#38bdf8'): void {
  px(x, y + 6, w, 1, 'rgba(12, 18, 28, 0.28)');
  px(x, y, w, 6, '#2a3242');
  px(x, y + 1, w, 4, '#3b465c');
  px(x, y + 1, w, 1, 'rgba(255, 255, 255, 0.12)');
  // Segmented ribbing & subtle data wire peek.
  for (let sx = x + 3; sx < x + w - 3; sx += 10) {
    px(sx, y + 2, 5, 1, 'rgba(15, 23, 42, 0.35)');
  }
  px(x + 2, y + 3, w - 4, 1, accent);
}

function drawCableRacewayV(px: PxFn, x: number, y: number, h: number, accent = '#38bdf8'): void {
  px(x + 5, y, 1, h, 'rgba(12, 18, 28, 0.25)');
  px(x, y, 5, h, '#2a3242');
  px(x + 1, y, 3, h, '#3b465c');
  px(x + 2, y + 1, 1, h - 2, accent);
}

/** Draws a raised-floor perforated server vent grate. */
function drawServerVent(px: PxFn, cx: number, cy: number, w = 26, h = 16): void {
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h / 2);
  px(x - 1, y - 1, w + 2, h + 2, 'rgba(14, 24, 34, 0.35)');
  px(x, y, w, h, '#475569');
  px(x + 1, y + 1, w - 2, h - 2, '#94a3b8');
  px(x + 2, y + 2, w - 4, h - 4, '#1e293b');
  // Perforated louver slots.
  for (let sy = y + 3; sy < y + h - 3; sy += 3) {
    for (let sx = x + 3; sx < x + w - 3; sx += 4) {
      px(sx, sy, 2, 1, '#0f172a');
      px(sx, sy + 1, 2, 1, 'rgba(56, 189, 248, 0.22)');
    }
  }
}

/** Draws a subtle glowing cyan data-conduit floor strip. */
function drawDataConduitH(px: PxFn, x: number, y: number, w: number): void {
  px(x, y, w, 5, '#1e293b');
  px(x, y + 1, w, 3, '#0e4a63');
  px(x + 1, y + 2, w - 2, 1, '#67e8f9');
  for (let sx = x + 8; sx < x + w - 6; sx += 24) {
    px(sx, y + 1, 3, 3, '#22d3ee');
    px(sx + 1, y + 2, 1, 1, '#ecfeff');
  }
}

function drawDataConduitV(px: PxFn, x: number, y: number, h: number): void {
  px(x, y, 5, h, '#1e293b');
  px(x + 1, y, 3, h, '#0e4a63');
  px(x + 2, y + 1, 1, h - 2, '#67e8f9');
  for (let sy = y + 8; sy < y + h - 6; sy += 24) {
    px(x + 1, sy, 3, 3, '#22d3ee');
    px(x + 2, sy + 1, 1, 1, '#ecfeff');
  }
}

function decorateLobby(px: PxFn, s: number): void {
  // Refined double walnut + warm brass inlay trim framing the central fountain plaza.
  const fx = Math.round(11.7 * s);
  const fy = Math.round(5.5 * s);
  const fw = Math.round(7.6 * s);
  const fh = Math.round(5.7 * s);
  drawBorderBox(px, fx, fy, fw, fh, 3, 'rgba(78, 44, 22, 0.55)');
  drawBorderBox(px, fx + 4, fy + 4, fw - 8, fh - 8, 2, 'rgba(218, 174, 92, 0.62)');
  drawBorderBox(px, fx + 7, fy + 7, fw - 14, fh - 14, 1, 'rgba(92, 54, 26, 0.35)');
  drawDiamond(px, fx + 5, fy + 5, '#c99746', '#f5dfa0');
  drawDiamond(px, fx + fw - 6, fy + 5, '#c99746', '#f5dfa0');
  drawDiamond(px, fx + 5, fy + fh - 6, '#c99746', '#f5dfa0');
  drawDiamond(px, fx + fw - 6, fy + fh - 6, '#c99746', '#f5dfa0');

  // Warm entrance runner accent leading from south welcome mat to fountain plaza.
  const rx = Math.round(14.35 * s);
  const ry = Math.round(11.2 * s);
  const rw = Math.round(2.3 * s);
  const rh = Math.round(2.65 * s);
  px(rx - 1, ry, rw + 2, rh, 'rgba(42, 22, 10, 0.2)');
  px(rx, ry, rw, rh, '#8f342e');
  px(rx + 2, ry, rw - 4, rh, '#a84239');
  px(rx + 4, ry + 2, 2, rh - 4, '#d9a753');
  px(rx + rw - 6, ry + 2, 2, rh - 4, '#d9a753');
  for (let my = ry + 10; my < ry + rh - 8; my += 14) {
    drawDiamond(px, rx + Math.floor(rw / 2), my, '#d9a753', '#f5dfa0');
  }

  // Subtle inlaid promenade trim bars along north corridor and west Break Room approach.
  px(Math.round(3.5 * s), Math.round(3.45 * s), Math.round(24 * s), 2, 'rgba(196, 152, 78, 0.38)');
  px(Math.round(3.5 * s), Math.round(4.95 * s), Math.round(24 * s), 1, 'rgba(92, 54, 26, 0.28)');
  // Brass doorway threshold plates under the 5 north room doors.
  for (const doorX of [4, 8, 14, 21, 25]) {
    const dx = doorX * s + 2;
    const dy = 3 * s;
    px(dx, dy, 2 * s - 4, 3, '#b8863b');
    px(dx + 1, dy + 1, 2 * s - 6, 1, '#ebd08a');
  }

  // Subtle brass wall plaques strictly clear of signs, doors, and windows.
  // The open wall at x=17 belongs to the elevator.
  // Lower wainscoting medallions on door-free pillars (below signs which end at py=67).
  drawBrassPlaque(px, Math.round(6.62 * s), Math.round(2.3 * s), 24, 11);
  drawBrassPlaque(px, Math.round(23.62 * s), Math.round(2.3 * s), 24, 11);
}

function decorateDev(px: PxFn, s: number): void {
  // Subtle ergonomic mat accents under all 4 desk clusters (pairs at x=4.5/6.5, 10.5/12.5, 18.5/20.5, 24.5/26.5).
  const clusters: readonly number[] = [5.5, 11.5, 19.5, 25.5];
  for (const cx of clusters) {
    const mx = Math.round((cx - 2.1) * s);
    const my = Math.round(3.22 * s);
    const mw = Math.round(4.2 * s);
    const mh = Math.round(1.95 * s);
    px(mx, my, mw, mh, 'rgba(30, 41, 59, 0.22)');
    drawBorderBox(px, mx, my, mw, mh, 2, 'rgba(71, 85, 105, 0.45)');
    drawBorderBox(px, mx + 2, my + 2, mw - 4, mh - 4, 1, 'rgba(148, 163, 184, 0.24)');
  }

  // Floor cable raceways connecting the server rack to all 4 desk clusters and central lounge.
  const trunkY = Math.round(5.48 * s);
  drawCableRacewayH(px, Math.round(2.3 * s), trunkY, Math.round(23.6 * s), '#38bdf8');
  for (const cx of clusters) {
    drawCableRacewayV(px, Math.round(cx * s) - 2, Math.round(4.65 * s), Math.round(0.92 * s), '#38bdf8');
  }
  // Recessed floor power junction plate along the central walkway.
  const jx = Math.round(15.5 * s) - 8;
  px(jx, trunkY - 2, 16, 10, '#334155');
  px(jx + 1, trunkY - 1, 14, 8, '#64748b');
  px(jx + 3, trunkY + 1, 10, 4, '#1e293b');
  px(jx + 5, trunkY + 2, 2, 2, '#38bdf8');
  px(jx + 9, trunkY + 2, 2, 2, '#4ade80');

  // Colorful sticky-note clusters on completely open north wall stretches
  // (clear of server rack x=1..2, whiteboard x=7..10, sign_coding x=13.8..17.2, windows x=21..23 & 28..29).
  drawStickyNoteCluster(px, Math.round(4.15 * s), Math.round(1.22 * s), 0);
  drawStickyNoteCluster(px, Math.round(10.85 * s), Math.round(1.22 * s), 2);
  drawStickyNoteCluster(px, Math.round(18.15 * s), Math.round(1.22 * s), 4);
  drawStickyNoteCluster(px, Math.round(25.1 * s), Math.round(1.25 * s), 1);
}

function decorateGameLab(px: PxFn, s: number): void {
  // Bold arcade-style geometric floor trim lines framing the main studio floor.
  const left = Math.round(2.4 * s);
  const right = Math.round(28.6 * s);
  const topY = Math.round(5.55 * s);
  const botY = Math.round(12.25 * s);
  const spanW = right - left;

  // Dual recessed neon-arcade track lines (soft cozy cyan + magenta accents).
  px(left, topY, spanW, 3, 'rgba(30, 41, 59, 0.45)');
  px(left + 2, topY + 1, spanW - 4, 1, 'rgba(56, 189, 248, 0.65)');
  px(left + 12, topY + 5, spanW - 24, 1, 'rgba(232, 121, 249, 0.42)');

  px(left, botY, spanW, 3, 'rgba(30, 41, 59, 0.45)');
  px(left + 2, botY + 1, spanW - 4, 1, 'rgba(56, 189, 248, 0.65)');
  px(left + 12, botY - 3, spanW - 24, 1, 'rgba(232, 121, 249, 0.42)');

  // Vertical side connectors with corner accent ticks.
  px(left, topY, 3, botY - topY + 3, 'rgba(30, 41, 59, 0.4)');
  px(left + 1, topY + 1, 1, botY - topY + 1, 'rgba(56, 189, 248, 0.52)');
  px(right - 3, topY, 3, botY - topY + 3, 'rgba(30, 41, 59, 0.4)');
  px(right - 2, topY + 1, 1, botY - topY + 1, 'rgba(56, 189, 248, 0.52)');

  // Geometric arcade chevrons near both arcade cabinets & central aquarium lane.
  for (const cx of [3.5, 11.5, 19.5, 27.5]) {
    const x = Math.round(cx * s);
    drawDiamond(px, x, topY + 1, '#38bdf8', '#f0f9ff');
    drawDiamond(px, x, botY + 1, '#e879f9', '#fdf4ff');
  }
  // Subtle arcade floor mat pads in front of both arcade cabinets (x=1.9, 29.1, y=4.1).
  for (const ax of [1.9, 29.1]) {
    const mx = Math.round(ax * s) - 18;
    const my = Math.round(4.35 * s);
    px(mx, my, 36, 18, 'rgba(30, 27, 75, 0.35)');
    drawBorderBox(px, mx, my, 36, 18, 1, 'rgba(251, 191, 36, 0.55)');
  }

  // Pixel-art game posters on open north wall panels
  // (clear of windows x=7..9, sign_coding x=13.8..17.2, monitor_wall x=21..24).
  drawGamePoster(px, Math.round(4.3 * s), Math.round(1.16 * s), 0);
  drawGamePoster(px, Math.round(11.3 * s), Math.round(1.16 * s), 1);
  drawGamePoster(px, Math.round(18.5 * s), Math.round(1.16 * s), 2);
  drawGamePoster(px, Math.round(25.6 * s), Math.round(1.16 * s), 3);
}

function decorateOps(px: PxFn, s: number): void {
  // Sleek metallic floor tile seams across the Operations floor.
  const gx0 = Math.round(3 * s);
  const gy0 = Math.round(5 * s);
  const gx1 = Math.round(18 * s);
  const gy1 = Math.round(13 * s);
  for (let x = gx0; x <= gx1; x += s * 2) {
    px(x, gy0, 1, gy1 - gy0, 'rgba(180, 160, 112, 0.16)');
    px(x + 1, gy0, 1, gy1 - gy0, 'rgba(14, 24, 20, 0.18)');
  }
  for (let y = gy0; y <= gy1; y += s * 2) {
    px(gx0, y, gx1 - gx0, 1, 'rgba(180, 160, 112, 0.16)');
    px(gx0, y + 1, gx1 - gx0, 1, 'rgba(14, 24, 20, 0.18)');
  }

  // Subtle green and antique-gold inlaid trim framing the center rug/bonsai (10.5, 8.6).
  const vx = Math.round(7.15 * s);
  const vy = Math.round(6.15 * s);
  const vw = Math.round(6.7 * s);
  const vh = Math.round(4.9 * s);
  drawBorderBox(px, vx, vy, vw, vh, 3, 'rgba(16, 108, 78, 0.62)');
  drawBorderBox(px, vx + 3, vy + 3, vw - 6, vh - 6, 2, 'rgba(218, 175, 76, 0.72)');
  drawBorderBox(px, vx + 6, vy + 6, vw - 12, vh - 12, 1, 'rgba(52, 211, 153, 0.4)');
  drawDiamond(px, vx + 4, vy + 4, '#d9a948', '#6ee7b7');
  drawDiamond(px, vx + vw - 5, vy + 4, '#d9a948', '#6ee7b7');
  drawDiamond(px, vx + 4, vy + vh - 5, '#d9a948', '#6ee7b7');
  drawDiamond(px, vx + vw - 5, vy + vh - 5, '#d9a948', '#6ee7b7');

  // Reinforced metallic steel pad under the office safe (11.75, 4.15) & golden entry trim.
  const sx = Math.round(10.85 * s);
  const sy = Math.round(3.6 * s);
  px(sx, sy, Math.round(1.8 * s), Math.round(1.25 * s), 'rgba(51, 65, 85, 0.42)');
  drawBorderBox(px, sx, sy, Math.round(1.8 * s), Math.round(1.25 * s), 1, 'rgba(218, 175, 76, 0.5)');
  px(Math.round(10 * s) + 2, Math.round(13.85 * s), 2 * s - 4, 3, '#c89b3c');

  // Brass plaques with a green light on open north wall stretches (x=4.5..6.2 and 14.8..16.5).
  drawBrassPlaque(px, Math.round(4.65 * s), Math.round(1.38 * s), 22, 14);
  px(Math.round(4.65 * s) + 3, Math.round(1.38 * s) + 4, 4, 4, '#10b981');
  drawBrassPlaque(px, Math.round(15.2 * s), Math.round(1.38 * s), 22, 14);
  px(Math.round(15.2 * s) + 3, Math.round(1.38 * s) + 4, 4, 4, '#10b981');
}

function decorateBoss(px: PxFn, s: number): void {
  // Executive two-tone walnut & antique-brass border inlay framing the office floor.
  const bx = Math.round(1.45 * s);
  const by = Math.round(3.38 * s);
  const bw = Math.round(16.1 * s);
  const bh = Math.round(10.15 * s);
  drawBorderBox(px, bx, by, bw, bh, 3, 'rgba(52, 24, 12, 0.55)');
  drawBorderBox(px, bx + 4, by + 4, bw - 8, bh - 8, 2, 'rgba(214, 168, 80, 0.58)');
  // Stepped corner blocks.
  for (const [cx, cy] of [
    [bx + 4, by + 4],
    [bx + bw - 12, by + 4],
    [bx + 4, by + bh - 12],
    [bx + bw - 12, by + bh - 12],
  ] as const) {
    drawBorderBox(px, cx, cy, 8, 8, 1, 'rgba(235, 198, 118, 0.65)');
  }

  // Warm brass trim accents framing rug_boss (9.5, 6.9 -> x=6.5..12.5, y=5.15..8.65).
  const rx = Math.round(6.15 * s);
  const ry = Math.round(4.85 * s);
  const rw = Math.round(6.7 * s);
  const rh = Math.round(4.1 * s);
  drawBorderBox(px, rx, ry, rw, rh, 2, 'rgba(218, 172, 82, 0.66)');
  drawDiamond(px, rx + 2, ry + 2, '#d8a64e', '#fce7a2');
  drawDiamond(px, rx + rw - 3, ry + 2, '#d8a64e', '#fce7a2');
  drawDiamond(px, rx + 2, ry + rh - 3, '#d8a64e', '#fce7a2');
  drawDiamond(px, rx + rw - 3, ry + rh - 3, '#d8a64e', '#fce7a2');

  // Brass threshold plate at south doorway (x=9..11, y=14).
  px(Math.round(9 * s) + 2, Math.round(13.85 * s), 2 * s - 4, 3, '#c89b3c');
  px(Math.round(9 * s) + 4, Math.round(13.85 * s) + 1, 2 * s - 8, 1, '#f3d88e');

  // Framed executive award & growth-chart plaques on open upper north wall above the bookshelves
  // (bookshelves start at py=64; row y=1 is py=32..63; sign_lead spans px 250..358; windows x=1..2 & 16..17).
  drawExecutivePlaque(px, Math.round(4.1 * s), Math.round(1.12 * s), 30, 20, false);
  drawExecutivePlaque(px, Math.round(6.05 * s), Math.round(1.12 * s), 30, 20, true);
  drawExecutivePlaque(px, Math.round(12.0 * s), Math.round(1.12 * s), 30, 20, true);
  drawExecutivePlaque(px, Math.round(13.95 * s), Math.round(1.12 * s), 30, 20, false);
}

function decorateMedia(px: PxFn, s: number): void {
  // Subtle stage edge trim around the central carpet soundstage (x=4..17, y=6..12).
  const sx = 4 * s;
  const sy = 6 * s;
  const sw = 13 * s;
  const sh = 6 * s;
  drawBorderBox(px, sx - 2, sy - 2, sw + 4, sh + 4, 2, 'rgba(30, 34, 46, 0.5)');
  drawBorderBox(px, sx, sy, sw, sh, 1, 'rgba(250, 204, 21, 0.32)');

  // Studio gaffer-tape floor marks: bright yellow blocking 'X' and 'L' corner marks.
  const drawTapeX = (cx: number, cy: number, color: string): void => {
    for (let i = -4; i <= 4; i++) {
      px(cx + i, cy + i, 2, 2, color);
      px(cx + i, cy - i, 2, 2, color);
    }
  };
  const drawTapeL = (x: number, y: number, dx: number, dy: number, color: string): void => {
    px(dx > 0 ? x : x - 9, y, 10, 2, color);
    px(x, dy > 0 ? y : y - 9, 2, 10, color);
  };
  // Camera & talent blocking marks on the studio floor.
  drawTapeX(Math.round(10.5 * s), Math.round(10.45 * s), '#facc15');
  drawTapeX(Math.round(10.5 * s), Math.round(7.45 * s), '#f8fafc');
  drawTapeL(Math.round(6.6 * s), Math.round(6.65 * s), 1, 1, '#facc15');
  drawTapeL(Math.round(14.4 * s), Math.round(6.65 * s), -1, 1, '#facc15');
  drawTapeL(Math.round(6.6 * s), Math.round(11.35 * s), 1, -1, '#facc15');
  drawTapeL(Math.round(14.4 * s), Math.round(11.35 * s), -1, -1, '#facc15');

  // Taped-down studio power/audio cable strips running from lights & camera to desk side.
  drawCableRacewayH(px, Math.round(4.6 * s), Math.round(5.42 * s), Math.round(11.8 * s), '#e879f9');
  drawCableRacewayV(px, Math.round(7.8 * s) - 2, Math.round(5.55 * s), Math.round(2.85 * s), '#fbbf24');
  drawCableRacewayV(px, Math.round(13.2 * s) - 2, Math.round(5.55 * s), Math.round(2.85 * s), '#fbbf24');
  // Matte grey gaffer-tape cross strips securing the studio cables.
  for (const ty of [6.3, 7.3]) {
    px(Math.round(7.8 * s) - 6, Math.round(ty * s), 13, 3, '#94a3b8');
    px(Math.round(13.2 * s) - 6, Math.round(ty * s), 13, 3, '#94a3b8');
  }

  // Acoustic foam panel arrays on open north wall stretches
  // (clear of windows x=1..2 & 18..19, wall_clock x=7.5..8.3, sign_media x=8.8..12.2, poster x=12.4..13.8).
  drawAcousticPanels(px, Math.round(3.55 * s), Math.round(1.16 * s), 7, 2);
  drawAcousticPanels(px, Math.round(14.25 * s), Math.round(1.16 * s), 7, 2);
}

function decorateServer(px: PxFn, s: number): void {
  // Raised-floor perforated server vents in front of each workstation and flanking central aquarium.
  for (const vx of [3.5, 7.5, 11.5, 15.5, 19.5]) {
    drawServerVent(px, vx * s, 5.25 * s, 26, 14);
  }
  drawServerVent(px, 10.95 * s, 9.0 * s, 18, 28);
  drawServerVent(px, 16.05 * s, 9.0 * s, 18, 28);

  // Subtle glowing cyan data-conduit floor strips connecting racks, consoles, and central hub.
  const busY = Math.round(5.85 * s);
  drawDataConduitH(px, Math.round(3.5 * s), busY, Math.round(16.1 * s));
  // Short feeder branches up to each vent grate.
  for (const vx of [3.5, 7.5, 11.5, 15.5, 19.5]) {
    drawDataConduitV(px, Math.round(vx * s) - 2, Math.round(5.48 * s), Math.round(0.45 * s));
  }
  // Twin vertical conduit runs framing the central aquarium down to the entrance loop.
  const leftRun = Math.round(10.95 * s) - 2;
  const rightRun = Math.round(16.05 * s) - 2;
  drawDataConduitV(px, leftRun, busY + 4, Math.round(6.6 * s));
  drawDataConduitV(px, rightRun, busY + 4, Math.round(6.6 * s));
  drawDataConduitH(px, leftRun, Math.round(12.4 * s), rightRun - leftRun + 5);

  // Subtle wall patch-panel strip on open north wall between monitor_wall (ends x=7) and sign (starts x=11.8).
  const wx = Math.round(7.85 * s);
  const wy = Math.round(1.32 * s);
  px(wx, wy, 92, 16, '#1e293b');
  px(wx + 2, wy + 2, 88, 12, '#334155');
  for (let i = 0; i < 8; i++) {
    px(wx + 6 + i * 10, wy + 5, 6, 4, '#0f172a');
    px(wx + 7 + i * 10, wy + 10, 2, 2, i % 3 === 0 ? '#22d3ee' : '#34d399');
  }
}

function decorateBreakroom(px: PxFn, s: number): void {
  // Cozy cafe/kitchen border trim framing the tiled espresso/snack zone (x=1..10, y=3..5).
  const edgeX = 11 * s;
  const edgeY = 6 * s;
  // Warm walnut & brass transition molding separating cafe tile from oak wood floor.
  px(s, edgeY - 2, 10 * s + 2, 5, '#5e3a20');
  px(s, edgeY - 1, 10 * s + 1, 2, '#d4a353');
  px(edgeX - 2, 3 * s, 5, 3 * s + 3, '#5e3a20');
  px(edgeX - 1, 3 * s, 2, 3 * s + 1, '#d4a353');
  // Subtle alternating terracotta/cream mosaic tiles just inside the cafe perimeter.
  for (let mx = s + 4; mx < edgeX - 6; mx += 12) {
    px(mx, edgeY - 6, 6, 3, (mx / 12) % 2 === 0 ? 'rgba(194, 105, 68, 0.45)' : 'rgba(246, 226, 186, 0.5)');
  }

  // Subtle horizontal oak walkway trim leading in from the Lobby door (east).
  px(Math.round(1.4 * s), Math.round(9.85 * s), Math.round(29.2 * s), 1, 'rgba(92, 54, 24, 0.22)');
  px(Math.round(1.4 * s), Math.round(12.15 * s), Math.round(29.2 * s), 1, 'rgba(92, 54, 24, 0.22)');

  // Cozy chalkboard ("Daily Brew") on open north wall between framed_art (ends x=13.1) and wall_clock (starts x=18.2).
  const cx = Math.round(14.35 * s);
  const cy = Math.round(1.16 * s);
  const cw = 82;
  const ch = 28;
  px(cx + 1, cy + 2, cw, ch, 'rgba(26, 16, 8, 0.28)');
  px(cx, cy, cw, ch, '#6b4226');
  px(cx + 2, cy + 2, cw - 4, ch - 4, '#263830');
  px(cx + 2, cy + 2, cw - 4, 1, '#395246');
  // Chalk header bar, tiny mug icon, and menu scribbles.
  px(cx + 8, cy + 6, 34, 2, '#f5ebd1');
  px(cx + 8, cy + 11, 24, 1, 'rgba(245, 235, 209, 0.72)');
  px(cx + 8, cy + 15, 28, 1, 'rgba(253, 224, 71, 0.75)');
  px(cx + 8, cy + 19, 20, 1, 'rgba(245, 235, 209, 0.65)');
  // Tiny chalk coffee mug doodle on the right side of the board.
  px(cx + 56, cy + 12, 11, 9, '#f5ebd1');
  px(cx + 67, cy + 14, 3, 5, '#f5ebd1');
  px(cx + 67, cy + 15, 2, 3, '#263830');
  px(cx + 58, cy + 14, 7, 5, '#8c5a34');
  px(cx + 59, cy + 8, 1, 3, 'rgba(245, 235, 209, 0.75)');
  px(cx + 63, cy + 7, 1, 3, 'rgba(245, 235, 209, 0.75)');

  // Cozy framed poster on open far-right north wall (clear of window ending at x=27).
  const px2 = Math.round(28.05 * s);
  const py2 = Math.round(1.18 * s);
  px(px2 + 1, py2 + 2, 42, 26, 'rgba(26, 16, 8, 0.25)');
  px(px2, py2, 42, 26, '#5c3921');
  px(px2 + 2, py2 + 2, 38, 22, '#f3e1bd');
  px(px2 + 5, py2 + 5, 32, 8, '#d97742');
  px(px2 + 15, py2 + 7, 12, 4, '#fff7e2');
  px(px2 + 8, py2 + 16, 26, 2, '#5c3921');
  px(px2 + 12, py2 + 20, 18, 1, '#9a714a');

  // Small wooden mug-rail accent above snack counter (clear of cafe_menu x=4..6 & extinguisher x=10..10.8).
  const rx = Math.round(7.1 * s);
  const ry = Math.round(1.42 * s);
  px(rx, ry + 10, 56, 3, '#5c3921');
  px(rx, ry + 9, 56, 1, '#9a6842');
  for (const [ox, color] of [[8, '#e8739a'], [20, '#60a5fa'], [32, '#f59e0b'], [44, '#4ade80']] as const) {
    px(rx + ox, ry + 3, 6, 6, color);
    px(rx + ox + 1, ry + 4, 2, 2, 'rgba(255, 255, 255, 0.45)');
  }
}

/**
 * Paints non-blocking room-specific floor and wall details onto the cached floor canvas
 * BEFORE static floor props (rugs, floor-layer signs, wall boards) so rugs and signs stay crisp on top.
 */
export function decorateRoomFloor(ctx: CanvasRenderingContext2D, map: MapDef, world: WorldData): void {
  const px = makePx(ctx);
  const s = world.tileSize;
  switch (map.id) {
    case 'lobby':
      decorateLobby(px, s);
      break;
    case 'dev':
      decorateDev(px, s);
      break;
    case 'gamelab':
      decorateGameLab(px, s);
      break;
    case 'ops':
      decorateOps(px, s);
      break;
    case 'boss':
      decorateBoss(px, s);
      break;
    case 'media':
      decorateMedia(px, s);
      break;
    case 'server':
      decorateServer(px, s);
      break;
    case 'breakroom':
      decorateBreakroom(px, s);
      break;
    default:
      break;
  }
}

const FRINGE_RUG_TYPES = new Set(['rug_lounge']);

function drawRugFringe(px: PxFn, prop: PropPlacement, width: number, height: number, anchorX: number, anchorY: number, tileSize: number): void {
  const left = Math.round(prop.x * tileSize - anchorX);
  const top = Math.round(prop.y * tileSize - anchorY);
  for (let y = top + 4; y < top + height - 4; y += 5) {
    // Left tassels.
    px(left - 3, y + 1, 3, 2, 'rgba(42, 26, 14, 0.18)');
    px(left - 3, y, 3, 2, '#f2e4c4');
    px(left - 1, y, 1, 2, '#d8c296');
    // Right tassels.
    px(left + width, y + 1, 3, 2, 'rgba(42, 26, 14, 0.18)');
    px(left + width, y, 3, 2, '#f2e4c4');
    px(left + width, y, 1, 2, '#d8c296');
  }
}

/**
 * Paints subtle finishing touches AFTER static floor props on the SAME single cached floor canvas
 * (such as woven rug fringes on Break Room rugs).
 */
export function decorateRoomFloorOverlays(ctx: CanvasRenderingContext2D, map: MapDef, world: WorldData): void {
  if (map.id !== 'breakroom') return;
  const px = makePx(ctx);
  for (const prop of map.props) {
    if (prop.layer !== 'floor' || !FRINGE_RUG_TYPES.has(prop.type)) continue;
    const def = world.props[prop.type];
    if (!def) continue;
    drawRugFringe(px, prop, def.width, def.height, def.anchorX, def.anchorY, world.tileSize);
  }
}
