/** Takes pictures of web pages in a headless browser. What may be published is decided in previews.ts. */
import type { Browser, BrowserContext, Page } from 'playwright-core';
import type { Shot } from './previews.ts';

const VIEWPORT = { width: 1024, height: 576 };
const WIDTH = 640;
const HEIGHT = 360;
const OPEN_TIMEOUT = 20_000;
const LOAD_TIMEOUT = 10_000;
/** Drawing a heavy 3D scene without a graphics card takes a while. */
const SHOT_TIMEOUT = 25_000;
/** For intro animations and games that load their art after the page. */
const SETTLE = 4_000;
/** How often to look again while a page is blank or still shows a loading screen. */
const LOOKS = 4;
/** A page that keeps the browser busy can make any call hang, so everything together has a limit as well. */
const PAGE_TIMEOUT = 80_000;
const CLOSE_TIMEOUT = 5_000;

export interface Camera {
  take(url: string): Promise<Shot>;
  close(): Promise<void>;
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** Runs in the page: everything a visitor can read, including shadow roots and form fields. */
function readText(): string[] {
  const texts = [document.title, document.body?.innerText ?? ''];
  const visit = (root: Document | ShadowRoot): void => {
    for (const node of root.querySelectorAll('*')) {
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
        texts.push(node.value, node.placeholder);
      } else if (node instanceof SVGTextElement) {
        texts.push(node.textContent ?? '');
      }
      if (!node.shadowRoot) continue;
      for (const child of node.shadowRoot.children) if (child instanceof HTMLElement) texts.push(child.innerText);
      visit(node.shadowRoot);
    }
  };
  visit(document);
  return texts;
}

/** Throws when a frame cannot be read, because then nobody knows what is in the picture. */
async function readPage(page: Page): Promise<string[]> {
  const texts = await Promise.all(page.frames().map((frame) => frame.evaluate(readText)));
  return texts.flat();
}

interface Print {
  /** Null when the picture is all one color. */
  webp: string | null;
  /** Nearly all one color, like a loading screen. */
  plain: boolean;
}

/** Runs in an empty page: makes the picture small and looks at how much is on it. */
async function shrink(input: { png: string; width: number; height: number }): Promise<Print> {
  const { png, width, height } = input;
  const img = new Image();
  img.src = `data:image/png;base64,${png}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const shades = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    const shade = ((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4);
    shades.set(shade, (shades.get(shade) ?? 0) + 1);
  }
  const most = Math.max(...shades.values()) / (width * height);
  const webp = canvas.toDataURL('image/webp', 0.8).replace(/^data:image\/webp;base64,/, '');
  return { webp: most > 0.999 ? null : webp, plain: most > 0.9 };
}

async function picture(page: Page, darkroom: Page): Promise<Print> {
  const png = await page.screenshot({ type: 'png', timeout: SHOT_TIMEOUT });
  return darkroom.evaluate(shrink, { png: png.toString('base64'), width: WIDTH, height: HEIGHT });
}

async function shoot(context: BrowserContext, darkroom: Page, url: string): Promise<Shot> {
  const page = await context.newPage();
  context.on('page', (popup) => void popup.close().catch(() => {}));
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: OPEN_TIMEOUT });
  const status = response?.status() ?? 0;
  if (!response?.ok()) return { status, url: page.url(), texts: [], image: null };
  await page.waitForLoadState('load', { timeout: LOAD_TIMEOUT }).catch(() => {});
  const texts: string[] = [];
  let print: Print = { webp: null, plain: true };
  // A page that is plain by design keeps the last picture.
  for (let look = 0; look < LOOKS && print.plain; look++) {
    await page.waitForTimeout(SETTLE);
    texts.push(...(await readPage(page)));
    print = await picture(page, darkroom);
  }
  // Once more, for anything that showed up while the picture was taken.
  texts.push(...(await readPage(page)));
  return { status, url: page.url(), texts, image: print.webp === null ? null : Buffer.from(print.webp, 'base64') };
}

/** Only what a browser needs to start. Tokens and other settings of the workflow stay behind. */
function plainEnvironment(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'LANG']) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env;
}

/** The installed Chrome, or else the Chromium that `playwright-core install` downloads. */
async function launch(): Promise<Browser> {
  const { chromium } = await import('playwright-core');
  const options = { env: plainEnvironment(), timeout: 30_000 };
  try {
    return await chromium.launch({ ...options, channel: 'chrome' });
  } catch {
    return chromium.launch(options);
  }
}

export async function openCamera(): Promise<Camera> {
  const browser = await launch();
  const darkroom = await browser.newPage();
  return {
    async take(url) {
      // New for every page, so there are no cookies, logins or storage to show.
      const context = await browser.newContext({
        viewport: VIEWPORT,
        locale: 'en-US',
        timezoneId: 'UTC',
        acceptDownloads: false,
        serviceWorkers: 'block',
      });
      try {
        return await within(PAGE_TIMEOUT, shoot(context, darkroom, url));
      } finally {
        await within(CLOSE_TIMEOUT, context.close()).catch(() => {});
      }
    },
    close: () => within(CLOSE_TIMEOUT, browser.close()).catch(() => {}),
  };
}
