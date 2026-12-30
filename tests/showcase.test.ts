import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { staffInfo } from '../src/content/staff';
import { parseActivity } from '../src/laptop/feed';
import { LaptopView } from '../src/ui/laptop';
import { FakeNode, installFakeDom } from './fakeDom';

const at = (hour: number) => `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const commit = (repo: string, title: string, hour: number) => ({
  type: 'commit', repo, title, url: `https://github.com/example-owner/${repo}/commit/abc1234`, at: at(hour),
});
const preview = (repo: string) => ({ repo, image: `previews/${repo}.webp`, site: `https://${repo}.example/`, at: at(12) });
const activity = parseActivity({
  version: 1,
  generatedAt: at(13),
  items: [commit('office', 'Add a lamp', 9), commit('drive', 'Turn left', 8), commit('remy', 'Honk', 7)],
  previews: [preview('office'), preview('remy')],
})!;

async function open(id: string, feed = activity) {
  const root = new FakeNode('div');
  const view = new LaptopView(root as unknown as HTMLElement, () => {}, async () => feed);
  view.open({ ...staffInfo(id), id, portrait: '' });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  const one = (name: string): FakeNode | undefined => root.byClass(name)[0];
  const image = (): FakeNode | undefined => one('showcase-frame')?.all((node) => node.tag === 'img')[0];
  const key = (name: string, extra: object = {}): void => one('laptop-window')!.fire('keydown', { key: name, ...extra });
  return { root, view, one, image, key, name: () => one('showcase-name')?.textContent };
}

describe('the picture on a laptop', () => {
  beforeEach(() => installFakeDom());
  afterEach(() => vi.unstubAllGlobals());

  it('shows the latest project with its last commit', async () => {
    const t = await open('byte');
    expect(t.name()).toBe('office');
    expect(t.one('showcase-commit')).toMatchObject({ textContent: 'Add a lamp', href: activity.items[0]!.url });
    expect(t.one('showcase-count')?.textContent).toBe('1 / 3');
    expect(t.image()?.src).toBe(`${import.meta.env.BASE_URL}previews/office.webp?v=${Date.parse(at(12))}`);
    expect(t.one('shot')?.href).toBe('https://office.example/');
    expect(t.root.byClass('work')).toHaveLength(3);
    expect(t.root.textContent).not.toMatch(/[\u2012-\u2015]/);
  });

  it('flips with the buttons and the arrow keys, around both ends', async () => {
    const t = await open('byte');
    const [newer, older] = t.root.byClass('showcase-flip');
    older!.fire('click');
    expect(t.name()).toBe('drive');
    newer!.fire('click');
    newer!.fire('click');
    expect(t.name()).toBe('remy');
    t.key('ArrowRight');
    expect(t.name()).toBe('office');
    t.key('ArrowLeft', { altKey: true });
    expect(t.name()).toBe('office');
    t.key('ArrowLeft');
    expect([t.name(), t.one('showcase-count')?.textContent]).toEqual(['remy', '3 / 3']);
  });

  it('has a card for a project without a picture', async () => {
    const t = await open('byte');
    t.key('ArrowRight');
    expect(t.image()).toBeUndefined();
    expect(t.one('shot-none')?.textContent).toMatch(/No preview.*drive/);
    expect(t.one('showcase-commit')?.textContent).toBe('Turn left');
  });

  it('swaps in the card when a picture does not load, also after flipping on', async () => {
    const t = await open('byte');
    const office = t.image()!;
    t.key('ArrowLeft');
    office.fire('error');
    expect(t.name()).toBe('remy');
    expect(t.one('shot-none')).toBeUndefined();
    t.image()!.fire('error');
    expect(t.one('shot-none')?.textContent).toContain('remy');
    t.key('ArrowRight');
    expect(t.one('shot-none')?.textContent).toContain('office');
  });

  it('has no buttons for a single project, and nothing for a coworker with another job', async () => {
    const single = await open('byte', { ...activity, items: activity.items.slice(0, 1) });
    expect(single.one('showcase')).toBeDefined();
    expect(single.root.byClass('showcase-flip')).toHaveLength(0);
    single.key('ArrowRight');
    expect(single.name()).toBe('office');
    const other = await open('finn');
    expect(other.one('showcase')).toBeUndefined();
    expect(other.one('laptop-window')?.className).not.toContain('is-repo');
  });
});
