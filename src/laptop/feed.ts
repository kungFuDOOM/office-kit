/**
 * The activity file: what it holds, how to read it and what may never end up in it.
 * Shared by the game and the scripts, which Node runs directly, so imports here need their file extension.
 */

import { CONFIG } from '../config/office.ts';

/** The GitHub account of the team, empty when there is none. */
export const OWNER = CONFIG.github.owner;
export const FEED_VERSION = 1;

export type PullState = 'open' | 'merged' | 'closed';

interface ItemBase {
  repo: string;
  title: string;
  url: string;
  /** ISO timestamp. */
  at: string;
}

export interface CommitItem extends ItemBase {
  type: 'commit';
}

export interface PullItem extends ItemBase {
  type: 'pr';
  number: number;
  state: PullState;
}

export type ActivityItem = CommitItem | PullItem;

/** A picture of the live site of a repo, published together with the activity file. */
export interface Preview {
  repo: string;
  /** Relative to the game, see previewPath. */
  image: string;
  /** The page in the picture. */
  site: string;
  /** When it was taken, as an ISO timestamp. */
  at: string;
}

export interface Activity {
  /** ISO timestamp. */
  generatedAt: string;
  /** Newest first. */
  items: ActivityItem[];
  /** At most one per repo. Empty when there are no pictures. */
  previews: Preview[];
}

const MAX_TITLE = 160;
const MAX_LINE = 2000;
const REPO_NAME = /^[\w.-]{1,100}$/;
const PULL_STATES: readonly unknown[] = ['open', 'merged', 'closed'];

const FOOTERS =
  /\b(?:co-authored|co-developed|signed-off|reviewed|acked|tested|reported|suggested|helped|requested|approved|made)-by\s*:.*$/i;
const EMAIL = /<?[^\s<>()[\]"'`,;:@]+@[^\s<>()[\]"'`,;:@]+\.[a-z]{2,}>?/gi;
/** Control characters, and invisible ones that can reorder or hide text. */
const INVISIBLE = /[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/gu;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The first line that says something, without email addresses or trailers such as Co-authored-by. */
export function cleanTitle(message: string): string {
  for (const raw of message.split(/\r?\n/)) {
    const line = raw
      .slice(0, MAX_LINE)
      .replace(INVISIBLE, ' ')
      .replace(FOOTERS, '')
      .replace(EMAIL, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    const chars = Array.from(line);
    return chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE - 3).join('').trimEnd()}...` : line;
  }
  return '';
}

/** Rebuilds the link when it is a commit or pull request page of that repo, and returns null for anything else. */
export function safeLink(value: unknown, repo: string): string | null {
  if (typeof value !== 'string' || !REPO_NAME.test(repo)) return null;
  const match = /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/(commit\/[0-9a-f]{7,64}|pull\/[1-9]\d{0,9})$/.exec(value);
  if (!match) return null;
  const [, owner = '', name = '', page = ''] = match;
  if (owner.toLowerCase() !== OWNER.toLowerCase() || name.toLowerCase() !== repo.toLowerCase()) return null;
  return `https://github.com/${OWNER}/${repo}/${page}`;
}

/** Repository pages can show email addresses, and none of these are ever the live site of a project. */
const GITHUB_HOST = /(?:^|\.)(?:github\.com|githubusercontent\.com|githubassets\.com|github\.dev)$/;

/** The address of a public web page without its query and hash, or null for anything that is not one. */
export function safeSite(value: unknown): string | null {
  if (typeof value !== 'string' || value.includes('@') || !URL.canParse(value)) return null;
  const { protocol, hostname, port, pathname } = new URL(value);
  // The last part of a public host name is never a number, which leaves out IP addresses too.
  if (protocol !== 'https:' || port || !/\.[a-z][a-z0-9-]*$/.test(hostname) || GITHUB_HOST.test(hostname)) return null;
  return `https://${hostname}${pathname}`;
}

/** Where the picture of a repo is published, relative to the game. */
export function previewPath(repo: string): string {
  return `previews/${repo}.webp`;
}

export function parsePreview(raw: unknown): Preview | null {
  if (!isObject(raw) || typeof raw.repo !== 'string' || !REPO_NAME.test(raw.repo)) return null;
  const { repo } = raw;
  const image = previewPath(repo);
  const site = safeSite(raw.site);
  const at = parseTime(raw.at);
  return raw.image === image && site && at ? { repo, image, site, at } : null;
}

function parsePreviews(raw: unknown): Preview[] {
  const previews = new Map<string, Preview>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const preview = parsePreview(item);
    if (preview) previews.set(preview.repo, preview);
  }
  return [...previews.values()];
}

function parseTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** Copies only the known fields, so nothing else can slip through. */
export function parseItem(raw: unknown): ActivityItem | null {
  if (!isObject(raw) || typeof raw.repo !== 'string' || typeof raw.title !== 'string') return null;
  const { repo } = raw;
  const title = cleanTitle(raw.title);
  const url = safeLink(raw.url, repo);
  const at = parseTime(raw.at);
  if (!title || !url || !at) return null;
  if (raw.type === 'commit') return url.includes('/commit/') ? { type: 'commit', repo, title, url, at } : null;
  if (raw.type !== 'pr' || !PULL_STATES.includes(raw.state)) return null;
  if (typeof raw.number !== 'number' || !url.endsWith(`/pull/${raw.number}`)) return null;
  return { type: 'pr', repo, number: raw.number, title, state: raw.state as PullState, url, at };
}

export function newestFirst(items: readonly ActivityItem[]): ActivityItem[] {
  return [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Null when the file is not usable. An empty feed counts as unusable, because it would be misleading. */
export function parseActivity(raw: unknown): Activity | null {
  if (!isObject(raw) || raw.version !== FEED_VERSION || !Array.isArray(raw.items)) return null;
  const generatedAt = parseTime(raw.generatedAt);
  const items = raw.items.map(parseItem).filter((item) => item !== null);
  return generatedAt && items.length > 0 ? { generatedAt, items: newestFirst(items), previews: parsePreviews(raw.previews) } : null;
}
