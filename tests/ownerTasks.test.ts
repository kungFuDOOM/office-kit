import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../api/auth';
import * as links from '../api/links';
import * as feed from '../api/links/feed';
import * as tasks from '../api/tasks';
import { createSession } from '../api/_lib/auth';
import { readInviteCode } from '../api/_lib/linkNet';
import { checkOwner } from '../src/live/client';
import { createTaskListLoader, NOT_SET_UP, sendOwnerTask } from '../src/live/ownerTasks';
import { db, emptyOffice } from './officeDb';

vi.mock('@neondatabase/serverless', () => import('./officeDb'));

const PASSCODE = 'open sesame';
const SESSION = 'test-session';
const HOOK = 'https://hooks.test/private-path';
const SECRET = 'task-secret';
const NOW = new Date('2026-12-01T10:00:00.000Z');

const send = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }));

beforeEach(async () => {
  await emptyOffice();
  send.mockClear();
  vi.stubGlobal('fetch', send);
  vi.stubEnv('OFFICE_OWNER_PASSCODE', PASSCODE);
  vi.stubEnv('OFFICE_SESSION_SECRET', SESSION);
  vi.stubEnv('OFFICE_BOT_TOKEN', 'bot-token');
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  vi.stubEnv('OFFICE_TASK_WEBHOOK_URL', HOOK);
  vi.stubEnv('OFFICE_TASK_WEBHOOK_SECRET', SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(() => db.close());

/** Logs in the way the game does. */
async function owner(): Promise<Record<string, string>> {
  const login = await auth.POST(new Request('https://office.test/api/auth', { method: 'POST', body: JSON.stringify({ passcode: PASSCODE }) }));
  return { Cookie: (login.headers.get('set-cookie') ?? '').split(';')[0]! };
}

async function post(body: unknown, headers?: Record<string, string>): Promise<Response> {
  return tasks.POST(new Request('https://office.test/api/tasks', {
    method: 'POST', headers: headers ?? (await owner()), body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
}

const list = async (query: string, headers?: Record<string, string>): Promise<Response> =>
  tasks.GET(new Request(`https://office.test/api/tasks${query}`, { headers: headers ?? (await owner()) }));

const stored = async (): Promise<Record<string, unknown>[]> =>
  (await db.query<Record<string, unknown>>('SELECT * FROM owner_tasks ORDER BY id')).rows;

const good = { bot_id: 'ada', task: '  Fix the door  ' };

describe('only the owner', () => {
  it.each([
    ['nobody', {}],
    ['a bot', { Authorization: 'Bearer bot-token' }],
    ['a forged cookie', { Cookie: `office_session=${createSession('guess')}` }],
  ] as [string, Record<string, string>][])('turns away %s, and stores and sends nothing', async (_, headers) => {
    expect((await post(good, headers)).status).toBe(401);
    expect((await list('?bot_id=ada', headers)).status).toBe(401);
    expect(await stored()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('is shut when no passcode is set', async () => {
    const headers = await owner();
    vi.stubEnv('OFFICE_OWNER_PASSCODE', '');
    expect((await post(good, headers)).status).toBe(401);
    expect((await list('?bot_id=ada', headers)).status).toBe(401);
  });

  it('is offered by the game to a logged in owner only', async () => {
    const answer = (authenticated: boolean, authRequired: boolean) =>
      checkOwner(async () => Response.json({ authRequired, authenticated }));
    expect(await answer(true, true)).toBe(true);
    expect(await answer(false, true)).toBe(false);
    expect(await answer(true, false)).toBe(false);
    expect(await checkOwner(async () => { throw new Error('offline'); })).toBeNull();
  });
});

describe('validation', () => {
  it.each([
    { bot_id: 'ada' },
    { bot_id: 'ada', task: '' },
    { bot_id: 'ada', task: ' \n\t ' },
    { bot_id: 'ada', task: 5 },
    { bot_id: 'ada', task: 'a'.repeat(1001) },
    { bot_id: '', task: 'Hi' },
    { bot_id: 7, task: 'Hi' },
    { task: 'Hi' },
    'not json',
    [],
  ])('refuses %j', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(await stored()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('takes exactly 1000 characters', async () => {
    expect((await post({ bot_id: 'ada', task: ` ${'a'.repeat(1000)} ` })).status).toBe(200);
  });

  it('refuses a list without a bot', async () => {
    expect((await list('')).status).toBe(400);
  });
});

describe("only bots of this office's roster", () => {
  it.each(['stranger', 'Ada', 'ada ', 'owner', 'link:1:ada', 'guest:1:ada', '~0'])('turns away %j, and stores and sends nothing', async (id) => {
    expect((await post({ bot_id: id, task: 'Hi' })).status).toBe(403);
    expect((await post({ bot_id: id })).status).toBe(403);
    expect((await list(`?bot_id=${encodeURIComponent(id)}`)).status).toBe(403);
    expect(await stored()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('delivery', () => {
  it('signs the time and the raw body, and marks the task delivered', async () => {
    const headers = await owner();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    const reply = await (await post(good, headers)).json();
    expect(reply).toEqual({ ok: true, taskId: 1, delivered: true });

    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe(HOOK);
    expect(init.method).toBe('POST');
    const raw = init.body as string;
    expect(JSON.parse(raw)).toEqual({
      type: 'office.task', taskId: 1, bot: 'Ada', botId: 'ada', task: 'Fix the door', sentAt: NOW.toISOString(),
    });
    const t = NOW.getTime() / 1000;
    const v1 = createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex');
    expect((init.headers as Record<string, string>)['X-Office-Signature']).toBe(`t=${t},v1=${v1}`);

    const [row] = await stored();
    expect(row).toMatchObject({ bot_id: 'ada', task: 'Fix the door', delivery_status: 'delivered', response_status: 204 });
    expect(row!.delivered_at).not.toBeNull();
  });

  it.each([302, 401, 500])('marks it failed on %d', async (status) => {
    send.mockResolvedValueOnce({ ok: false, status } as Response);
    expect(await (await post(good)).json()).toEqual({ ok: true, taskId: 1, delivered: false });
    expect((await stored())[0]).toMatchObject({ delivery_status: 'failed', response_status: status, delivered_at: null });
  });

  it('marks it failed without an answer, and keeps the address and the secret to itself', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    send.mockRejectedValueOnce(new DOMException(`${HOOK} ${SECRET}`, 'TimeoutError'));
    const text = await (await post(good)).text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, delivered: false });
    expect((await stored())[0]).toMatchObject({ delivery_status: 'failed', response_status: null });
    for (const out of [text, JSON.stringify(warn.mock.calls)]) {
      expect(out).not.toContain(SECRET);
      expect(out).not.toContain('private-path');
    }
  });

  it.each(['OFFICE_TASK_WEBHOOK_URL', 'OFFICE_TASK_WEBHOOK_SECRET'])('says the link is not set up without %s', async (name) => {
    vi.stubEnv(name, '');
    const reply = await post(good);
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: 'task_link_not_set_up' });
    expect(await stored()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
    expect(await (await list('?bot_id=ada')).json()).toMatchObject({ linked: false, tasks: [] });
  });
});

describe('the limit and the list', () => {
  it('stops after 10 tasks a minute, and goes on later', async () => {
    const headers = await owner();
    for (let i = 0; i < 10; i++) expect((await post({ bot_id: i % 2 ? 'ada' : 'byte', task: `Job ${i}` }, headers)).status).toBe(200);
    const over = await post(good, headers);
    expect(over.status).toBe(429);
    expect(over.headers.get('Retry-After')).toBe('60');
    expect(await stored()).toHaveLength(10);
    expect(send).toHaveBeenCalledTimes(10);
    await db.exec("UPDATE owner_tasks SET created_at = created_at - interval '2 minutes'");
    expect((await post(good, headers)).status).toBe(200);
  });

  it('lists the last 5 for one coworker, newest first', async () => {
    const headers = await owner();
    for (let i = 1; i <= 6; i++) await post({ bot_id: 'ada', task: `Job ${i}` }, headers);
    await post({ bot_id: 'byte', task: 'Other' }, headers);
    const body = await (await list('?bot_id=ada', headers)).json();
    expect(body.linked).toBe(true);
    expect(body.tasks.map((task: { task: string }) => task.task)).toEqual(['Job 6', 'Job 5', 'Job 4', 'Job 3', 'Job 2']);
    expect(body.tasks[0]).toMatchObject({ delivery_status: 'delivered', created_at: expect.any(String) });
  });
});

describe('linked offices', () => {
  it('never learn about tasks', async () => {
    const headers = await owner();
    await post({ bot_id: 'ada', task: 'Private errand' }, headers);
    const invite = await links.POST(new Request('https://office.test/api/links', {
      method: 'POST', headers, body: JSON.stringify({ action: 'create', accessLevel: 'read_only', shareLevel: 'full_laptops' }),
    }));
    const { code } = (await invite.json()) as { code: string };
    const { token } = readInviteCode(code)!;
    const shared = await feed.GET(new Request('https://office.test/api/links/feed', { headers: { Authorization: `Bearer ${token}` } }));
    expect(shared.status).toBe(200);
    const text = await shared.text();
    expect(text).toContain('"ada"');
    expect(text).not.toContain('Private errand');
    expect(text).not.toContain('owner_task');
  });

  it('share code that never reads the task table', () => {
    const lib = fileURLToPath(new URL('../api/', import.meta.url));
    const readers = readdirSync(lib, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && readFileSync(`${lib}${file}`, 'utf8').includes('owner_tasks'))
      .sort();
    expect(readers).toEqual(['_lib/schema.ts', 'tasks.ts']);
  });
});

it('stays within 12 functions', () => {
  const api = fileURLToPath(new URL('../api/', import.meta.url));
  const functions = readdirSync(api, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.startsWith('_lib'));
  expect(functions.length).toBeLessThanOrEqual(12);
});

describe('what the game makes of the answers', () => {
  const ask = (response: Response) => sendOwnerTask('ada', 'Hi', async () => response);

  it('tells delivered, saved and refused apart', async () => {
    expect(await ask(Response.json({ ok: true, delivered: true }))).toEqual({ ok: true, delivered: true });
    expect(await ask(Response.json({ ok: true, delivered: false }))).toEqual({ ok: true, delivered: false });
    expect(await ask(Response.json({ error: 'task_link_not_set_up' }, { status: 503 }))).toEqual({ ok: false, message: NOT_SET_UP });
    for (const status of [401, 429, 500]) expect(await ask(Response.json({}, { status }))).toMatchObject({ ok: false });
  });

  it('reads the list, and gives null when there is none', async () => {
    const load = createTaskListLoader(async () => Response.json({ linked: false, tasks: [] }));
    expect(await load('ada')).toEqual({ linked: false, tasks: [] });
    expect(await createTaskListLoader(async () => Response.json({}, { status: 500 }))('ada')).toBeNull();
  });
});
