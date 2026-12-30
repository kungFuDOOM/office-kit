// Also used by scripts/previews.ts, which Node runs directly, so these need the file extension.
import { TEAM_REPOS, repoLaptop } from '../content/laptops.ts';
import type { Activity, ActivityItem, Preview } from './feed.ts';

const MAX_COMMITS = 40;
const MAX_PULLS = 20;
/** How many projects a coder can flip through. */
export const MAX_PROJECTS = 3;

export interface BotFeed {
  header: string;
  /** False when these come from the rest of the team, because the coworker has none of their own. */
  own: boolean;
  /** Newest first. Can be empty. */
  items: ActivityItem[];
  /** The repos with the latest commits, newest first and each one once. Can be empty. */
  projects: Project[];
}

export interface Project {
  repo: string;
  /** Title, link and time of the last commit. */
  title: string;
  url: string;
  at: string;
  preview: Preview | null;
}

function latestProjects(items: readonly ActivityItem[], previews: readonly Preview[]): Project[] {
  const projects = new Map<string, Project>();
  for (const { type, repo, title, url, at } of items) {
    if (type !== 'commit' || projects.has(repo)) continue;
    projects.set(repo, { repo, title, url, at, preview: previews.find((preview) => preview.repo === repo) ?? null });
    if (projects.size === MAX_PROJECTS) break;
  }
  return [...projects.values()];
}

/** Commits and pull requests are capped apart, so a busy week of commits cannot push out every pull request. */
function newest(items: readonly ActivityItem[]): ActivityItem[] {
  let commits = 0;
  let pulls = 0;
  return items.filter((item) => (item.type === 'pr' ? pulls++ < MAX_PULLS : commits++ < MAX_COMMITS));
}

/** Null for coworkers who do not work on repos. A coder without news shows the rest of the team, or nothing at all. */
export function feedFor(botId: string, activity: Activity): BotFeed | null {
  const config = repoLaptop(botId);
  if (!config) return null;
  const from = (repos: readonly string[]): ActivityItem[] => {
    const names = new Set(repos.map((repo) => repo.toLowerCase()));
    return activity.items.filter((item) => names.has(item.repo.toLowerCase()));
  };
  // The projects come from the whole list, or one busy repo could fill up the shorter one.
  const feed = (header: string, own: boolean, items: readonly ActivityItem[]): BotFeed => ({
    header,
    own,
    items: newest(items),
    projects: latestProjects(items, activity.previews),
  });
  const own = config.repos === 'all' ? activity.items : from(config.repos);
  return own.length > 0 ? feed(config.header, true, own) : feed(config.quiet, false, from(TEAM_REPOS));
}

const UNITS: readonly (readonly [seconds: number, name: string])[] = [
  [365 * 86400, 'year'],
  [30 * 86400, 'month'],
  [7 * 86400, 'week'],
  [86400, 'day'],
  [3600, 'hour'],
  [60, 'minute'],
];

export function timeAgo(at: string, now: number = Date.now()): string {
  const seconds = (now - Date.parse(at)) / 1000;
  for (const [size, name] of UNITS) {
    const count = Math.floor(seconds / size);
    if (count >= 1) return `${count} ${name}${count === 1 ? '' : 's'} ago`;
  }
  return 'just now';
}
