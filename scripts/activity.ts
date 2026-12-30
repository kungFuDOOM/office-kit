import {
  cleanTitle,
  FEED_VERSION,
  newestFirst,
  OWNER,
  parseActivity,
  parseItem,
  safeSite,
  type Activity,
  type ActivityItem,
} from '../src/laptop/feed.ts';

const API = 'https://api.github.com';
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
/** More than what is kept, because some of it gets filtered out. */
const FETCH_COMMITS = 50;
const FETCH_PULLS = 30;
const KEEP_COMMITS = 20;
const KEEP_PULLS = 12;
const TIMEOUT = 20_000;
const ATTEMPTS = 3;
/** Repos asked about at the same time. */
const PARALLEL = 4;

type Raw = Record<string, unknown>;

export interface FeedDeps {
  fetchFn: typeof fetch;
  token?: string | undefined;
  log?: (message: string) => void;
  now?: () => Date;
  wait?: (ms: number) => Promise<void>;
}

/** Nothing else will work either: the rate limit is used up, or the token was refused. */
class BlockedError extends Error {}

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const field = (v: unknown, key: string): unknown => (isObject(v) ? v[key] : undefined);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A list from the API. An empty repo answers 409 and counts as an empty list. */
async function getList(path: string, deps: FeedDeps): Promise<Raw[]> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'office-activity',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (deps.token) headers.Authorization = `Bearer ${deps.token}`;
  for (let attempt = 1; ; attempt++) {
    let status = 0;
    try {
      const response = await deps.fetchFn(API + path, { headers, signal: AbortSignal.timeout(TIMEOUT) });
      status = response.status;
      if (response.ok) {
        const body: unknown = await response.json();
        if (!Array.isArray(body)) throw new Error('unexpected answer');
        return body.filter(isObject);
      }
    } catch {
      // Network trouble or a cut off answer, worth another try.
      status = 0;
    }
    if (status === 409) return [];
    if (status === 401 || status === 403 || status === 429) throw new BlockedError(`GitHub answered ${status}`);
    const temporary = status === 0 || status >= 500;
    if (!temporary || attempt >= ATTEMPTS) throw new Error(status ? `GitHub answered ${status}` : 'no usable answer');
    await (deps.wait ?? sleep)(1000 * attempt);
  }
}

/** Only repos that say they are public, belong to the account itself and are not copies of someone else's. */
export function isPublicOwnRepo(repo: Raw): boolean {
  return (
    repo.private === false &&
    (repo.visibility === undefined || repo.visibility === 'public') &&
    text(field(repo.owner, 'login')).toLowerCase() === OWNER.toLowerCase() &&
    repo.fork !== true &&
    text(repo.name) !== ''
  );
}

/** A public repo and where it may be live, best address first. */
export interface RepoSite {
  repo: string;
  urls: string[];
}

/** What scripts/build-previews.ts needs to know. Never published, because of the names. */
export interface CapturePlan {
  /** True when GitHub gave no answer, so the published activity was used again. */
  reused: boolean;
  /** Public repos only. */
  sites: RepoSite[];
  /** See personalNames. A page that shows one of these gets no picture. */
  names: string[];
}

export interface Collected {
  activity: Activity;
  plan: CapturePlan;
}

/** The homepage the repo names itself, then its GitHub Pages address. */
function siteUrls(repo: Raw): string[] {
  const homepage = text(repo.homepage).trim().replace(/^(?:http:\/\/|(?!https?:))/i, 'https://');
  const pages = repo.has_pages === true ? `https://${OWNER.toLowerCase()}.github.io/${text(repo.name)}/` : '';
  return [...new Set([homepage, pages].map(safeSite).filter((url) => url !== null))];
}

export async function listRepos(deps: FeedDeps): Promise<RepoSite[]> {
  if (!OWNER) throw new Error('there is no github.owner in office.config.json');
  const found = new Map<string, RepoSite>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const repos = await getList(`/users/${OWNER}/repos?type=owner&sort=pushed&per_page=${PAGE_SIZE}&page=${page}`, deps);
    for (const repo of repos.filter(isPublicOwnRepo)) {
      const name = text(repo.name);
      found.set(name, { repo: name, urls: siteUrls(repo) });
    }
    if (repos.length < PAGE_SIZE) break;
  }
  return [...found.values()];
}

/** Words that show up in addresses and account names without pointing at a person. */
const GENERIC = /^(?:no-?reply|github|web-flow|actions?|admin|hello|support|contact|email|users?|agent)$/;
const MIN_NAME = 5;

/**
 * Account names, full names and address names of everyone who touched the raw data. They are only used to drop
 * items that mention them, and are never logged or written.
 */
export function personalNames(raw: readonly Raw[], publicNames: readonly string[]): Set<string> {
  const known = publicNames.map((name) => name.toLowerCase());
  const names = new Set<string>();
  const add = (value: string): void => {
    const name = value.trim().toLowerCase();
    if (name.length < MIN_NAME || name.endsWith('[bot]') || GENERIC.test(name)) return;
    // The account and repo names are in every link.
    if (!known.some((other) => other.includes(name))) names.add(name);
  };
  for (const item of raw) {
    const git = item.commit;
    for (const account of [item.author, item.committer, item.user, field(item.head, 'user')]) {
      add(text(field(account, 'login')));
    }
    for (const person of [field(git, 'author'), field(git, 'committer')]) {
      add(text(field(person, 'email')).replace(/@.*$/, '').replace(/^\d+\+/, ''));
      // A single plain word is too common to search for.
      const name = text(field(person, 'name'));
      if (/[\s\d]/.test(name.trim())) add(name);
    }
  }
  return names;
}

