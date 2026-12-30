import { describe, expect, it, vi } from 'vitest';
import type { CapturePlan } from '../scripts/activity';
import { collectPictures, findPrivate, isWebp, reposToShow, type PreviewDeps, type Shot } from '../scripts/previews';
import { parseActivity, type Preview } from '../src/laptop/feed';

const NOW = Date.parse('2026-12-20T00:00:00Z');
const activityOf = (...repos: string[]) =>
  parseActivity({
    version: 1,
    generatedAt: '2026-12-20T00:00:00Z',
    items: repos.map((repo, i) => ({
      type: 'commit', repo, title: 'x', url: `https://github.com/example-owner/${repo}/commit/abc1234`,
      at: new Date(NOW - i * 60_000).toISOString(),
    })),
  })!;
const pagesUrl = (repo: string) => `https://example-owner.github.io/${repo}/`;
const planOf = (repos: string[], extra: Partial<CapturePlan> = {}): CapturePlan => ({
  reused: false, sites: repos.map((repo) => ({ repo, urls: [pagesUrl(repo)] })), names: ['samplelogin'], ...extra,
});
const webp = (mark = 1) => new Uint8Array([...Buffer.from('RIFF0000WEBPVP8 '), mark]);
const shot = (url: string, extra: Partial<Shot> = {}): Shot => ({ status: 200, url, texts: ['Press start'], image: webp(), ...extra });
const old = (repo: string, at = '2026-12-19T00:00:00.000Z'): Preview => ({
  repo, image: `previews/${repo}.webp`, site: pagesUrl(repo), at,
});

function setup(extra: Partial<PreviewDeps> = {}) {
  const take = vi.fn(async (url: string) => shot(url));
  const download = vi.fn(async (_path: string): Promise<Uint8Array | null> => webp(2));
  const log = vi.fn();
  const deps = { take, download, log, published: [], now: () => NOW, ...extra };
  return { take, download, log, deps, logged: () => JSON.stringify(log.mock.calls) };
}

describe('what gets a picture', () => {
  it('is every project on a laptop, once', async () => {
    // On two laptops each, apart from the last one, which is too old for any of them.
    const activity = activityOf('office', 'juno', 'drive', 'remy', 'art-portal', 'paper-birds', 'side-project');
    const repos = ['office', 'juno', 'drive', 'remy', 'art-portal', 'paper-birds'];
    expect(reposToShow(activity).sort()).toEqual([...repos].sort());
    const { deps, take } = setup();
    const pictures = await collectPictures(activity, planOf(repos), deps);
    expect(take.mock.calls.map(([url]) => url).sort()).toEqual(repos.map(pagesUrl).sort());
    expect(pictures).toHaveLength(repos.length);
    expect(pictures.find(({ preview }) => preview.repo === 'juno')?.preview).toEqual(old('juno', new Date(NOW).toISOString()));
  });

  it('never opens a repo that is not in the list of public ones', async () => {
    const { deps, take } = setup({ published: [old('office')] });
    expect(await collectPictures(activityOf('office'), planOf([]), deps)).toEqual([]);
    expect(take).not.toHaveBeenCalled();
  });

  it('follows a Pages address to its own domain and nothing else', async () => {
    const plan = (url: string) => planOf([], { sites: [{ repo: 'office', urls: [url] }] });
    const land = async (from: string, to: string) => {
      const { deps } = setup({ take: async () => shot(to) });
      return (await collectPictures(activityOf('office'), plan(from), deps))[0]?.preview.site ?? null;
    };
    expect(await land(pagesUrl('office'), 'https://game.example/?a=b')).toBe('https://game.example/');
    expect(await land(pagesUrl('office'), 'https://github.com/example-owner/office')).toBeNull();
    expect(await land('https://game.example/', 'https://www.game.example/')).toBe('https://www.game.example/');
    expect(await land('https://game.example/', 'https://login.example/')).toBeNull();
  });

  it('tries the next address when the first one is gone', async () => {
    const { deps } = setup({ take: async (url) => shot(url, url.includes('gone') ? { status: 404 } : {}) });
    const plan = planOf([], { sites: [{ repo: 'office', urls: ['https://gone.example/', pagesUrl('office')] }] });
    expect((await collectPictures(activityOf('office'), plan, deps))[0]?.preview.site).toBe(pagesUrl('office'));
  });
});

