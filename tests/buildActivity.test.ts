import { describe, expect, it, vi } from 'vitest';
import { buildActivity, collectActivity, isPublicOwnRepo, listRepos, personalNames, serialize } from '../scripts/activity';
import { parseActivity } from '../src/laptop/feed';

const LIVE = 'https://example.test/activity.json';
const owner = { login: 'example-owner' };
const repo = (name: string, extra: object = {}) => ({ name, private: false, visibility: 'public', fork: false, owner, ...extra });
const person = { name: 'Sample Person', email: '123+samplelogin@users.noreply.github.com', date: '2026-12-01T10:00:00Z' };
let counter = 0;
const commit = (name: string, message: string, extra: object = {}) => ({
  html_url: `https://github.com/example-owner/${name}/commit/${(++counter).toString(16).padStart(40, '0')}`,
  author: { login: 'samplelogin' },
  commit: { message, author: person, committer: person },
  ...extra,
});
const pull = (name: string, number: number, title: string, extra: object = {}) => ({
  html_url: `https://github.com/example-owner/${name}/pull/${number}`,
  number, title, state: 'closed', body: 'secret body', user: { login: 'samplelogin' },
  created_at: '2026-12-01T00:00:00Z', closed_at: '2026-12-02T00:00:00Z', merged_at: null, ...extra,
});

type Answer = unknown[] | number | object;

/** Answers by path, 404 for anything else. Numbers are status codes. */
function fakeGithub(routes: Record<string, Answer | (() => Answer)>) {
  const fetchFn = vi.fn(async (input: string, _init?: RequestInit) => {
    const url = new URL(input);
    const page = url.searchParams.get('page');
    const route = routes[input] ?? routes[page && page !== '1' ? `${url.pathname}#${page}` : url.pathname];
    const answer = typeof route === 'function' ? (route as () => Answer)() : (route ?? 404);
    return typeof answer === 'number' ? new Response('{}', { status: answer }) : Response.json(answer);
  });
  const log = vi.fn();
  const deps = { fetchFn: fetchFn as unknown as typeof fetch, token: 'sample-token', log, wait: async () => {} };
  return { deps, fetchFn, log };
}

const LIST = '/users/example-owner/repos';
const commits = (name: string) => `/repos/example-owner/${name}/commits`;
const pulls = (name: string) => `/repos/example-owner/${name}/pulls`;

describe('repo list', () => {
  it('only accepts public repos of the account', () => {
    expect(isPublicOwnRepo(repo('a'))).toBe(true);
    expect(isPublicOwnRepo(repo('a', { visibility: undefined }))).toBe(true);
    expect(isPublicOwnRepo(repo('a', { private: true }))).toBe(false);
    expect(isPublicOwnRepo(repo('a', { private: undefined }))).toBe(false);
    expect(isPublicOwnRepo(repo('a', { visibility: 'internal' }))).toBe(false);
    expect(isPublicOwnRepo(repo('a', { owner: { login: 'someone' } }))).toBe(false);
    expect(isPublicOwnRepo(repo('a', { owner: null }))).toBe(false);
    expect(isPublicOwnRepo(repo('a', { fork: true }))).toBe(false);
  });

  it('reads every page', async () => {
    const { deps } = fakeGithub({
      [LIST]: Array.from({ length: 100 }, (_, i) => repo(`repo-${i}`)),
      [`${LIST}#2`]: [repo('last'), repo('hidden', { private: true })],
    });
    const names = (await listRepos(deps)).map((site) => site.repo);
    expect(names).toHaveLength(101);
    expect(names).toContain('last');
  });
});

describe('live sites', () => {
  const sites = async (extra: object) => (await listRepos(fakeGithub({ [LIST]: [repo('game', extra)] }).deps))[0]?.urls;
  const pages = 'https://example-owner.github.io/game/';

  it('knows the homepage first and the Pages address second', async () => {
    expect(await sites({})).toEqual([]);
    expect(await sites({ has_pages: true })).toEqual([pages]);
    expect(await sites({ has_pages: true, homepage: pages })).toEqual([pages]);
    expect(await sites({ has_pages: true, homepage: 'http://game.example' })).toEqual(['https://game.example/', pages]);
    expect(await sites({ homepage: 'game.example/play?key=1#x' })).toEqual(['https://game.example/play']);
  });

  it.each(['https://github.com/example-owner/game', 'https://gist.github.com/x', 'javascript:alert(1)', 'https://localhost/',
    'https://127.0.0.1/', 'https://me:pass@game.example/', 'ftp://game.example', ' '])('ignores %j as a homepage', async (homepage) => {
    expect(await sites({ homepage })).toEqual([]);
  });

  it('leaves out an address with a personal name in it', async () => {
    const { deps } = fakeGithub({
      [LIST]: [repo('game', { homepage: 'https://game-samplelogin.example', has_pages: true })],
      [commits('game')]: [commit('game', 'Start')],
      [pulls('game')]: [],
    });
    expect((await collectActivity(deps)).plan.sites).toEqual([{ repo: 'game', urls: [pages] }]);
  });
});