/** Whether the text contains one of these lowercase names. */
export function mentions(content: string, names: readonly string[]): boolean {
  const lower = content.toLowerCase();
  return names.some((name) => lower.includes(name));
}

/** Merges say nothing about the work, and carry the account name of whoever owns the branch. */
const MERGE = /^merge (?:pull request|(?:remote-tracking )?branch(?:es)?|commit|tag)\b/i;

function commitItem(repo: string, raw: Raw): ActivityItem | null {
  const title = cleanTitle(text(field(raw.commit, 'message')));
  if (MERGE.test(title)) return null;
  const at = field(field(raw.commit, 'committer'), 'date') ?? field(field(raw.commit, 'author'), 'date');
  return parseItem({ type: 'commit', repo, title, url: raw.html_url, at });
}

function pullItem(repo: string, raw: Raw): ActivityItem | null {
  const merged = text(raw.merged_at);
  return parseItem({
    type: 'pr',
    repo,
    number: raw.number,
    title: text(raw.title),
    state: merged ? 'merged' : raw.state === 'open' ? 'open' : 'closed',
    url: raw.html_url,
    at: merged || raw.closed_at || raw.created_at,
  });
}

/** Asks GitHub for the recent work in every public repo. Throws rather than return something misleading. */
export async function collectActivity(deps: FeedDeps): Promise<Collected> {
  const log = deps.log ?? (() => {});
  const sites = await listRepos(deps);
  const repos = sites.map((site) => site.repo);
  if (repos.length === 0) throw new Error('no public repos found');

  const raw: Raw[] = [];
  const found: ActivityItem[][] = [];
  let failed = 0;
  const collect = async (repo: string): Promise<void> => {
    try {
      const [commits, pulls] = await Promise.all([
        getList(`/repos/${OWNER}/${repo}/commits?per_page=${FETCH_COMMITS}`, deps),
        getList(`/repos/${OWNER}/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=${FETCH_PULLS}`, deps),
      ]);
      raw.push(...commits, ...pulls);
      found.push(commits.map((item) => commitItem(repo, item)).filter((item) => item !== null));
      found.push(pulls.map((item) => pullItem(repo, item)).filter((item) => item !== null));
    } catch (error) {
      if (error instanceof BlockedError) throw error;
      failed += 1;
      log(`Skipped ${repo}: ${error instanceof Error ? error.message : 'failed'}`);
    }
  };
  const queue = repos.values();
  const worker = async (): Promise<void> => {
    for (const repo of queue) await collect(repo);
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (failed * 2 > repos.length) throw new Error(`${failed} of ${repos.length} repos failed`);

  // One list for all repos, since a name from one can be mentioned in another.
  const names = [...personalNames(raw, [OWNER, ...repos])];
  const isClean = (item: ActivityItem): boolean => !mentions(`${item.title} ${item.url}`, names);
  const items = found.flatMap((list) =>
    newestFirst(list.filter(isClean)).slice(0, list[0]?.type === 'pr' ? KEEP_PULLS : KEEP_COMMITS),
  );
  if (items.length === 0) throw new Error('no activity found');
  log(`Collected ${items.length} items from ${repos.length - failed} of ${repos.length} public repos`);
  return {
    activity: { generatedAt: (deps.now?.() ?? new Date()).toISOString(), items: newestFirst(items), previews: [] },
    plan: {
      reused: false,
      sites: sites.map(({ repo, urls }) => ({ repo, urls: urls.filter((url) => !mentions(url, names)) })),
      names,
    },
  };
}

/** The file that is on the live site right now, checked like any other. */
export async function previousActivity(url: string, deps: FeedDeps): Promise<Activity | null> {
  if (!url) return null;
  try {
    const response = await deps.fetchFn(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) });
    return response.ok ? parseActivity(await response.json()) : null;
  } catch {
    return null;
  }
}

/**
 * Fresh activity, or else the last published one, or else null. It never has previews: the pictures of the
 * published one are not part of this build. scripts/build-previews.ts adds previews along with their files.
 */
export async function buildActivity(liveUrl: string, deps: FeedDeps): Promise<Collected | null> {
  const log = deps.log ?? (() => {});
  try {
    return await collectActivity(deps);
  } catch (error) {
    log(`Could not collect activity: ${error instanceof Error ? error.message : 'failed'}`);
  }
  const previous = await previousActivity(liveUrl, deps);
  log(previous ? `Reusing the published activity from ${previous.generatedAt}` : 'No published activity to reuse');
  return previous && { activity: { ...previous, previews: [] }, plan: { reused: true, sites: [], names: [] } };
}

export function serialize(activity: Activity): string {
  return `${JSON.stringify({ version: FEED_VERSION, ...activity })}\n`;
}
