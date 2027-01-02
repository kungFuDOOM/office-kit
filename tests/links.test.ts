import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../api/auth';
import * as history from '../api/history';
import * as links from '../api/links';
import * as feed from '../api/links/feed';
import * as linkShot from '../api/links/shot';
import * as status from '../api/status';
import { inviteCode, officeUrl, readInviteCode } from '../api/_lib/linkNet';
import { allow, resetRateLimits } from '../api/_lib/rateLimit';
import { BOT_IDS } from '../api/_lib/roster';
import { cleanBots, parseFloor } from '../src/links/types';
import { db, emptyDatabase } from './officeDb';

vi.mock('@neondatabase/serverless', () => import('./officeDb'));
/** Names resolve to a public address, except the one that points inside. */
vi.mock('node:dns/promises', () => ({
  lookup: async (host: string) => [{ address: host === 'sneaky.example.com' ? '10.0.0.5' : '203.0.113.7', family: 4 }],
}));

const PASSCODE = 'open sesame';
const TOKEN = 'bot-token';
const ID = BOT_IDS[0]!;
/** Both offices are this one server and database, told apart by their address. */
const HOST = 'https://host.example.com';
const GUEST = 'https://guest.example.com';
const SUMMARY = 'Paint the lighthouse';
const UPDATE = 'Lamp room has its first coat';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');

interface Call {
  url: string;
  method: string;
  headers: Headers;
}
let calls: Call[] = [];

/** Sends what one office says to another into the real handlers. */
async function network(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const url = String(input);
  const method = init.method ?? 'GET';
  calls.push({ url, method, headers: new Headers(init.headers) });
  const request = new Request(url, init);
  const { pathname } = new URL(url);
  if (pathname === '/api/links/shot') return linkShot.GET(request);
  if (pathname !== '/api/links/feed') return new Response('', { status: 404 });
  return method === 'POST' ? feed.POST(request) : method === 'DELETE' ? feed.DELETE(request) : feed.GET(request);
}

