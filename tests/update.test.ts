import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { CHECK_EVERY_MS, CURRENT_VERSION, isNewer, UpdateCheck, VERSION_URL, type UpdateStorage } from '../src/update/check';

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { version: string };

function memory(): UpdateStorage {
  const items = new Map<string, string>();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) };
}

const answer = (version: unknown) => vi.fn(async () => Response.json({ version }));

describe('the version', () => {
  it('is the same in the build and in package.json', () => {
    expect(CURRENT_VERSION).toBe(json('../kit-version.json').version);
    expect(CURRENT_VERSION).toBe(json('../package.json').version);
  });

  it('compares by number', () => {
    expect(isNewer('1.10.0', '1.9.0')).toBe(true);
    expect(isNewer('2.0.0', '1.9.9')).toBe(true);
    expect(isNewer('1.1.0', '1.1.0')).toBe(false);
    expect(isNewer('1.0.0', '1.1.0')).toBe(false);
    expect(isNewer('next', '1.1.0')).toBe(false);
  });
});

describe('looking for an update', () => {
  const setup = (fetchFn: typeof fetch, storage = memory(), clock = { at: 1_000_000_000 }) => ({
    clock,
    storage,
    check: () => new UpdateCheck({ storage, fetchFn, now: () => clock.at, current: '1.1.0' }),
  });

  it('asks the public file once a day, and remembers the answer', async () => {
    const fetchFn = answer('1.2.0');
    const t = setup(fetchFn);
    expect(await t.check().available()).toBe('1.2.0');
    expect(fetchFn).toHaveBeenCalledWith(VERSION_URL, expect.objectContaining({ credentials: 'omit' }));
    t.clock.at += CHECK_EVERY_MS - 1;
    expect(await t.check().available()).toBe('1.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    t.clock.at += 1;
    await t.check().available();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it.each(['1.1.0', '1.0.0', 'soon', 5])('says nothing about %j', async (version) => {
    expect(await setup(answer(version)).check().available()).toBeNull();
  });

  it('stays quiet offline or on an error, and does not ask again that day', async () => {
    for (const fetchFn of [vi.fn(async () => Promise.reject(new Error('offline'))), vi.fn(async () => new Response('no', { status: 404 }))]) {
      const t = setup(fetchFn);
      expect(await t.check().available()).toBeNull();
      expect(await t.check().available()).toBeNull();
      expect(fetchFn).toHaveBeenCalledTimes(1);
    }
  });

  it('copes with storage that refuses', async () => {
    const fetchFn = answer('1.2.0');
    const refuse = () => { throw new Error('blocked'); };
    const check = new UpdateCheck({ storage: { getItem: refuse, setItem: refuse }, fetchFn, current: '1.1.0' });
    expect(await check.available()).toBe('1.2.0');
    expect(await check.available()).toBe('1.2.0');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('stays dismissed until a later release', async () => {
    let version = '1.2.0';
    const t = setup(vi.fn(async () => Response.json({ version })));
    t.check().dismiss((await t.check().available())!);
    expect(await t.check().available()).toBeNull();
    version = '1.3.0';
    t.clock.at += CHECK_EVERY_MS;
    expect(await t.check().available()).toBe('1.3.0');
  });

  it('can be shown with a pretend release, without asking or remembering anything', async () => {
    const fetchFn = answer('9.9.9');
    const storage = memory();
    const check = new UpdateCheck({ search: '?updateCheck=mock&latest=1.2.0', storage, fetchFn });
    expect(await check.available()).toBe('1.2.0');
    check.dismiss('1.2.0');
    expect(await check.available()).toBeNull();
    expect(storage.getItem('office.update.v1')).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await new UpdateCheck({ search: '?updateCheck=mock&latest=<b>', fetchFn }).available()).toBeNull();
  });
});