describe('privacy', () => {
  it.each([
    ['an email address', 'Write to some.one@mail.example.com now'],
    ['an email address', 'some.one [at] example dot com'],
    ['an email address', 'some\u200bone@exam\u200bple.com'],
    ['a phone number', 'Call (555) 123-4567'],
    ['a phone number', '+1 555 123 4567'],
    ['an IP address', 'Connected to 10.1.22.3'],
    ['another GitHub account', 'https://github.com/somebody/game'],
    ['another GitHub account', 'somebody.github.io/game'],
    ['a private key', ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' ')],
    ['an access token', `ghp_${'a1'.repeat(18)}`],
    ['an access token', `sk-${'a1'.repeat(18)}`],
    ['an access token', `AKIA${'A1'.repeat(8)}`],
    ['a secret', 'password: hunter2hunter2'],
    ['a secret', 'API_KEY="abc123abc123"'],
    ['a personal name', 'Made by SampleLogin'],
  ])('finds %s', (what, text) => {
    expect(findPrivate(['Title', text], ['samplelogin'])).toBe(what);
  });

  it.each([
    'HIGH SCORE 120 450 9000', 'v1.12.3', '22:23:10', '(c) 2026 example-owner', 'github.com/example-owner/office',
    'example-owner.github.io/office', 'Tokens: 1200', 'Secret level unlocked', 'WASD | 1-6 | ESC', 'Meet @ the bar',
  ])('lets %j through', (text) => {
    expect(findPrivate([text], ['samplelogin'])).toBeNull();
  });

  it('knows the coworkers from anybody with a similar name', () => {
    expect(findPrivate(['Pixel and Lumen'], ['pixel', 'lumen'])).toBeNull();
    expect(findPrivate(['by ultra'], ['ultra'])).toBe('a personal name');
  });

  it.each([
    [{ texts: ['Hi', 'me@example.com'] }, {}],
    [{ texts: ['by samplelogin'] }, {}],
    [{ url: `${pagesUrl('office')}?user=samplelogin` }, {}],
    [{ texts: ['by Hidden-Name'] }, { privateNames: ['', ' hidden-name '] }],
  ])('throws the picture away for %j, and the published one with it', async (seen, extra) => {
    const take = vi.fn(async (url: string) => shot(url, seen));
    const { deps, download, logged } = setup({ take, published: [old('office')], ...extra });
    const plan = planOf([], { sites: [{ repo: 'office', urls: ['https://example-owner.github.io/', pagesUrl('office')] }] });
    expect(await collectPictures(activityOf('office'), plan, deps)).toEqual([]);
    expect(take).toHaveBeenCalledTimes(1);
    expect(download).not.toHaveBeenCalled();
    expect(logged()).not.toMatch(/samplelogin|hidden|example/i);
  });
});

describe('when a picture cannot be taken', () => {
  const failing = async (): Promise<Shot> => Promise.reject(new Error('timeout at https://secret.example'));

  it.each([
    ['there is no browser', { take: null }],
    ['the page times out', { take: failing }],
    ['the site is down', { take: async (url: string) => shot(url, { status: 503 }) }],
    ['the page stays blank', { take: async (url: string) => shot(url, { image: null }) }],
    ['time is up', { deadline: NOW }],
  ])('keeps the published one when %s', async (_, extra) => {
    const { deps, download, logged } = setup({ ...extra, published: [old('office')] });
    expect(await collectPictures(activityOf('office', 'drive'), planOf(['office', 'drive']), deps)).toEqual([
      { preview: old('office'), image: webp(2) },
    ]);
    expect(download.mock.calls).toEqual([['previews/office.webp']]);
    expect(logged()).not.toContain('secret.example');
  });

  it.each([
    ['is gone', { download: async () => null }],
    ['is not a picture', { download: async () => new TextEncoder().encode('<!doctype html><p>404</p>') }],
    ['cannot be reached', { download: async () => Promise.reject(new TypeError('offline')) }],
    ['is too old', { published: [old('office', '2026-12-01T00:00:00.000Z')] }],
  ])('goes without when the published one %s', async (_, extra) => {
    const { deps } = setup({ take: failing, published: [old('office')], ...extra });
    expect(await collectPictures(activityOf('office'), planOf(['office']), deps)).toEqual([]);
  });

  it('goes without when the site is gone', async () => {
    const { deps, download } = setup({ take: async (url) => shot(url, { status: 404 }), published: [old('office')] });
    expect(await collectPictures(activityOf('office'), planOf(['office']), deps)).toEqual([]);
    expect(download).not.toHaveBeenCalled();
  });

  it('brings the pictures of reused activity along, without opening any page', async () => {
    const { deps, take, download } = setup({ published: [old('office'), old('drive')] });
    download.mockImplementation(async (path) => (path.includes('drive') ? null : webp(2)));
    const plan: CapturePlan = { reused: true, sites: [], names: [] };
    expect(await collectPictures(activityOf('office', 'drive', 'remy'), plan, deps)).toEqual([
      { preview: old('office'), image: webp(2) },
    ]);
    expect(take).not.toHaveBeenCalled();
  });

  it('only accepts small webp files', () => {
    expect(isWebp(webp())).toBe(true);
    expect(isWebp(new Uint8Array())).toBe(false);
    const large = new Uint8Array(400_000);
    large.set(webp());
    expect(isWebp(large)).toBe(false);
  });
});
