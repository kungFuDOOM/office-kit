import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../api/auth';
import * as status from '../api/status';
import * as whip from '../api/whip';
import * as ack from '../api/whip/ack';
import { createSession, SESSION_SECONDS, validSession } from '../api/_lib/auth';
import { BOT_IDS } from '../api/_lib/roster';
import { cleanSummary, liveStatus, officeStatus, type BotRow } from '../api/_lib/status';
import { STAFF_ORDER } from '../src/content/staff';

type Row = Record<string, unknown>;
/** Every query, with the text squeezed onto one line, and the rows to answer it with. */
const queries: { text: string; values: unknown[] }[] = [];
let answers: (Row[] | Error)[] = [];

vi.mock('@neondatabase/serverless', () => ({
  neon: () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
    queries.push({ text: strings.join('?').replace(/\s+/g, ' ').trim(), values });
    const answer = answers.shift() ?? [];
    if (answer instanceof Error) throw answer;
    return answer;
  },
}));

const PASSCODE = 'open sesame';
const TOKEN = 'bot-token';
const BOT = { Authorization: `Bearer ${TOKEN}` };
const MINUTE = 60_000;

function request(method: string, path: string, options: { headers?: HeadersInit; body?: unknown } = {}): Request {
  const { headers = {}, body } = options;
  return new Request(`https://office.test${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

async function read(response: Response | Promise<Response>) {
  const { status: code, headers, ...rest } = await response;
  void rest;
  const body = await (await response).json();
  return { code, body, cookie: headers.get('set-cookie') ?? '' };
}

/** Logs in the way the game does and gives the cookie back. */
async function ownerCookie(): Promise<{ Cookie: string }> {
  const { cookie } = await read(auth.POST(request('POST', '/api/auth', { body: { passcode: PASSCODE } })));
  return { Cookie: cookie.split(';')[0]! };
}

beforeEach(() => {
  queries.length = 0;
  answers = [];
  vi.stubEnv('OFFICE_OWNER_PASSCODE', PASSCODE);
  vi.stubEnv('OFFICE_SESSION_SECRET', 'test-session');
  vi.stubEnv('OFFICE_BOT_TOKEN', TOKEN);
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  vi.stubEnv('OFFICE_WHIP_WEBHOOK_URL', '');
  vi.stubEnv('OFFICE_WHIP_WEBHOOK_SECRET', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the roster', () => {
  it('is the same as in the game', () => expect([...BOT_IDS].sort()).toEqual([...STAFF_ORDER].sort()));
});

describe('/api/auth', () => {
  it('is open without a passcode', async () => {
    vi.stubEnv('OFFICE_OWNER_PASSCODE', '');
    expect(await read(auth.GET(request('GET', '/api/auth')))).toMatchObject({ code: 200, body: { authRequired: false, authenticated: true } });
  });

  it('asks for the passcode, takes the right one and remembers it', async () => {
    expect((await read(auth.GET(request('GET', '/api/auth')))).body).toEqual({ authRequired: true, authenticated: false });
    const login = await read(auth.POST(request('POST', '/api/auth', { body: { passcode: PASSCODE } })));
    expect(login).toMatchObject({ code: 200, body: { ok: true, authenticated: true } });
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000', 'Secure']) expect(login.cookie.split('; ')).toContain(part);
    expect(login.cookie).not.toContain(PASSCODE);
    const headers = { Cookie: `other=1; ${login.cookie.split(';')[0]}` };
    expect((await read(auth.GET(request('GET', '/api/auth', { headers })))).body).toEqual({ authRequired: true, authenticated: true });
  });

  it.each(['localhost:3000', '127.0.0.1:3000'])('leaves out Secure on %s only', async (Host) => {
    const login = await read(auth.POST(request('POST', '/api/auth', { headers: { Host }, body: { passcode: PASSCODE } })));
    expect(login.cookie).toContain('HttpOnly');
    expect(login.cookie).not.toContain('Secure');
    const other = await read(auth.POST(request('POST', '/api/auth', { headers: { Host: 'localhost.evil.test' }, body: { passcode: PASSCODE } })));
    expect(other.cookie).toContain('Secure');
  });

  it.each([{ passcode: 'wrong' }, { passcode: '' }, { passcode: 5 }, {}, 'not json', []])('turns away %j', async (body) => {
    const login = await read(auth.POST(request('POST', '/api/auth', { body })));
    expect(login).toMatchObject({ code: 401, body: { ok: false, authenticated: false }, cookie: '' });
  });

  it('clears the cookie on the way out', async () => {
    const { cookie } = await read(auth.DELETE(request('DELETE', '/api/auth')));
    expect(cookie).toMatch(/^office_session=; .*Max-Age=0/);
  });

  it('only believes sessions it signed, for 30 days, with the current passcode', () => {
    const now = Date.now();
    const session = createSession(PASSCODE, now);
    expect(validSession(session, PASSCODE, now)).toBe(true);
    expect(validSession(session, PASSCODE, now + SESSION_SECONDS * 1000 - 2000)).toBe(true);
    expect(validSession(session, PASSCODE, now + SESSION_SECONDS * 1000 + 1000)).toBe(false);
    expect(validSession(session, 'new passcode', now)).toBe(false);
    const [expires, signature] = session.split('.');
    expect(validSession(`${Number(expires) + 1}.${signature}`, PASSCODE, now)).toBe(false);
    for (const value of ['', 'x', `${expires}.`, `${expires}.${'0'.repeat(64)}`]) expect(validSession(value, PASSCODE, now)).toBe(false);
  });
});

describe('the 8 hour rule', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const row = (minutes: number, extra: Partial<BotRow> = {}): BotRow => ({
    bot_id: 'byte', status: 'working', task_summary: 'Busy', swarm_level: 2, updated_at: new Date(now - minutes * MINUTE), ...extra,
  });

  it.each([0, 21, 479.9, 480])('keeps someone working after %d minutes', (minutes) => {
    expect(liveStatus(row(minutes), now)).toEqual({
      status: 'working', task_summary: 'Busy', swarm_level: 2, updated_at: new Date(now - minutes * MINUTE).toISOString(),
    });
  });

  it.each([480.1, 600, 10_000])('counts someone as idle after %d minutes of silence', (minutes) => {
    expect(liveStatus(row(minutes), now)).toMatchObject({ status: 'idle', swarm_level: 0, stale: true });
  });

  it('does not call someone stale who said idle', () => {
    expect(liveStatus(row(500, { status: 'idle', swarm_level: 0 }), now)).not.toHaveProperty('stale');
  });

  it('covers all 30 coworkers and no strangers', () => {
    const bots = officeStatus([row(1), row(1, { bot_id: 'stranger' })], now);
    expect(Object.keys(bots).sort()).toEqual([...STAFF_ORDER].sort());
    expect(bots.byte).toMatchObject({ status: 'working' });
    expect(bots.ada).toEqual({ status: 'idle', task_summary: null, swarm_level: 0, updated_at: null });
  });

  it('keeps summaries to one tidy line', () => {
    expect(cleanSummary('  Fix\n the\t\u202ebug ')).toBe('Fix the bug');
    expect(cleanSummary(' \n ')).toBeNull();
    expect(cleanSummary('a'.repeat(500))).toHaveLength(280);
  });
});

describe('/api/status', () => {
  it('is for the owner and the bots only', async () => {
    const strangers = [{}, { Authorization: 'Bearer nope' }, { Authorization: TOKEN }, { Cookie: 'office_session=1.2' }];
    for (const headers of strangers) {
      expect(await read(status.GET(request('GET', '/api/status', { headers: headers as HeadersInit })))).toMatchObject({
        code: 401, body: { error: 'unauthorized', authRequired: true },
      });
    }
    expect(queries).toEqual([]);
    for (const headers of [BOT, await ownerCookie()]) {
      expect((await read(status.GET(request('GET', '/api/status', { headers })))).code).toBe(200);
    }
    vi.stubEnv('OFFICE_OWNER_PASSCODE', '');
    expect((await read(status.GET(request('GET', '/api/status')))).code).toBe(200);
  });

  it('returns everybody, with quiet coworkers sent on a break', async () => {
    const base = { task_summary: 'Busy', swarm_level: 3, status: 'working' };
    answers = [[
      { ...base, bot_id: 'byte', updated_at: new Date(Date.now() - MINUTE) },
      { ...base, bot_id: 'uma', updated_at: new Date(Date.now() - 481 * MINUTE) },
    ]];
    const { body } = await read(status.GET(request('GET', '/api/status', { headers: BOT })));
    expect(body).toMatchObject({ mode: 'live', staleAfterMinutes: 480, acceptsSeenAt: true });
    expect(Object.keys(body.bots)).toHaveLength(30);
    expect(body.bots.byte).toMatchObject({ status: 'working', swarm_level: 3 });
    expect(body.bots.uma).toMatchObject({ status: 'idle', swarm_level: 0, stale: true });
  });

  it('falls back to a demo without a database', async () => {
    vi.stubEnv('DATABASE_URL', '');
    const { code, body } = await read(status.GET(request('GET', '/api/status', { headers: BOT })));
    expect([code, body.mode, Object.keys(body.bots).length]).toEqual([200, 'demo', 30]);
    expect((await read(status.POST(request('POST', '/api/status', { headers: BOT, body: { bot_id: 'byte', status: 'idle' } })))).code).toBe(503);
  });

  it('takes updates from bots only, not even from the owner', async () => {
    const body = { bot_id: 'byte', status: 'working' };
    for (const headers of [{}, await ownerCookie(), { Authorization: 'Bearer nope' }]) {
      expect((await read(status.POST(request('POST', '/api/status', { headers: headers as HeadersInit, body })))).code).toBe(401);
    }
    vi.stubEnv('OFFICE_BOT_TOKEN', '');
    expect((await read(status.POST(request('POST', '/api/status', { headers: { Authorization: 'Bearer ' }, body })))).code).toBe(401);
    expect(queries).toEqual([]);
  });

  it.each([
    'not json', [], {}, { bot_id: 'stranger', status: 'idle' }, { bot_id: 'byte' }, { bot_id: 'byte', status: 'asleep' },
    { bot_id: 'byte', status: 'working', task_summary: 5 }, { bot_id: 'byte', status: 'working', swarm_level: 6 },
    { bot_id: 'byte', status: 'working', swarm_level: 1.5 }, { bot_id: 'byte', status: 'working', swarm_level: '1' },
  ])('refuses %j', async (body) => {
    expect((await read(status.POST(request('POST', '/api/status', { headers: BOT, body })))).code).toBe(400);
    expect(queries).toEqual([]);
  });

  it.each([
    [{ status: 'working', task_summary: ' Fix\nit ', swarm_level: 2 }, ['working', 'Fix it', 2], [false, false]],
    [{ status: 'working' }, ['working', null, 0], [true, true]],
    [{ status: 'working', task_summary: null }, ['working', null, 0], [false, true]],
    [{ status: 'idle' }, ['idle', null, 0], [false, false]],
  ])('saves %j', async (update, saved, keeps) => {
    answers = [[{ bot_id: 'byte', status: update.status, task_summary: saved[1], swarm_level: saved[2], updated_at: new Date() }]];
    const { code, body } = await read(status.POST(request('POST', '/api/status', { headers: BOT, body: { bot_id: 'byte', ...update } })));
    expect(code).toBe(200);
    expect(body).toMatchObject({ ok: true, bot: { bot_id: 'byte', status: update.status, task_summary: saved[1], swarm_level: saved[2] } });
    // The check-in itself, and then a look for offices that show this team on a guest floor.
    expect(queries).toHaveLength(2);
    expect(queries[1]!.text).toMatch(/FROM office_links WHERE access_level = 'full'/);
    expect(queries[0]!.text).toMatch(/INSERT INTO bot_status .* ON CONFLICT \(bot_id\) DO UPDATE .* updated_at = EXCLUDED.updated_at/);
    expect(queries[0]!.values).toEqual(['byte', ...saved, null, ...keeps, 480, null, 'office.level', saved[2], 'byte', 'office.task']);
  });

  it('keeps database trouble to itself', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answers = [new Error('could not connect to postgresql://user:hidden@db.test')];
    expect(await read(status.GET(request('GET', '/api/status', { headers: BOT })))).toMatchObject({ code: 500, body: { error: 'server_error' } });
    expect(JSON.stringify(log.mock.calls)).not.toContain('hidden');
  });
});

describe('/api/whip', () => {
  const created = new Date('2026-01-01T12:00:00Z');
  const crack = (headers: HeadersInit = BOT, body: unknown = { bot_id: 'byte' }) =>
    read(whip.POST(request('POST', '/api/whip', { headers, body })));

  it('lets the owner and the bots crack it, and nobody else', async () => {
    expect(await crack({})).toMatchObject({ code: 401, body: { authRequired: true } });
    expect(queries).toEqual([]);
    for (const headers of [BOT, await ownerCookie()]) {
      answers = [[{ id: '7', created_at: created, swarm_level: 2 }]];
      expect(await crack(headers)).toMatchObject({
        code: 200, body: { ok: true, mode: 'live', whip_id: 7, bot_id: 'byte', swarm_level: 2, webhook_sent: false },
      });
    }
  });

  it('stays shut without a passcode once there is a database', async () => {
    vi.stubEnv('OFFICE_OWNER_PASSCODE', '');
    expect(await crack({})).toMatchObject({ code: 401, body: { authRequired: false } });
  });

  it('plays along without a database', async () => {
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('OFFICE_OWNER_PASSCODE', '');
    expect((await crack({})).body).toEqual({ ok: true, mode: 'demo', bot_id: 'byte', swarm_level: 1, webhook_sent: false });
  });

  it('records the event and boosts the swarm in one go', async () => {
    answers = [[{ id: 1, created_at: created, swarm_level: 1 }]];
    await crack(BOT, { bot_id: 'byte', action: 'nudge', payload: { from: 'game' } });
    expect(queries).toHaveLength(1);
    expect(queries[0]!.text).toMatch(/INSERT INTO whip_events .* UPDATE bot_status SET swarm_level = CASE/);
    expect(queries[0]!.values).toEqual(['byte', 'nudge', '{"from":"game"}', 'byte', 'office.task', 30, 5, 'byte', 480]);
    answers = [[{ id: 2, created_at: created, swarm_level: 2 }]];
    await crack();
    expect(queries[1]!.values.slice(0, 3)).toEqual(['byte', 'swarm', null]);
  });

  it.each([{}, { bot_id: 'stranger' }, { bot_id: 'byte', action: '' }, { bot_id: 'byte', action: 'a b' }, { bot_id: 'byte', payload: [1] }])(
    'refuses %j', async (body) => {
      expect((await crack(BOT, body)).code).toBe(400);
      expect(queries).toEqual([]);
    },
  );

  it('signs the webhook', async () => {
    vi.stubEnv('OFFICE_WHIP_WEBHOOK_URL', 'https://hook.test/whip');
    vi.stubEnv('OFFICE_WHIP_WEBHOOK_SECRET', 'shh');
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => new Response('ok'));
    vi.stubGlobal('fetch', fetchFn);
    answers = [[{ id: 9, created_at: created, swarm_level: 3 }]];
    expect((await crack(BOT, { bot_id: 'byte', payload: { a: 1 } })).body).toMatchObject({ whip_id: 9, webhook_sent: true });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://hook.test/whip');
    expect(JSON.parse(init.body as string)).toEqual({
      event: 'office.whip', whip_id: 9, bot_id: 'byte', action: 'swarm', swarm_level: 3, payload: { a: 1 }, timestamp: '2026-01-01T12:00:00.000Z',
    });
    const signature = createHmac('sha256', 'shh').update(init.body as string).digest('hex');
    expect(new Headers(init.headers).get('X-Office-Signature')).toBe(`sha256=${signature}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);

    vi.stubEnv('OFFICE_WHIP_WEBHOOK_SECRET', '');
    answers = [[{ id: 10, created_at: created, swarm_level: 3 }]];
    await crack();
    expect(new Headers(fetchFn.mock.calls[1]![1].headers).has('X-Office-Signature')).toBe(false);
  });

  it.each([
    ['is down', async () => Promise.reject(new TypeError('no route'))],
    ['is too slow', async () => Promise.reject(new DOMException('late', 'TimeoutError'))],
    ['says no', async () => new Response('', { status: 500 })],
  ])('carries on when the webhook %s', async (_, answer) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubEnv('OFFICE_WHIP_WEBHOOK_URL', 'https://hook.test/whip');
    vi.stubGlobal('fetch', vi.fn(answer));
    answers = [[{ id: 9, created_at: created, swarm_level: 3 }]];
    expect(await crack()).toMatchObject({ code: 200, body: { ok: true, swarm_level: 3, webhook_sent: false } });
  });

  it('lists open events for bots only', async () => {
    expect((await read(whip.GET(request('GET', '/api/whip', { headers: await ownerCookie() })))).code).toBe(401);
    answers = [[{ id: '3', bot_id: 'byte', action: 'swarm', payload: null, created_at: created }]];
    const { body } = await read(whip.GET(request('GET', '/api/whip', { headers: BOT })));
    expect(body.events).toEqual([{ id: 3, bot_id: 'byte', action: 'swarm', payload: null, created_at: created.toISOString() }]);
    expect(queries[0]!.text).toMatch(/WHERE handled_at IS NULL AND bot_id = ANY\(\?::text\[\]\) ORDER BY created_at ASC LIMIT 100/);
  });

  const ways = [
    ['PATCH /api/whip', (headers: HeadersInit, body: unknown) => whip.PATCH(request('PATCH', '/api/whip', { headers, body }))],
    ['POST /api/whip/ack', (headers: HeadersInit, body: unknown) => ack.POST(request('POST', '/api/whip/ack', { headers, body }))],
  ] as const;
  it.each(ways)('marks events as handled with %s', async (_, send) => {
    expect((await read(send(await ownerCookie(), { id: 1 }))).code).toBe(401);
    for (const body of [{}, { id: 'x' }, { id: 0 }, { ids: [] }, { ids: [1, '2'] }, { ids: 5 }]) {
      expect((await read(send(BOT, body))).code, JSON.stringify(body)).toBe(400);
    }
    expect(queries).toEqual([]);
    answers = [[{ id: '4' }], [{ id: '6' }, { id: '5' }]];
    expect((await read(send(BOT, { id: 4 }))).body).toEqual({ ok: true, acknowledged: [4] });
    expect((await read(send(BOT, { ids: [5, 6, 7] }))).body).toEqual({ ok: true, acknowledged: [5, 6] });
    expect(queries.map((query) => query.values)).toEqual([[[4]], [[5, 6, 7]]]);
    expect(queries[0]!.text).toMatch(/SET handled_at = NOW\(\) WHERE id = ANY\(\?::bigint\[\]\) AND handled_at IS NULL/);
  });
});
