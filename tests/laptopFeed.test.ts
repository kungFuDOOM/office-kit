import { describe, expect, it, vi } from 'vitest';
import { TEAM_REPOS, REPO_LAPTOPS, repoLaptop } from '../src/content/laptops';
import { STAFF_ORDER } from '../src/content/staff';
import { feedFor, timeAgo } from '../src/laptop/botFeed';
import { cleanTitle, parseActivity, safeLink, safeSite, type Activity } from '../src/laptop/feed';
import { createActivityLoader } from '../src/laptop/load';

const link = (repo: string, page: string): string => `https://github.com/example-owner/${repo}/${page}`;
const commit = (repo: string, title: string, at = '2026-12-01T10:00:00Z', sha = 'abc1234') => ({
  type: 'commit', repo, title, url: link(repo, `commit/${sha}`), at,
});
const pull = (repo: string, number: number, title: string, at = '2026-12-02T10:00:00Z') => ({
  type: 'pr', repo, number, title, state: 'merged', url: link(repo, `pull/${number}`), at,
});
const file = (items: unknown[]) => ({ version: 1, generatedAt: '2026-12-03T00:00:00Z', items });
const parsed = (items: unknown[]): Activity => {
  const activity = parseActivity(file(items));
  if (!activity) throw new Error('not a usable file');
  return activity;
};

describe('cleanTitle', () => {
  it('keeps the first line that says something', () => {
    expect(cleanTitle('Fix the door\n\nIt was stuck.')).toBe('Fix the door');
    expect(cleanTitle('\n  \r\n---\r\n  Add   a lamp \r\n')).toBe('Add a lamp');
    expect(cleanTitle('')).toBe('');
  });

  it('removes email addresses and trailers', () => {
    expect(cleanTitle('Thanks <some.one+x@mail.example.com> for the fix')).toBe('Thanks for the fix');
    expect(cleanTitle('Co-authored-by: Some One <some@example.com>\nReal title')).toBe('Real title');
    expect(cleanTitle('Fix it Signed-off-by: Some One')).toBe('Fix it');
    expect(cleanTitle('co-authored-BY: Some One <some@example.com>')).toBe('');
    expect(cleanTitle('Bump thing@1.2.3 and tag @ada')).toBe('Bump thing@1.2.3 and tag @ada');
  });

  it('removes characters that hide or reorder text, and shortens long lines', () => {
    expect(cleanTitle('safe\u202etxt\u0007 here')).toBe('safe txt here');
    const long = cleanTitle('word '.repeat(100));
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith('...')).toBe(true);
  });
});

describe('safeLink', () => {
  it('accepts commit and pull request pages of the right repo', () => {
    expect(safeLink(link('office', 'pull/12'), 'office')).toBe(link('office', 'pull/12'));
    expect(safeLink('https://github.com/Example-Owner/office/commit/abc1234', 'office')).toBe(link('office', 'commit/abc1234'));
  });

  it.each([
    'javascript:alert(1)',
    'http://github.com/example-owner/office/pull/1',
    'https://github.com.evil.example/example-owner/office/pull/1',
    'https://evil.example/https://github.com/example-owner/office/pull/1',
    'https://github.com@evil.example/example-owner/office/pull/1',
    'https://github.com/someone/office/pull/1',
    'https://github.com/example-owner/other/pull/1',
    'https://github.com/example-owner/office/pull/1?next=evil',
    'https://github.com/example-owner/office/settings',
    'https://github.com/example-owner/office/pull/1\n',
    42,
    null,
  ])('rejects %j', (value) => {
    expect(safeLink(value, 'office')).toBeNull();
  });
});

describe('parseActivity', () => {
  it('sorts newest first and keeps only known fields', () => {
    const activity = parsed([
      { ...commit('office', 'Old one'), author: 'Some One', email: 'some@example.com' },
      pull('office', 3, 'New one'),
    ]);
    expect(activity.items.map((item) => item.title)).toEqual(['New one', 'Old one']);
    expect(Object.keys(activity.items[1]!).sort()).toEqual(['at', 'repo', 'title', 'type', 'url']);
    expect(Object.keys(activity.items[0]!).sort()).toEqual(['at', 'number', 'repo', 'state', 'title', 'type', 'url']);
  });

  it('drops broken items and keeps the rest', () => {
    const good = commit('office', 'Good');
    const activity = parsed([
      null, 'text', { ...good, at: 'soon' }, { ...good, url: 'javascript:alert(1)' }, { ...good, title: ' ' },
      { ...good, type: 'issue' }, { ...pull('office', 4, 'Wrong number'), number: 5 },
      { ...pull('office', 4, 'Wrong state'), state: 'draft' }, { ...pull('office', 4, 'x'), type: 'commit' }, good,
    ]);
    expect(activity.items).toHaveLength(1);
  });

  it.each([
    ['nothing', null],
    ['a list', []],
    ['another version', { ...file([commit('office', 'x')]), version: 2 }],
    ['no date', { version: 1, items: [commit('office', 'x')] }],
    ['no items', file([])],
    ['only broken items', file([{}])],
  ])('is null for %s', (_, raw) => {
    expect(parseActivity(raw)).toBeNull();
  });
});

