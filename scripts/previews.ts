/** Decides which projects get a picture, and whether a picture may be published. The browser is in browser.ts. */
import { REPO_LAPTOPS } from '../src/content/laptops.ts';
import { STAFF_ORDER, staffInfo } from '../src/content/staff.ts';
import { feedFor } from '../src/laptop/botFeed.ts';
import { OWNER, previewPath, safeSite, type Activity, type Preview } from '../src/laptop/feed.ts';
import { mentions, type CapturePlan } from './activity.ts';

/** What the browser saw at an address. */
export interface Shot {
  status: number;
  /** Where it ended up after redirects. */
  url: string;
  /** Everything readable on the page, before and after the picture was taken. */
  texts: string[];
  /** Small webp, or null when the page stayed blank. */
  image: Uint8Array | null;
}

export interface PreviewDeps {
  /** Opens a page in a new anonymous browser context. Null when there is no browser. */
  take: ((url: string) => Promise<Shot>) | null;
  /** Gets a picture from the live site. */
  download: (path: string) => Promise<Uint8Array | null>;
  /** Previews in the activity file that is live right now. */
  published: readonly Preview[];
  /** More names that may not be in a picture, on top of the ones in the plan. */
  privateNames?: readonly string[];
  log?: (message: string) => void;
  now?: () => number;
  /** No new page is opened after this time. */
  deadline?: number;
}

export interface Picture {
  preview: Preview;
  image: Uint8Array;
}

const MAX_BYTES = 300_000;
/** How long a published picture may stand in for one that could not be taken. */
const MAX_AGE = 7 * 86_400_000;
/** Pages open at the same time. */
const PARALLEL = 2;

/** Patterns for things that do not belong in a public picture. Rather one preview too few than one too many. */
const PRIVATE: readonly (readonly [what: string, pattern: RegExp])[] = [
  ['an email address', /[^\s@]+@[^\s@]+\.[a-z]{2,}/i],
  ['an email address', /\w\s*[[({]\s*at\s*[\])}]\s*\w+/i],
  ['a phone number', /\(\d{3}\)\s?\d{3}[-. ]\d{4}|\b\d{3}([-.])\d{3}\1\d{4}\b|\+\d{1,3}(?:[-. ]?\d{2,4}){3,4}\b/],
  ['an IP address', /\b(?:\d{1,3}\.){3}\d{1,3}\b/],
  ['another GitHub account', new RegExp(`github\\.com/${OWNER && `(?!${OWNER}\\b)`}[\\w-]`, 'i')],
  ['another GitHub account', new RegExp(`(?<![\\w-])${OWNER && `(?!${OWNER}\\.)`}[\\w-]+\\.github\\.io`, 'i')],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY/],
  ['an access token', /\b(?:gh[a-z]_|github_pat_|glpat-|xox[a-z]-|sk[-_]|[rp]k_live_|whsec_|npm_|hf_)[\w-]{12,}/],
  ['an access token', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,}|\beyJ[\w-]{10,}\.[\w-]{10,}/],
  ['a secret', /\b(?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|bearer)["']?\s*[:=]\s*["']?(?=\S*\d)[^\s"']{8,}/i],
];
/** Characters that take no room, and could split up something private. */
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g;

/** The coworkers in the game are public, but some of them commit under the same name. */
const COWORKERS = STAFF_ORDER.map((id) => staffInfo(id).name.toLowerCase()).filter((name) => name.length > 4);

/** What private thing the text contains, or null. Never says which, because the answer ends up in a public log. */
export function findPrivate(texts: readonly string[], names: readonly string[]): string | null {
  const content = texts.join('\n').replace(INVISIBLE, '');
  const strangers = COWORKERS.reduce((rest, name) => rest.replaceAll(name, ' '), content.toLowerCase());
  if (mentions(strangers, names)) return 'a personal name';
  return PRIVATE.find(([, pattern]) => pattern.test(content))?.[0] ?? null;
}

export function isWebp(data: Uint8Array): boolean {
  const ascii = (from: number): string => String.fromCharCode(...data.subarray(from, from + 4));
  return data.length > 12 && data.length <= MAX_BYTES && ascii(0) === 'RIFF' && ascii(8) === 'WEBP';
}

