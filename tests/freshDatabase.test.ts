import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../api/auth';
import * as history from '../api/history';
import * as links from '../api/links';
import * as feed from '../api/links/feed';
import * as linkShot from '../api/links/shot';
import * as shot from '../api/shot';
import * as status from '../api/status';
import * as tasks from '../api/tasks';
import * as whip from '../api/whip';
import * as ack from '../api/whip/ack';
import { ensureSchema, resetSchemaCache } from '../api/_lib/schema';
import { BOT_IDS } from '../api/_lib/roster';
import { db, emptyDatabase, emptyOffice, neon } from './officeDb';

vi.mock('@neondatabase/serverless', () => import('./officeDb'));

const TOKEN = 'bot-token';
const PASSCODE = 'open sesame';
const BOT = { Authorization: `Bearer ${TOKEN}` };
const ID = BOT_IDS[0]!;

function request(method: string, path: string, body?: unknown, headers: HeadersInit = BOT): Request {
  return new Request(`https://office.test${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function read(response: Response | Promise<Response>) {
  const res = await response;
  return { code: res.status, body: await res.json() };
}

async function ownerCookie(): Promise<{ Cookie: string }> {
  const login = await auth.POST(request('POST', '/api/auth', { passcode: PASSCODE }));
  return { Cookie: (login.headers.get('set-cookie') ?? '').split(';')[0]! };
}

async function columns(): Promise<unknown[]> {
  const { rows } = await db.query(`
    SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
    WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`);
  return rows;
}

beforeAll(() => {
  vi.stubEnv('OFFICE_OWNER_PASSCODE', PASSCODE);
  vi.stubEnv('OFFICE_SESSION_SECRET', 'test-session');
  vi.stubEnv('OFFICE_BOT_TOKEN', TOKEN);
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  vi.stubEnv('OFFICE_WHIP_WEBHOOK_URL', '');
  // Nothing listens there, so a task is stored and then marked failed.
  vi.stubEnv('OFFICE_TASK_WEBHOOK_URL', 'http://127.0.0.1:9/tasks');
  vi.stubEnv('OFFICE_TASK_WEBHOOK_SECRET', 'task-secret');
});
beforeEach(emptyDatabase);
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.close();
});

describe('a database without any tables', () => {
  it('answers the status of the office', async () => {
    const { code, body } = await read(status.GET(request('GET', '/api/status')));
    expect(code).toBe(200);
    expect(body).toMatchObject({ mode: 'live', bots: { [ID]: { status: 'idle' } } });
  });

  it.each([
    ['working', { bot_id: ID, status: 'working', task_summary: 'Fix the door' }],
    ['seen', { bot_id: ID, status: 'working', seen_at: new Date().toISOString() }],
    ['task', { bot_id: ID, status: 'working', seen_at: new Date().toISOString(), new_task: true }],
  ])('takes a %s check-in as the very first request', async (_name, checkIn) => {
    expect((await read(status.POST(request('POST', '/api/status', checkIn)))).code).toBe(200);
    const { body } = await read(status.GET(request('GET', '/api/status')));
    expect(body.bots[ID].status).toBe('working');
  });

  it('takes done as the very first request', async () => {
    const answer = await read(status.POST(request('POST', '/api/status', { bot_id: ID, done: true })));
    expect(answer).toMatchObject({ code: 200, body: { ok: true, cleared: false } });
  });

  it('takes a whip as the very first request', async () => {
    const answer = await read(whip.POST(request('POST', '/api/whip', { bot_id: ID })));
    expect(answer).toMatchObject({ code: 200, body: { ok: true, mode: 'live', whip_id: 1 } });
    expect((await read(whip.GET(request('GET', '/api/whip')))).body.events).toHaveLength(1);
  });

  it('takes a task from the owner as the very first request', async () => {
    const owner = await ownerCookie();
    await emptyDatabase();
    const sent = await read(tasks.POST(request('POST', '/api/tasks', { bot_id: ID, task: 'Fix the door' }, owner)));
    expect(sent).toMatchObject({ code: 200, body: { ok: true, delivered: false } });
    const shown = await read(tasks.GET(request('GET', `/api/tasks?bot_id=${ID}`, undefined, owner)));
    expect(shown.body.tasks).toMatchObject([{ task: 'Fix the door', delivery_status: 'failed' }]);
  });

  it('lists the tasks as the very first request', async () => {
    const owner = await ownerCookie();
    await emptyDatabase();
    const shown = await read(tasks.GET(request('GET', `/api/tasks?bot_id=${ID}`, undefined, owner)));
    expect(shown).toMatchObject({ code: 200, body: { tasks: [] } });
  });

  it('lists whips', async () => {
    expect(await read(whip.GET(request('GET', '/api/whip')))).toMatchObject({ code: 200, body: { events: [] } });
  });

  it.each([
    ['PATCH /api/whip', whip.PATCH],
    ['POST /api/whip/ack', ack.POST],
  ])('takes an ack through %s', async (_name, handler) => {
    const answer = await read(handler(request('POST', '/api/whip/ack', { ids: [1] })));
    expect(answer).toMatchObject({ code: 200, body: { acknowledged: [] } });
  });

  it.each(['task', 'update', 'done'])('keeps a %s in the history, and then serves the status', async (kind) => {
    const sent = await read(history.POST(request('POST', '/api/history', { kind, bot_id: ID, summary: 'Paint', text: 'Painted' })));
    expect(sent.code).toBe(200);
    const owner = await ownerCookie();
    const shown = await read(history.GET(request('GET', `/api/history?bot=${ID}`, undefined, owner)));
    expect(shown.body.tasks).toHaveLength(1);
    expect((await read(status.GET(request('GET', '/api/status')))).code).toBe(200);
  });

  it('reads an empty history, and no screenshot', async () => {
    const owner = await ownerCookie();
    expect((await read(history.GET(request('GET', `/api/history?bot=${ID}`, undefined, owner)))).code).toBe(200);
    await emptyDatabase();
    expect((await read(shot.GET(request('GET', '/api/shot?id=1', undefined, owner)))).code).toBe(404);
  });

  it.each([
    ['lists links', async () => links.GET(request('GET', '/api/links', undefined, await ownerCookie())), 200],
    ['refreshes links', async () => links.GET(request('GET', '/api/links?sync=1', undefined, await ownerCookie())), 200],
    ['reads a guest floor', async () => links.GET(request('GET', '/api/links?floor=1', undefined, await ownerCookie())), 404],
    ['visits a link', async () => links.GET(request('GET', '/api/links?link=1', undefined, await ownerCookie())), 404],
    ['creates an invite', async () => links.POST(request('POST', '/api/links', { action: 'create', accessLevel: 'full' }, await ownerCookie())), 200],
    ['revokes', async () => links.POST(request('POST', '/api/links', { action: 'revoke', id: 1 }, await ownerCookie())), 404],
    ['unlinks', async () => links.POST(request('POST', '/api/links', { action: 'unlink', id: 1 }, await ownerCookie())), 404],
    ['turns away a feed token', async () => feed.GET(request('GET', '/api/links/feed', undefined, { Authorization: `Bearer ${'a'.repeat(43)}` })), 401],
    ['turns away a shot token', async () => linkShot.GET(request('GET', '/api/links/shot?id=1', undefined, { Authorization: `Bearer ${'a'.repeat(43)}` })), 401],
  ])('%s as the very first request', async (_name, send, code) => {
    expect((await send()).status).toBe(code);
  });

  it('copes with several first requests at once', async () => {
    const answers = await Promise.all([
      status.GET(request('GET', '/api/status')),
      status.POST(request('POST', '/api/status', { bot_id: ID, status: 'working' })),
      whip.GET(request('GET', '/api/whip')),
      whip.POST(request('POST', '/api/whip', { bot_id: ID })),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);
  });

  it('gets the same tables as the other tests use', async () => {
    await ensureSchema(neon() as never);
    const created = await columns();
    await emptyOffice();
    expect(created).toEqual(await columns());
  });
});

describe('ensureSchema', () => {
  beforeEach(resetSchemaCache);

  it('runs once, however many ask', async () => {
    const sql = vi.fn(async () => []);
    await Promise.all([ensureSchema(sql as never), ensureSchema(sql as never)]);
    const statements = sql.mock.calls.length;
    await ensureSchema(sql as never);
    expect(sql).toHaveBeenCalledTimes(statements);
  });

  it('tries again when another isolate created a table at the same moment', async () => {
    const sql = vi.fn(async () => []).mockRejectedValueOnce(new Error('duplicate key value violates unique constraint'));
    await expect(ensureSchema(sql as never)).resolves.toBeUndefined();
  });

  it('does not remember a failure', async () => {
    const down = vi.fn(async () => Promise.reject(new Error('no connection')));
    await expect(ensureSchema(down as never)).rejects.toThrow('no connection');
    const up = vi.fn(async () => []);
    await ensureSchema(up as never);
    expect(up).toHaveBeenCalled();
  });
});