describe('previews in the file', () => {
  const preview = (repo: string, extra: object = {}) => ({
    repo, image: `previews/${repo}.webp`, site: `https://${repo}.example/`, at: '2026-12-02T00:00:00.000Z', ...extra,
  });
  const read = (previews: unknown) => parseActivity({ ...file([commit('office', 'x')]), previews })?.previews;

  it('is an empty list for files without them', () => {
    expect(read(undefined)).toEqual([]);
    expect(read('text')).toEqual([]);
  });

  it('keeps known fields only, and one per repo', () => {
    expect(read([{ ...preview('office'), by: 'Some One' }, preview('drive'), preview('office')])).toEqual([preview('office'), preview('drive')]);
  });

  it.each([
    { image: 'https://evil.example/x.webp' }, { image: '/previews/office.webp' }, { image: 'previews/../office.webp' },
    { image: 'previews/drive.webp' }, { site: 'javascript:alert(1)' }, { site: 'https://github.com/example-owner/office' },
    { at: 'soon' }, { repo: '../office' },
  ])('drops a preview with %j', (extra) => {
    expect(read([preview('office', extra)])).toEqual([]);
  });

  it('strips everything after the path of a site', () => {
    expect(safeSite('https://game.example/play/?token=1#a')).toBe('https://game.example/play/');
    expect(safeSite('https://game.example:8080/')).toBeNull();
  });
});

