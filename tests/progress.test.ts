import { describe, expect, it } from 'vitest';
import { STAFF_ORDER } from '../src/content/staff';
import { Progress, type StorageLike } from '../src/state/progress';

const KEY = 'office.save.v1';

function memory(initial?: string): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(KEY, initial);
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('Progress', () => {
  it('remembers who was met across sessions', () => {
    const storage = memory();
    const first = new Progress(storage);
    expect(first.hasMet('ada')).toBe(false);
    expect(first.meet('ada')).toBe(true);
    expect(first.meet('ada')).toBe(false);
    first.meet('hal');

    const second = new Progress(storage);
    expect([...second.met]).toEqual(['ada', 'hal']);
    expect(second.meet('ada')).toBe(false);
    expect(second.countOf(['ada', 'ada', 'hal', 'dot'])).toBe(2);
  });

  it('keeps a finished save from the days of 15 coworkers and counts the newcomers on top', () => {
    const veterans = STAFF_ORDER.slice(0, 15);
    const talks = Object.fromEntries(veterans.map((id) => [id, 4]));
    const storage = memory(JSON.stringify({ version: 1, met: veterans, talks }));
    const p = new Progress(storage);
    expect(p.countOf(STAFF_ORDER)).toBe(15);
    expect(p.nextLine(veterans[14]!, 3)).toBe(1);
    for (const id of STAFF_ORDER.slice(15)) expect(p.meet(id), id).toBe(true);
    expect(new Progress(storage).countOf(STAFF_ORDER)).toBe(STAFF_ORDER.length);
  });

  it('ignores a stranger in an old save', () => {
    const storage = memory(JSON.stringify({ version: 1, met: ['ada', 'stranger'], talks: { stranger: 2, ada: 1 } }));
    const p = new Progress(storage);
    expect(p.hasMet('stranger')).toBe(true);
    expect(p.countOf(STAFF_ORDER)).toBe(1);
  });

  it('cycles lines per person and persists the position', () => {
    const storage = memory();
    const first = new Progress(storage);
    expect([1, 2, 3, 4].map(() => first.nextLine('ada', 3))).toEqual([0, 1, 2, 0]);
    expect(first.nextLine('hal', 3)).toBe(0);
    expect(new Progress(storage).nextLine('ada', 3)).toBe(1);
    expect(first.nextLine('ada', 0)).toBe(0);
  });

  it('writes the documented save format', () => {
    const storage = memory();
    const p = new Progress(storage);
    p.meet('dot');
    p.nextLine('dot', 3);
    expect(JSON.parse(storage.data.get(KEY)!)).toEqual({ version: 1, met: ['dot'], talks: { dot: 1 } });
  });

  it('reset clears memory and storage', () => {
    const storage = memory();
    const p = new Progress(storage);
    p.meet('dot');
    p.nextLine('dot', 3);
    p.reset();
    expect(p.met.size).toBe(0);
    expect(p.nextLine('dot', 3)).toBe(0);
    p.reset();
    expect(storage.data.has(KEY)).toBe(false);
  });

  it.each([
    '', '{', 'null', '7', '[]', '"x"', '{"version":2,"met":["ada"]}',
    '{"version":1}', '{"version":1,"met":{"length":3},"talks":[]}',
    '{"version":1,"met":[1,null,{}],"talks":{"ada":-1,"u":1.5,"dot":"9","gigi":1e300}}',
    '{"version":1,"met":[],"talks":{"__proto__":{"polluted":true}}}',
  ])('starts fresh from a bad save: %s', (save) => {
    const p = new Progress(memory(save));
    expect(p.met.size).toBe(0);
    for (const id of ['ada', 'hal', 'dot', 'gigi', '__proto__', 'constructor']) {
      expect(p.nextLine(id, 3)).toBe(0);
      expect(p.nextLine(id, 3)).toBe(1);
      expect(p.meet(id)).toBe(true);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('keeps the good parts of a partly bad save', () => {
    const p = new Progress(memory('{"version":1,"met":["ada",4],"talks":{"ada":2,"u":"x"}}'));
    expect([...p.met]).toEqual(['ada']);
    expect(p.nextLine('ada', 3)).toBe(2);
  });

  it('works without storage or with storage that always throws', () => {
    const fail = (): never => {
      throw new Error('blocked');
    };
    const broken: StorageLike = { getItem: fail, setItem: fail, removeItem: fail };
    for (const p of [new Progress(broken), new Progress(null), new Progress()]) {
      expect(p.meet('ada')).toBe(true);
      expect(p.hasMet('ada')).toBe(true);
      expect(p.nextLine('ada', 3)).toBe(0);
      expect(() => p.reset()).not.toThrow();
      expect(p.hasMet('ada')).toBe(false);
    }
  });
});
