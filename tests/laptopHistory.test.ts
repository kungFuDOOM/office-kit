import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { staffInfo } from '../src/content/staff';
import { parseActivity } from '../src/laptop/feed';
import type { BotHistory, HistoryTask } from '../src/laptop/history';
import { LaptopView } from '../src/ui/laptop';
import { FakeNode, installFakeDom } from './fakeDom';

const at = (hour: number) => `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`;
const activity = parseActivity({
  version: 1,
  generatedAt: at(13),
  items: [
    { type: 'commit', repo: 'office', title: 'Add a lamp', url: 'https://github.com/example-owner/office/commit/abc1234', at: at(9) },
    { type: 'commit', repo: 'juno', title: 'Paint a chair', url: 'https://github.com/example-owner/juno/commit/abc1234', at: at(8) },
  ],
  previews: [
    { repo: 'office', image: 'previews/office.webp', site: 'https://office.example/', at: at(12) },
    { repo: 'juno', image: 'previews/juno.webp', site: 'https://juno.example/', at: at(12) },
  ],
})!;

const task = (partial: Partial<HistoryTask> & Pick<HistoryTask, 'id' | 'summary'>): HistoryTask => ({
  project: 'Sample Arcade',
  state: 'done',
  started_at: at(10),
  finished_at: at(11),
  updates: [],
  shots: [],
  ...partial,
});

const history = (tasks: HistoryTask[], repos: BotHistory['repos'] = []): BotHistory => ({
  bot_id: 'byte',
  tasks,
  repos,
});

async function open(id: string, page: BotHistory | null, feed = activity) {
  const root = new FakeNode('div');
  const load = vi.fn(async () => feed);
  const view = new LaptopView(
    root as unknown as HTMLElement,
    () => {},
    load,
    async () => page,
  );
  view.open({ ...staffInfo(id), id, portrait: '' });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  const scroller = root.byClass('laptop-scroll')[0]!;
  return { root, view, load, scroller, one: (name: string) => root.byClass(name)[0] };
}

function order(scroller: FakeNode): string[] {
  return scroller.children.map((node) => {
    if (node.classList.contains('is-lead')) return 'lead';
    if (node.classList.contains('showcase')) return 'showcase';
    if (node.classList.contains('history-earlier')) return 'earlier';
    if (node.classList.contains('work-list')) return 'repos';
    if (node.classList.contains('history-shots')) return node.classList.contains('is-compact') ? 'thumbs' : 'shots';
    if (node.classList.contains('history-updates')) return 'updates';
    if (node.textContent === 'Earlier tasks') return 'earlier-label';
    return node.className || node.tag;
  });
}

describe('laptop work history', () => {
  beforeEach(() => installFakeDom());
  afterEach(() => vi.unstubAllGlobals());

  it('shows earlier screenshots as lazy thumbnails that enlarge', async () => {
    const t = await open('finn', history([
      task({ id: 2, summary: 'Sketch a fictional login form', state: 'in_progress', finished_at: null, shots: [{ id: 11, mime: 'image/webp' }] }),
      task({
        id: 1,
        summary: 'Tint the practice menu',
        shots: [{ id: 21, mime: 'image/webp' }, { id: 22, mime: 'image/webp' }],
        updates: [{ at: at(9), text: 'Warmed the sample palette.' }],
      }),
    ]));
    const earlier = t.root.byClass('history-earlier')[0]!;
    const thumbs = earlier.byClass('history-shot');
    expect(thumbs.map((img) => img.src)).toEqual(['/api/shot?id=21', '/api/shot?id=22']);
    expect(thumbs.every((img) => img.loading === 'lazy')).toBe(true);
    expect(earlier.byClass('is-compact')).toHaveLength(1);
    expect(t.root.byClass('history-shot').filter((img) => img.loading !== 'lazy')).toHaveLength(1);
    earlier.byClass('history-shot-open')[0]!.fire('click');
    expect(t.one('laptop-lightbox')?.hidden).toBe(false);
    expect(t.one('laptop-lightbox-image')?.src).toBe('/api/shot?id=21');
    expect(t.root.textContent).not.toMatch(/[\u2012-\u2015]/);
  });

  it('lets the owner tap or keyboard-open an earlier task to see its updates', async () => {
    const t = await open('finn', history([
      task({ id: 2, summary: 'Sketch a fictional login form', state: 'in_progress', finished_at: null }),
      task({
        id: 1,
        summary: 'Tint the practice menu',
        updates: [{ at: at(9), text: 'Warmed the sample palette.' }],
      }),
    ]));
    const openTask = t.root.byClass('history-open')[0]!;
    const updates = t.root.byClass('history-earlier')[0]!.byClass('history-updates')[0]!;
    expect(openTask.tag).toBe('button');
    expect(openTask.attributes.get('aria-expanded')).toBe('false');
    expect(updates.hidden).toBe(true);
    expect(t.root.textContent).toContain('Warmed the sample palette.');
    openTask.fire('click');
    expect(openTask.attributes.get('aria-expanded')).toBe('true');
    expect(updates.hidden).toBe(false);
    openTask.fire('click');
    expect(openTask.attributes.get('aria-expanded')).toBe('false');
    expect(updates.hidden).toBe(true);
  });

  it.each(['ada', 'byte', 'nova'])('keeps the %s showcase after synced repo activity', async (id) => {
    const t = await open(id, history(
      [task({ id: 3, summary: 'Sketch a fictional login form', shots: [{ id: 31, mime: 'image/webp' }] })],
      [{ type: 'commit', repo: 'office', title: 'Add a lamp', url: 'https://github.com/example-owner/office/commit/abc1234', at: at(9) }],
    ));
    expect(t.load).toHaveBeenCalledTimes(1);
    expect(t.one('showcase')).toBeDefined();
    expect(t.one('showcase-name')?.textContent).toBe(id === 'nova' ? 'juno' : 'office');
    expect(t.root.byClass('work')).toHaveLength(1);
    expect(order(t.scroller).indexOf('lead')).toBeLessThan(order(t.scroller).indexOf('showcase'));
    expect(order(t.scroller).indexOf('showcase')).toBeLessThan(order(t.scroller).indexOf('repos'));
  });

  it('puts the showcase under the lead task when no history task has a screenshot', async () => {
    const t = await open('byte', history(
      [
        task({ id: 2, summary: 'Sketch a fictional login form', state: 'in_progress', finished_at: null, updates: [{ at: at(10), text: 'Laid out the sample fields.' }] }),
        task({ id: 1, summary: 'Tint the practice menu', updates: [{ at: at(9), text: 'Warmed the sample palette.' }] }),
      ],
      [{ type: 'commit', repo: 'office', title: 'Add a lamp', url: 'https://github.com/example-owner/office/commit/abc1234', at: at(9) }],
    ));
    const names = order(t.scroller);
    expect(names.indexOf('lead')).toBeLessThan(names.indexOf('showcase'));
    expect(names.indexOf('showcase')).toBeLessThan(names.indexOf('updates'));
    expect(names.indexOf('showcase')).toBeLessThan(names.indexOf('earlier-label'));
    expect(names.indexOf('earlier')).toBeLessThan(names.indexOf('repos'));
  });
});