describe('latest projects', () => {
  const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T00:00:00Z`;

  it('lists the last repos with commits once, with the last commit and the picture', () => {
    const activity = parseActivity({
      ...file([
        pull('remy', 1, 'Only a pull', day(20)), commit('office', 'Newest', day(19)), commit('office', 'Older', day(18)),
        commit('drive', 'Drive on', day(17)), commit('juno', 'Not mine', day(16)), commit('remy', 'Honk', day(15)),
        commit('side-project', 'Too old', day(14)),
      ]),
      previews: [{ repo: 'drive', image: 'previews/drive.webp', site: 'https://drive.example/', at: day(17) }],
    })!;
    const projects = feedFor('byte', activity)!.projects;
    expect(projects.map(({ repo, title }) => [repo, title])).toEqual([['office', 'Newest'], ['drive', 'Drive on'], ['remy', 'Honk']]);
    expect(projects.map(({ preview }) => preview?.image ?? null)).toEqual([null, 'previews/drive.webp', null]);
    expect(feedFor('ada', activity)!.projects.map(({ repo }) => repo)).toEqual(['office', 'drive', 'juno']);
  });

  it('finds them behind a repo that fills up the list', () => {
    const busy = Array.from({ length: 60 }, (_, i) => commit('office', `Commit ${i}`, day(20)));
    const { projects } = feedFor('ada', parsed([...busy, commit('drive', 'Quiet one', day(2))]))!;
    expect(projects.map(({ repo }) => repo)).toEqual(['office', 'drive']);
  });

  it('shows the projects of others when a coder has none', () => {
    expect(feedFor('nova', parsed([commit('office', 'x')]))!.projects.map(({ repo }) => repo)).toEqual(['office']);
  });
});

describe('bot mapping', () => {
  const CODERS = ['ada', 'byte', 'nova'];
  const OTHERS = STAFF_ORDER.filter((id) => !CODERS.includes(id));
  const PROGRAMMING = [
    'widget-app', 'office', 'side-project', 'drive', 'remy', 'maze-runner', 'tower-climb', 'HoopToss',
  ];
  const ART = [
    'color-study', 'juno', 'paper-birds', 'line-art', 'pixel-galaxy',
    'shot-sim', 'art-portal',
  ];
  const lists = [{ id: 'byte', repos: PROGRAMMING }, { id: 'nova', repos: ART }];
  const work = (repos: readonly string[]) =>
    repos.flatMap((repo) => [commit(repo, `Work on ${repo}`), pull(repo, 1, `Merge ${repo}`)]);
  const everything = parsed(work([...PROGRAMMING, ...ART, 'not-a-game']));
  const reposIn = (id: string, activity = everything) =>
    [...new Set(feedFor(id, activity)?.items.map((item) => item.repo))].sort();

  it('gives a repo feed to the three coders and to nobody else', () => {
    expect(Object.keys(REPO_LAPTOPS).sort()).toEqual([...CODERS].sort());
    expect(STAFF_ORDER.filter((id) => feedFor(id, everything) !== null).sort()).toEqual([...CODERS].sort());
    expect(OTHERS).toHaveLength(27);
    for (const id of [...OTHERS, 'newbie', 'constructor', '__proto__', '']) {
      expect(repoLaptop(id)).toBeNull();
      expect(feedFor(id, everything)).toBeNull();
    }
    expect(JSON.stringify(REPO_LAPTOPS)).not.toMatch(/[\u2012-\u2015]/);
  });

  it('shows the boss every public repo', () => {
    expect(reposIn('ada')).toEqual([...PROGRAMMING, ...ART, 'not-a-game'].sort());
  });

  it.each(lists)('shows $id their own games only', ({ id, repos }) => {
    expect(feedFor(id, everything)).toMatchObject({ own: true, header: REPO_LAPTOPS[id]!.header });
    expect(reposIn(id)).toEqual([...repos].sort());
  });

  it('gives no game to two coders', () => {
    expect([...TEAM_REPOS].sort()).toEqual([...PROGRAMMING, ...ART].sort());
    expect(new Set(TEAM_REPOS).size).toBe(TEAM_REPOS.length);
  });

  it.each([
    { id: 'byte', others: ART },
    { id: 'nova', others: PROGRAMMING },
  ])('falls back to the other games for $id, and never to anything else', ({ id, others }) => {
    const quiet = parsed(work([...others, 'not-a-game']));
    expect(feedFor(id, quiet)).toMatchObject({ own: false, header: REPO_LAPTOPS[id]!.quiet });
    expect(reposIn(id, quiet)).toEqual([...others].sort());
    expect(feedFor(id, parsed(work(['not-a-game'])))).toMatchObject({ own: false, items: [] });
  });

  it('never lets commits push out pull requests', () => {
    const busy = Array.from({ length: 100 }, (_, i) => commit('office', `Commit ${i}`, '2026-12-20T00:00:00Z'));
    const items = feedFor('ada', parsed([...busy, pull('office', 1, 'Older pull')]))?.items ?? [];
    expect(items.some((item) => item.type === 'pr')).toBe(true);
    expect(items.length).toBeLessThan(100);
  });
});

describe('timeAgo', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  it.each([
    ['2026-12-27T12:05:00Z', 'just now'],
    ['2026-12-27T11:59:30Z', 'just now'],
    ['2026-12-27T11:59:00Z', '1 minute ago'],
    ['2026-12-27T09:00:00Z', '3 hours ago'],
    ['2026-12-25T12:00:00Z', '2 days ago'],
    ['2026-12-10T12:00:00Z', '2 weeks ago'],
    ['2026-10-09T12:00:00Z', '2 months ago'],
    ['2025-12-01T12:00:00Z', '1 year ago'],
  ])('%s is %s', (at, expected) => {
    expect(timeAgo(at, now)).toBe(expected);
  });
});

describe('activity loader', () => {
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const good = file([commit('office', 'Hello')]);

  it('reads the file next to the game, once per few minutes', async () => {
    let now = 0;
    const fetchFn = vi.fn(async (_url: unknown) => answer(good));
    const load = createActivityLoader(fetchFn as unknown as typeof fetch, () => now);
    const [first, second] = await Promise.all([load(), load()]);
    expect(first?.items).toHaveLength(1);
    expect(second).toBe(first);
    await load();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${import.meta.env.BASE_URL}activity.json`);
    now += 60 * 60 * 1000;
    await load();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a missing file', async () => answer({}, 404)],
    ['a web page', async () => new Response('<!doctype html>')],
    ['a broken file', async () => answer({ version: 1 })],
    ['no connection', async () => Promise.reject(new TypeError('offline'))],
  ])('gives null for %s and tries again', async (_, respond) => {
    const fetchFn = vi.fn<() => Promise<Response>>(respond);
    const load = createActivityLoader(fetchFn as unknown as typeof fetch);
    expect(await load()).toBeNull();
    fetchFn.mockImplementation(async () => answer(good));
    expect((await load())?.items).toHaveLength(1);
  });

  it('keeps what it had when a refresh fails', async () => {
    let now = 0;
    const fetchFn = vi.fn(async () => answer(good));
    const load = createActivityLoader(fetchFn as unknown as typeof fetch, () => now);
    await load();
    now += 60 * 60 * 1000;
    fetchFn.mockImplementation(async () => answer({}, 500));
    expect((await load())?.items).toHaveLength(1);
  });
});
