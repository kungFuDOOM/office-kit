import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as status from '../api/status';
import * as whip from '../api/whip';
import { db, emptyOffice } from './officeDb';

vi.mock('@neondatabase/serverless', () => import('./officeDb'));

const TOKEN = 'bot-token';
const MINUTE = 60_000;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

async function ask(method: string, path: string, body?: object) {
  const handler = path === '/api/whip' ? (method === 'GET' ? whip.GET : whip.POST) : method === 'GET' ? status.GET : status.POST;
  const response = await handler(new Request(`https://office.test${path}`, {
    method, headers: { Authorization: `Bearer ${TOKEN}` }, ...(body ? { body: JSON.stringify(body) } : {}),
  }));
  return { code: response.status, body: await response.json() };
}
const checkIn = (body: object) => ask('POST', '/api/status', { bot_id: 'byte', status: 'working', ...body });
const bot = async () => (await ask('GET', '/api/status')).body.bots.byte;
const whipOnce = () => ask('POST', '/api/whip', { bot_id: 'byte' });

beforeAll(() => {
  vi.stubEnv('OFFICE_OWNER_PASSCODE', 'open sesame');
  vi.stubEnv('OFFICE_SESSION_SECRET', 'test-session');
  vi.stubEnv('OFFICE_BOT_TOKEN', TOKEN);
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  vi.stubEnv('OFFICE_WHIP_WEBHOOK_URL', '');
});
beforeEach(emptyOffice);
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.close();
});

describe('swarm boosts', () => {
  it('starts at x1, ignores a plain seen, and keeps the 8 hour desk time when cleared', async () => {
    await checkIn({ seen_at: ago(2 * 60 * MINUTE) });
    expect((await whipOnce()).body.swarm_level).toBe(1);
    expect((await whipOnce()).body.swarm_level).toBe(2);
    await checkIn({ seen_at: ago(0) });
    expect(await bot()).toMatchObject({ swarm_level: 2, status: 'working' });
    const before = (await bot()).updated_at;
    await ask('POST', '/api/status', { bot_id: 'byte', done: true });
    expect(await bot()).toMatchObject({ swarm_level: 0, status: 'working', updated_at: before });
    expect((await whipOnce()).body.swarm_level).toBe(1);
  });

  it('lets a duplicate task inside the grace window keep a fresh boost', async () => {
    await checkIn({ new_task: true });
    await whipOnce();
    await whipOnce();
    expect((await bot()).swarm_level).toBe(2);
    await checkIn({ new_task: true, seen_at: ago(0) });
    expect((await bot()).swarm_level).toBe(2);
  });

  it('clears the boost for a genuinely new task, without ending desk time', async () => {
    await checkIn({ new_task: true, seen_at: ago(10 * MINUTE) });
    await db.exec(`UPDATE whip_events SET created_at = created_at - interval '10 minutes'`);
    await whipOnce();
    expect((await bot()).swarm_level).toBe(1);
    const before = (await bot()).updated_at;
    await checkIn({ new_task: true });
    expect(await bot()).toMatchObject({ swarm_level: 0, status: 'working' });
    expect((await bot()).updated_at).not.toBe(before);
    expect((await whipOnce()).body.swarm_level).toBe(1);
  });

  it('expires a boost 30 minutes after the latest whip, including stale production rows', async () => {
    await checkIn({});
    await whipOnce();
    await db.exec(`UPDATE whip_events SET created_at = created_at - interval '31 minutes'`);
    await db.exec(`UPDATE bot_status SET swarm_level = 2`);
    expect((await bot()).swarm_level).toBe(0);
    expect((await whipOnce()).body.swarm_level).toBe(1);
  });

  it('does not turn a cleared boost into an unhandled whip', async () => {
    await checkIn({});
    const first = (await whipOnce()).body.whip_id;
    await ask('POST', '/api/status', { bot_id: 'byte', done: true });
    const open = (await ask('GET', '/api/whip')).body.events;
    expect(open.map((event: { id: number }) => event.id)).toEqual([first]);
  });
});
