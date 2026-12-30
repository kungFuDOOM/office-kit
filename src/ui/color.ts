export type Rgb = readonly [number, number, number];

export const PARCHMENT: Rgb = [251, 238, 207];
export const INK: Rgb = [59, 36, 21];

function parseHex(color: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex;
  const n = Number.parseInt(full, 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function css(c: Rgb): string {
  return `rgb(${c.join(', ')})`;
}

/** Keeps the hue but darkens it until it reads as text on a light background. */
export function readableOn(color: string | undefined, background: Rgb, minimum = 4.6): string {
  let c = parseHex(color ?? '');
  if (!c) return css(INK);
  for (let i = 0; i < 40 && contrast(c, background) < minimum; i++) {
    c = [Math.floor(c[0] * 0.93), Math.floor(c[1] * 0.93), Math.floor(c[2] * 0.93)];
  }
  return css(c);
}