/** Pages addresses redirect to the custom domain of a project. Anything else that leaves its host is a login page. */
function mayEndUpAt(asked: string, landed: string): boolean {
  const from = new URL(asked).hostname;
  const bare = (host: string): string => host.replace(/^www\./, '');
  return from === `${OWNER.toLowerCase()}.github.io` || bare(from) === bare(new URL(landed).hostname);
}

/** Every repo that is up for a picture on one of the laptops, each one once. */
export function reposToShow(activity: Activity): string[] {
  const projects = Object.keys(REPO_LAPTOPS).flatMap((id) => feedFor(id, activity)?.projects ?? []);
  return [...new Set(projects.map((project) => project.repo))];
}

type Outcome =
  | { picture: Picture }
  /** With retry the cause may be gone next time, so the published picture can stay. */
  | { failed: string; retry: boolean; stop?: true };

async function capture(repo: string, url: string, names: readonly string[], deps: PreviewDeps): Promise<Outcome> {
  if (!deps.take) return { failed: 'no browser', retry: true };
  const now = deps.now ?? Date.now;
  if (now() >= (deps.deadline ?? Infinity)) return { failed: 'out of time', retry: true };
  let shot: Shot;
  try {
    shot = await deps.take(url);
  } catch {
    // The message can quote the page, so it stays out of the log.
    return { failed: 'the page could not be captured', retry: true };
  }
  if (shot.status >= 500) return { failed: `the site answered ${shot.status}`, retry: true };
  if (shot.status < 200 || shot.status >= 300) return { failed: `the site answered ${shot.status}`, retry: false };
  const site = safeSite(shot.url);
  if (!site || !mayEndUpAt(url, site)) return { failed: 'the address leads somewhere else', retry: false };
  const found = findPrivate([...shot.texts, shot.url], names);
  // The other address most likely shows the same page, and so may the published picture.
  if (found) return { failed: `the page shows ${found}`, retry: false, stop: true };
  if (!shot.image) return { failed: 'the page stayed blank', retry: true };
  if (!isWebp(shot.image)) return { failed: 'the picture is not usable', retry: true };
  const preview = { repo, image: previewPath(repo), site, at: new Date(now()).toISOString() };
  return { picture: { preview, image: shot.image } };
}

/** The published picture, downloaded so that it is part of this deployment as well. */
async function reuse(preview: Preview | undefined, deps: PreviewDeps): Promise<Picture | null> {
  if (!preview || (deps.now ?? Date.now)() - Date.parse(preview.at) > MAX_AGE) return null;
  try {
    const image = await deps.download(preview.image);
    return image && isWebp(image) ? { preview, image } : null;
  } catch {
    return null;
  }
}

/** Pictures for the projects on the laptops. A project that cannot have one is left out, and nothing here throws. */
export async function collectPictures(activity: Activity, plan: CapturePlan, deps: PreviewDeps): Promise<Picture[]> {
  const log = deps.log ?? (() => {});
  const extra = (deps.privateNames ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean);
  const names = [...plan.names, ...extra];
  const pictures: Picture[] = [];

  const collect = async (repo: string): Promise<void> => {
    const old = deps.published.find((preview) => preview.repo === repo);
    let retry = plan.reused;
    let reason = 'GitHub gave no answer';
    if (!plan.reused) {
      const urls = plan.sites.find((site) => site.repo === repo)?.urls ?? [];
      if (urls.length === 0) reason = 'no live site';
      for (const url of urls) {
        const outcome = await capture(repo, url, names, deps);
        if ('picture' in outcome) {
          pictures.push(outcome.picture);
          log(`Captured ${repo}`);
          return;
        }
        reason = outcome.failed;
        retry ||= outcome.retry;
        if (outcome.stop) {
          retry = false;
          break;
        }
      }
    }
    const kept = retry && !mentions(old?.site ?? '', names) ? await reuse(old, deps) : null;
    if (kept) pictures.push(kept);
    log(`${kept ? 'Kept the published picture of' : 'No picture of'} ${repo}: ${reason}`);
  };

  const queue = reposToShow(activity).values();
  const worker = async (): Promise<void> => {
    for (const repo of queue) await collect(repo);
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return pictures;
}