function request(url: string, method = 'GET', body?: unknown, headers: HeadersInit = {}): Request {
  return new Request(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

async function read(response: Response | Promise<Response>) {
  const res = await response;
  const text = await res.text();
  return { code: res.status, text, body: JSON.parse(text) as any };
}

let owner: { Cookie: string };
const get = (query = '', origin = HOST) => read(links.GET(request(`${origin}/api/links${query}`, 'GET', undefined, owner)));
const post = (body: unknown, origin = HOST) => read(links.POST(request(`${origin}/api/links`, 'POST', body, owner)));
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const feedGet = (token: string, query = '') => read(feed.GET(request(`${HOST}/api/links/feed${query}`, 'GET', undefined, bearer(token))));
const feedPost = (token: string, body: unknown) => read(feed.POST(request(`${HOST}/api/links/feed`, 'POST', body, bearer(token))));
const shotGet = (token: string, id: number) => linkShot.GET(request(`${HOST}/api/links/shot?id=${id}`, 'GET', undefined, bearer(token)));

/** Somebody at work, with a task, an update and a screenshot. */
async function workHard(): Promise<void> {
  const bot = { Authorization: `Bearer ${TOKEN}` };
  await status.POST(request(`${HOST}/api/status`, 'POST', { bot_id: ID, status: 'working', task_summary: SUMMARY }, bot));
  const at = new Date().toISOString();
  await history.POST(request(`${HOST}/api/history`, 'POST', { kind: 'task', bot_id: ID, summary: SUMMARY, project: 'Harbor', at }, bot));
  await history.POST(
    request(`${HOST}/api/history`, 'POST', { kind: 'update', bot_id: ID, text: UPDATE, shots: [{ mime: 'image/png', data: PNG }] }, bot),
  );
}

async function invite(accessLevel: string, shareLevel: string) {
  const made = await post({ action: 'create', accessLevel, shareLevel, label: "Friend's Office" });
  expect(made.code).toBe(200);
  const { url, token } = readInviteCode(made.body.code)!;
  return { id: made.body.id as number, code: made.body.code as string, url, token };
}

beforeAll(() => {
  vi.stubEnv('OFFICE_OWNER_PASSCODE', PASSCODE);
  vi.stubEnv('OFFICE_SESSION_SECRET', 'test-session');
  vi.stubEnv('OFFICE_BOT_TOKEN', TOKEN);
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  vi.stubEnv('OFFICE_ALLOW_LOCAL_LINKS', '');
  vi.stubEnv('VERCEL', '');
});
beforeEach(async () => {
  await emptyDatabase();
  resetRateLimits();
  calls = [];
  vi.stubGlobal('fetch', vi.fn(network));
  const login = await auth.POST(request(`${HOST}/api/auth`, 'POST', { passcode: PASSCODE }));
  owner = { Cookie: (login.headers.get('set-cookie') ?? '').split(';')[0]! };
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.close();
});

describe('the owner passcode', () => {
  it.each([
    ['list', () => links.GET(request(`${HOST}/api/links`))],
    ['guest floor', () => links.GET(request(`${HOST}/api/links?floor=1`))],
    ['remote floor', () => links.GET(request(`${HOST}/api/links?link=1`, 'GET', undefined, { Authorization: `Bearer ${TOKEN}` }))],
    ['create', () => links.POST(request(`${HOST}/api/links`, 'POST', { action: 'create', accessLevel: 'full' }))],
    ['join', () => links.POST(request(`${HOST}/api/links`, 'POST', { action: 'join', code: 'x' }))],
    ['revoke', () => links.POST(request(`${HOST}/api/links`, 'POST', { action: 'revoke', id: 1 }))],
    ['unlink', () => links.POST(request(`${HOST}/api/links`, 'POST', { action: 'unlink', id: 1 }, { Cookie: 'office_session=1.2' }))],
  ])('guards %s', async (_name, send) => {
    expect((await send()).status).toBe(401);
  });

  it('leaves a demo without a database readable and unable to link', async () => {
    vi.stubEnv('DATABASE_URL', '');
    expect((await get()).body).toEqual({ mode: 'demo', invites: [], links: [] });
    expect((await post({ action: 'create', accessLevel: 'full' })).code).toBe(503);
    vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  });
});

describe('invites', () => {
  it.each([
    ['read_only', 'status'],
    ['read_only', 'titles'],
    ['read_only', 'full_laptops'],
    ['full', 'status'],
  ])('can be made %s with %s, and only the hash of the token is kept', async (access, share) => {
    const made = await invite(access, share);
    expect(made.url).toBe(HOST);
    expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const { rows } = await db.query('SELECT * FROM office_invites');
    expect(JSON.stringify(rows)).not.toContain(made.token);
    const list = await get();
    expect(list.body.invites).toMatchObject([{ accessLevel: access, shareLevel: share, label: "Friend's Office" }]);
    expect(list.text).not.toContain(made.token);
    expect(list.text).not.toContain('token');
    expect((await feedGet(made.token)).body).toMatchObject({ accessLevel: access, shareLevel: share, officeName: 'Test Office' });
  });

  it('shares status by default, and takes another address for the code', async () => {
    const made = await post({ action: 'create', accessLevel: 'read_only', hostUrl: 'https://office.example.com/some/page' });
    expect(readInviteCode(made.body.code)!.url).toBe('https://office.example.com');
    expect((await get()).body.invites[0]).toMatchObject({ shareLevel: 'status' });
  });

  it.each([
    { accessLevel: 'admin' },
    { accessLevel: 'full', shareLevel: 'everything' },
    { accessLevel: 'full', label: 'x'.repeat(61) },
    { accessLevel: 'full', hostUrl: 'http://office.example.com' },
  ])('refuses %j', async (input) => {
    expect((await post({ action: 'create', ...input })).code).toBe(400);
  });
});

describe('what a linked office gets to see', () => {
  const see = async (share: string) => {
    await workHard();
    const { token } = await invite('read_only', share);
    const floor = await feedGet(token);
    const laptop = await feedGet(token, `?bot=${ID}`);
    const [{ id: shotId }] = (await db.query<{ id: number }>('SELECT id FROM work_shots')).rows as [{ id: number }];
    const picture = await shotGet(token, Number(shotId));
    return { floor, laptop, picture, bot: floor.body.bots.find((bot: any) => bot.id === ID) };
  };

  it('with status: who is working, and not one word about what', async () => {
    const { floor, laptop, picture, bot } = await see('status');
    expect(bot).toMatchObject({ name: 'Ada', status: 'working' });
    expect(bot).not.toHaveProperty('task_summary');
    expect(bot).not.toHaveProperty('tasks');
    expect(laptop.body.tasks).toEqual([]);
    for (const text of [floor.text, laptop.text]) {
      expect(text).not.toContain(SUMMARY);
      expect(text).not.toContain(UPDATE);
      expect(text).not.toContain('Harbor');
      expect(text).not.toMatch(/shots|task_summary|updates/);
    }
    expect(picture.status).toBe(403);
  });

  it('with titles: task titles, and no updates, projects or screenshots', async () => {
    const { floor, laptop, picture, bot } = await see('titles');
    expect(bot.task_summary).toBe(SUMMARY);
    expect(laptop.body.tasks[0]).toMatchObject({ summary: SUMMARY, project: null, updates: [], shots: [] });
    expect(floor.text + laptop.text).not.toContain(UPDATE);
    expect(floor.text + laptop.text).not.toContain('Harbor');
    expect(picture.status).toBe(403);
  });

  it('with full laptops: history, updates and screenshots', async () => {
    const { laptop, picture } = await see('full_laptops');
    expect(laptop.body.tasks[0]).toMatchObject({ summary: SUMMARY, project: 'Harbor', updates: [{ text: UPDATE }] });
    expect(laptop.body.tasks[0].shots).toHaveLength(1);
    expect(picture.status).toBe(200);
    expect(picture.headers.get('content-type')).toBe('image/png');
    expect(picture.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('never includes a secret', async () => {
    await workHard();
    const { token } = await invite('full', 'full_laptops');
    const floor = await feedGet(token);
    for (const secret of [PASSCODE, TOKEN, token, 'test-session', 'db.test', 'token_hash']) expect(floor.text).not.toContain(secret);
  });
});

describe('joining', () => {
  const BYPASS = 'bypasssecret123456';

  it('keeps the token and the bypass secret on the server, and sends the secret to that office only', async () => {
    const { code, token } = await invite('read_only', 'titles');
    const joined = await post({ action: 'join', code, bypass: BYPASS }, GUEST);
    expect(joined.body).toMatchObject({ ok: true, officeName: 'Test Office', accessLevel: 'read_only', shareLevel: 'titles' });
    const list = await get('', GUEST);
    const id = list.body.links[0].id;
    const visit = await get(`?link=${id}`, GUEST);
    expect(visit.body.floor.bots).toHaveLength(30);
    for (const text of [joined.text, list.text, visit.text]) {
      expect(text).not.toContain(BYPASS);
      expect(text).not.toContain(token);
    }
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) {
      expect(call.url.startsWith(`${HOST}/`)).toBe(true);
      expect(call.headers.get('x-vercel-protection-bypass')).toBe(BYPASS);
    }
    // Read only pushes nothing.
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
    expect((await get()).body.invites[0].guestFloor).toBeNull();
  });

  it('proxies history and screenshots of a visit', async () => {
    await workHard();
    const { code } = await invite('read_only', 'full_laptops');
    const { body } = await post({ action: 'join', code }, GUEST);
    const laptop = await get(`?link=${body.id}&bot=${ID}`, GUEST);
    expect(laptop.body.tasks[0].updates[0].text).toBe(UPDATE);
    const shot = laptop.body.tasks[0].shots[0].id;
    const picture = await links.GET(request(`${GUEST}/api/links?link=${body.id}&shot=${shot}`, 'GET', undefined, owner));
    expect(picture.status).toBe(200);
    expect(Buffer.from(await picture.arrayBuffer()).toString('base64')).toBe(PNG);
  });

  it('pushes the guest floor right away for a full invite, without what the guest keeps to itself', async () => {
    await workHard();
    const { id, code } = await invite('full', 'status');
    expect((await post({ action: 'join', code }, GUEST)).code).toBe(200);
    expect((await get()).body.invites[0].guestFloor).toMatchObject({ officeName: 'Test Office', shareLevel: 'status' });
    const floor = await get(`?floor=${id}`);
    expect(floor.body.floor.bots.find((bot: any) => bot.id === ID)).toMatchObject({ status: 'working' });
    const { rows } = await db.query('SELECT bots FROM office_guest_floors');
    expect(JSON.stringify(rows)).not.toContain(SUMMARY);
    expect(floor.text).not.toContain(SUMMARY);
    expect((await get(`?floor=${id}&bot=${ID}`)).body.tasks).toEqual([]);
    expect((await db.query('SELECT 1 FROM office_guest_shots')).rows).toHaveLength(0);
  });

  it('brings history and screenshots along when the guest shares full laptops', async () => {
    await workHard();
    const { id, code } = await invite('full', 'status');
    await post({ action: 'join', code, shareLevel: 'full_laptops' }, GUEST);
    const laptop = await get(`?floor=${id}&bot=${ID}`);
    expect(laptop.body.tasks[0].updates[0].text).toBe(UPDATE);
    const shot = laptop.body.tasks[0].shots[0].id;
    const picture = await links.GET(request(`${HOST}/api/links?floor=${id}&shot=${shot}`, 'GET', undefined, owner));
    expect(Buffer.from(await picture.arrayBuffer()).toString('base64')).toBe(PNG);
  });

  it('keeps the guest floor current with every check-in', async () => {
    const { id, code } = await invite('full', 'status');
    await post({ action: 'join', code, shareLevel: 'titles' }, GUEST);
    await status.POST(
      request(`${GUEST}/api/status`, 'POST', { bot_id: ID, status: 'working', task_summary: 'Fresh news' }, { Authorization: `Bearer ${TOKEN}` }),
    );
    expect((await get(`?floor=${id}`)).body.floor.bots[0]).toMatchObject({ status: 'working', task_summary: 'Fresh news' });
  });

  it('still takes a check-in when the other office is down', async () => {
    const { code } = await invite('full', 'status');
    await post({ action: 'join', code }, GUEST);
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('no route'))));
    const answer = await status.POST(
      request(`${GUEST}/api/status`, 'POST', { bot_id: ID, status: 'idle' }, { Authorization: `Bearer ${TOKEN}` }),
    );
    expect(answer.status).toBe(200);
  });

  it('rejects a push on a read only invite', async () => {
    const { token } = await invite('read_only', 'full_laptops');
    expect((await feedPost(token, { officeName: 'Pixel Lab', shareLevel: 'status', bots: [] })).code).toBe(403);
    expect((await db.query('SELECT 1 FROM office_guest_floors')).rows).toHaveLength(0);
  });

  it('cleans what a guest pushes, and limits how much of it there can be', async () => {
    const { id, token } = await invite('full', 'status');
    const bot = {
      id: 'pix', name: 'Pix\u202e\nel'.repeat(20), role: 'Artist', sprite: '../../secret', status: 'working',
      swarm_level: 99, updated_at: new Date().toISOString(), task_summary: 'Hidden task', tasks: [{ id: 1, summary: 'Hidden title' }],
    };
    expect((await feedPost(token, { officeName: 'Pixel Lab', shareLevel: 'status', bots: [bot] })).code).toBe(200);
    const floor = await get(`?floor=${id}`);
    expect(floor.body.floor.bots[0]).toMatchObject({ sprite: '', swarm_level: 5 });
    expect(floor.body.floor.bots[0].name.length).toBeLessThanOrEqual(40);
    expect(floor.text).not.toContain('Hidden');
    expect((await feedPost(token, { bots: Array.from({ length: 31 }, (_, i) => ({ ...bot, id: `b${i}` })) })).code).toBe(400);
    expect((await feedPost(token, { bots: [], filler: 'x'.repeat(2_000_000) })).code).toBe(400);
    expect((await feedPost(token, { shot: { id: 4, mime: 'image/png', data: PNG } })).code).toBe(400);
  });

  it('sends people home who have not been heard from', async () => {
    const { id, token } = await invite('full', 'status');
    const old = new Date(Date.now() - 9 * 3_600_000).toISOString();
    await feedPost(token, { officeName: 'Pixel Lab', shareLevel: 'titles', bots: [{ id: 'pix', status: 'working', updated_at: old, task_summary: 'Old' }] });
    expect((await get(`?floor=${id}`)).body.floor.bots[0]).toMatchObject({ status: 'idle', task_summary: null });
  });
});

describe('two way links and taking them back', () => {
  it('supports both offices inviting each other', async () => {
    const there = await invite('full', 'status');
    await post({ action: 'join', code: there.code }, GUEST);
    const back = await post({ action: 'create', accessLevel: 'full' }, GUEST);
    expect((await post({ action: 'join', code: inviteCode(GUEST, readInviteCode(back.body.code)!.token) })).code).toBe(200);
    const { body } = await get();
    expect(body.links).toHaveLength(2);
    expect(body.invites.filter((row: any) => row.guestFloor)).toHaveLength(2);
  });

  it('ends a revoked invite at once, guest floor included', async () => {
    await workHard();
    const { id, code, token } = await invite('full', 'full_laptops');
    const joined = await post({ action: 'join', code, shareLevel: 'full_laptops' }, GUEST);
    expect((await get(`?floor=${id}`)).code).toBe(200);
    expect((await post({ action: 'revoke', id })).code).toBe(200);
    expect((await feedGet(token)).code).toBe(401);
    expect((await feedPost(token, { bots: [] })).code).toBe(401);
    expect((await shotGet(token, 1)).status).toBe(401);
    expect((await get(`?floor=${id}`)).code).toBe(404);
    for (const table of ['office_guest_floors', 'office_guest_shots']) {
      expect((await db.query(`SELECT 1 FROM ${table}`)).rows).toHaveLength(0);
    }
    expect((await get()).body.invites).toEqual([]);
    expect((await get(`?link=${joined.body.id}`, GUEST)).code).toBe(410);
    expect((await get()).body.links[0].revoked).toBe(true);
  });

  it('replaces the older link when the same office is joined with a new code', async () => {
    const first = await invite('full', 'status');
    await post({ action: 'join', code: first.code }, GUEST);
    const second = await invite('full', 'titles');
    await post({ action: 'join', code: second.code }, GUEST);
    const { body } = await get();
    expect(body.links).toMatchObject([{ shareLevel: 'titles' }]);
    expect(body.invites.filter((row: any) => row.guestFloor).map((row: any) => row.id)).toEqual([second.id]);
  });

  it('removes the guest floor when the guest unlinks', async () => {
    const { id, code } = await invite('full', 'status');
    const joined = await post({ action: 'join', code }, GUEST);
    expect((await post({ action: 'unlink', id: joined.body.id }, GUEST)).body).toEqual({ ok: true, hostTold: true });
    expect(calls.at(-1)!.method).toBe('DELETE');
    expect((await get(`?floor=${id}`)).code).toBe(404);
    expect((await get()).body.links).toEqual([]);
  });

  it('unlinks even when the host is gone', async () => {
    const { code } = await invite('read_only', 'status');
    const joined = await post({ action: 'join', code }, GUEST);
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('no route'))));
    expect((await post({ action: 'unlink', id: joined.body.id }, GUEST)).body).toEqual({ ok: true, hostTold: false });
    expect((await get()).body.links).toEqual([]);
  });
});

