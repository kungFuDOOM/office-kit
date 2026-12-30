import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config/office';
import { reactionLines } from '../src/content/reactions';
import { STAFF, STAFF_ORDER, staffInfo } from '../src/content/staff';

describe('staff', () => {
  it('is the team of the config, in its order', () => {
    expect(STAFF_ORDER).toEqual(CONFIG.coworkers.map(({ id }) => id));
    expect(Object.keys(STAFF).sort()).toEqual([...STAFF_ORDER].sort());
  });

  it.each(STAFF_ORDER)('%s has the name, role and bio of the config, and three short lines', (id) => {
    const { name, role, bio } = CONFIG.coworkers.find((coworker) => coworker.id === id)!;
    const info = staffInfo(id);
    expect(info).toMatchObject({ id, name, role, job: bio });
    expect(new Set(info.lines).size).toBe(3);
    for (const line of info.lines) {
      expect(line.length).toBeGreaterThan(10);
      expect(line.length).toBeLessThanOrEqual(130);
    }
  });

  it('never uses long dashes', () => {
    const words = JSON.stringify([STAFF, STAFF_ORDER.map((id) => reactionLines(id, 'startled'))]);
    expect(words).not.toMatch(/[\u2012-\u2015]/);
  });

  it('prefers the config over world data', () => {
    expect(staffInfo('byte', { name: 'Someone', role: 'Else' })).toMatchObject({ name: 'Byte', role: 'Coworker Byte' });
  });

  it('welcomes unknown coworkers, including awkward ids', () => {
    expect(staffInfo('newbie', { name: 'New Bee', role: 'Intern' })).toMatchObject({ name: 'New Bee', role: 'Intern' });
    for (const id of ['constructor', '__proto__', '']) {
      const info = staffInfo(id);
      expect(info.name).not.toBe('');
      expect(info.role).not.toBe('');
      expect(info.lines.length).toBeGreaterThanOrEqual(2);
    }
  });
});
