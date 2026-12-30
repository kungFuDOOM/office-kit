import { contrast, css, INK, PARCHMENT, type Rgb } from './color';

export function loadImage(url: string | undefined): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** img.src is absolute, so the url still resolves when used from the stylesheet. */
export function cssUrl(img: HTMLImageElement): string {
  return `url(${JSON.stringify(img.src)})`;
}

function centerColor(img: HTMLImageElement): Rgb | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, Math.floor(img.naturalWidth / 2), Math.floor(img.naturalHeight / 2), 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return a === 255 ? [r ?? 0, g ?? 0, b ?? 0] : null;
  } catch {
    return null;
  }
}

/**
 * Frames .panel elements with an image of unknown size. Only the outer ring of the image is used.
 * Returns the solid color to put behind text: the image's own center when ink reads well on it.
 */
export function applyPanelArt(root: HTMLElement, img: HTMLImageElement): Rgb {
  const slice = Math.max(1, Math.floor(Math.min(img.naturalWidth, img.naturalHeight) / 3));
  const center = centerColor(img);
  const paper = center && contrast(center, INK) >= 8 ? center : PARCHMENT;
  root.style.setProperty('--panel-art', cssUrl(img));
  root.style.setProperty('--panel-slice', String(slice));
  // Shrinking pixel art with nearest neighbour drops whole lines, so only enlarge that way.
  root.style.setProperty('--panel-rendering', slice > 20 ? 'auto' : 'pixelated');
  root.style.setProperty('--paper', css(paper));
  root.classList.add('has-panel-art');
  return paper;
}