describe('addresses this server will call', () => {
  it.each([
    'http://office.example.com', 'ftp://office.example.com', 'https://localhost', 'http://localhost:3000', 'http://127.0.0.1',
    'https://10.1.2.3', 'https://172.16.0.1', 'https://172.31.255.255', 'https://192.168.1.1', 'https://169.254.169.254',
    'https://0.0.0.0', 'https://[::1]', 'https://[::ffff:169.254.169.254]', 'https://[fd00::1]', 'https://2130706433',
    'https://0x7f.1', 'https://intranet', 'https://printer.local', 'https://metadata.google.internal',
    'https://user:pass@office.example.com', 'not a url',
  ])('turns away %s', (url) => {
    expect(officeUrl(url, false)).toBeNull();
  });

  it('takes public https, and plain localhost only when allowed', () => {
    expect(officeUrl('https://office.example.com/x?y', false)).toBe('https://office.example.com');
    expect(officeUrl('http://localhost:3000', true)).toBe('http://localhost:3000');
    expect(officeUrl('http://127.0.0.1:3000', true)).toBe('http://127.0.0.1:3000');
    expect(officeUrl('http://192.168.1.1', true)).toBeNull();
    expect(officeUrl('http://office.example.com', true)).toBeNull();
  });

  it.each([
    'http://office.example.com', 'https://169.254.169.254', 'http://localhost:3000', 'https://sneaky.example.com',
  ])('never calls %s from an invite', async (url) => {
    const answer = await post({ action: 'join', code: inviteCode(url, 'a'.repeat(43)) });
    expect(answer.code).toBeGreaterThanOrEqual(400);
    expect(calls).toEqual([]);
  });

  it('allows localhost when the server runs there', async () => {
    const answer = await post({ action: 'join', code: inviteCode('http://localhost:3999', 'a'.repeat(43)) }, 'http://localhost:3000');
    expect(calls.map((call) => call.url)).toEqual(['http://localhost:3999/api/links/feed']);
    expect(answer.code).toBe(400);
  });

  it.each(['', 'hello', 'office-link:v1:%%%', `office-link:v1:${Buffer.from('{}').toString('base64url')}`, 'x'.repeat(2000)])(
    'does not read %j as a code',
    async (code) => {
      expect((await post({ action: 'join', code })).code).toBe(400);
    },
  );
});

describe('rate limits', () => {
  it('counts in a sliding window', () => {
    expect([1, 2, 3].map((i) => allow('k', 2, 1000, i))).toEqual([true, true, false]);
    expect(allow('k', 2, 1000, 1002)).toBe(true);
  });

  it('slows down somebody guessing tokens', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await feedGet('b'.repeat(43))).code);
    expect(codes.slice(0, 20)).toEqual(Array(20).fill(401));
    expect(codes.slice(20)).toEqual([429, 429]);
  });

  it('limits owner changes', async () => {
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await post({ action: 'nothing' })).code;
    expect(last).toBe(429);
  });
});

describe('floors in the game', () => {
  it('drop everything the share level does not allow', () => {
    const raw = [{ id: 'pix', task_summary: 'Secret', tasks: [{ id: 1, summary: 'Secret', started_at: '2026-01-01T00:00:00Z' }] }];
    expect(JSON.stringify(cleanBots(raw, 'status'))).not.toContain('Secret');
    expect(parseFloor({ shareLevel: 'nonsense', bots: [] })).toBeNull();
    expect(cleanBots([{ id: 'a' }, { id: 'a' }, { id: 'NOPE!' }], 'status')).toHaveLength(1);
  });
});