describe('collecting activity', () => {
  it('never asks about private repos and keeps nothing personal', async () => {
    const { deps, fetchFn, log } = fakeGithub({
      [LIST]: [repo('office'), repo('vault', { private: true, visibility: 'private' }), repo('empty')],
      [commits('office')]: [
        commit('office', 'Add a lamp\n\nCo-authored-by: Sample Person <sample@example.com>'),
        commit('office', 'Mail boss@example.com about it'),
        commit('office', 'Merge pull request #4 from other-login/branch'),
        commit('office', 'Move samplelogin config'),
        commit('office', 'Ask Sample Person first'),
      ],
      [pulls('office')]: [
        pull('office', 1, 'Lamp', { merged_at: '2026-12-03T00:00:00Z' }),
        pull('office', 2, 'Open one', { state: 'open', closed_at: null }),
        pull('office', 3, 'Never mind'),
      ],
      [commits('empty')]: 409,
      [pulls('empty')]: [],
    });
    const { activity, plan } = await collectActivity(deps);
    expect(activity.items.map((item) => [item.title, item.type === 'pr' ? item.state : 'commit'])).toEqual([
      ['Lamp', 'merged'],
      ['Never mind', 'closed'],
      ['Add a lamp', 'commit'],
      ['Mail about it', 'commit'],
      ['Open one', 'open'],
    ]);
    const output = serialize(activity);
    expect(output).not.toMatch(/sample|example\.com|noreply|secret|other-login|author|email/i);
    expect(parseActivity(JSON.parse(output))).toEqual(activity);
    expect(plan).toMatchObject({ reused: false, sites: [{ repo: 'office' }, { repo: 'empty' }] });
    expect(plan.names).toContain('samplelogin');
    expect(fetchFn.mock.calls.some(([url]) => url.includes('vault'))).toBe(false);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/sample|vault/);
  });

  it('does not mistake account, repo or everyday names for personal ones', () => {
    const raw = [
      { author: { login: 'example-owner' }, commit: { author: { name: 'Lamp', email: 'noreply@example.com' } } },
      { user: { login: 'neon' }, author: { login: 'helper[bot]' }, commit: { author: { email: '9+some-one@example.com' } } },
    ];
    expect([...personalNames(raw, ['example-owner', 'widget-app'])]).toEqual(['some-one']);
  });

  it('keeps enough of every repo, however busy the others are', async () => {
    const { deps } = fakeGithub({
      [LIST]: [repo('busy'), repo('slow')],
      [commits('busy')]: Array.from({ length: 50 }, (_, i) => commit('busy', `Busy ${i}`)),
      [pulls('busy')]: [],
      [commits('slow')]: [commit('slow', 'Old but gold', { commit: { message: 'Old but gold', committer: { date: '2020-01-01T00:00:00Z' } } })],
      [pulls('slow')]: [],
    });
    const { items } = (await collectActivity(deps)).activity;
    expect(items.filter((item) => item.repo === 'busy').length).toBe(20);
    expect(items.at(-1)).toMatchObject({ repo: 'slow', title: 'Old but gold' });
  });

  it('tries again after a hiccup and skips a repo that keeps failing', async () => {
    let tries = 0;
    const { deps, log } = fakeGithub({
      [LIST]: [repo('office'), repo('broken')],
      [commits('office')]: () => (++tries < 3 ? 502 : [commit('office', 'Works now')]),
      [pulls('office')]: [],
      [commits('broken')]: 404,
    });
    expect((await collectActivity(deps)).activity.items.map((item) => item.title)).toEqual(['Works now']);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Skipped broken'));
  });
});

describe('when collecting fails', () => {
  const previous = {
    version: 1,
    generatedAt: '2026-12-01T00:00:00.000Z',
    items: [{ type: 'pr', repo: 'office', number: 9, title: 'From before', state: 'open', url: 'https://github.com/example-owner/office/pull/9', at: '2026-11-30T00:00:00.000Z' }],
    previews: [{ repo: 'office', image: 'previews/office.webp', site: 'https://example-owner.github.io/office/', at: '2026-12-01T00:00:00.000Z' }],
  };

  it.each([
    ['the rate limit is used up', { [LIST]: 403 }],
    ['the rate limit runs out halfway', { [LIST]: [repo('a'), repo('b'), repo('c')], [commits('a')]: [commit('a', 'x')], [pulls('a')]: [], [commits('b')]: 429 }],
    ['the repo list is empty', { [LIST]: [] }],
    ['there is no activity at all', { [LIST]: [repo('a')], [commits('a')]: 409, [pulls('a')]: [] }],
    ['most repos fail', { [LIST]: [repo('a'), repo('b'), repo('c')], [commits('a')]: [commit('a', 'x')], [pulls('a')]: [] }],
  ])('reuses the published file when %s', async (_, routes) => {
    const { deps, fetchFn } = fakeGithub({ ...routes, [LIVE]: previous });
    const { activity, plan } = (await buildActivity(LIVE, deps))!;
    expect(activity.generatedAt).toBe(previous.generatedAt);
    expect(activity.items[0]?.title).toBe('From before');
    // Those pictures are not part of this build until somebody downloads them.
    expect(activity.previews).toEqual([]);
    expect(plan).toEqual({ reused: true, sites: [], names: [] });
    // The token is for GitHub only.
    const live = fetchFn.mock.calls.find(([url]) => url === LIVE);
    expect(JSON.stringify(live)).not.toContain('sample-token');
  });

  it.each([
    ['missing', 404],
    ['broken', { version: 1, items: [] }],
  ])('gives up without a file when the published one is %s', async (_, live) => {
    const { deps, log } = fakeGithub({ [LIST]: 500, [LIVE]: live });
    expect(await buildActivity(LIVE, deps)).toBeNull();
    expect(JSON.stringify(log.mock.calls)).not.toContain('sample-token');
  });
});
