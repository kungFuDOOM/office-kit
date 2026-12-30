import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../api/auth';
import * as history from '../api/history';
import * as shot from '../api/shot';
import * as status from '../api/status';
import { stripSecrets } from '../api/_lib/secrets';
import { db, emptyOffice } from './officeDb';

vi.mock('@neondatabase/serverless', () => import('./officeDb'));

const TOKEN = 'bot-token';
const PASSCODE = 'open sesame';
const BOT = { Authorization: `Bearer ${TOKEN}` };
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function request(method: string, path: string, options: { headers?: HeadersInit; body?: unknown } = {}): Request {
  const { headers = {}, body } = options;
  return new Request(`https://office.test${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
}

async function read(response: Response | Promise<Response>) {
  const res = await response;
  const type = res.headers.get('content-type') ?? '';
  return {
    code: res.status,
    headers: res.headers,
    body: type.includes('json') ? await res.json() : null,
    bytes: type.includes('json') ? null : Buffer.from(await res.arrayBuffer()),
  };
}

async function ownerCookie(): Promise<{ Cookie: string }> {
  const login = await auth.POST(request('POST', '/api/auth', { body: { passcode: PASSCODE } }));
  return { Cookie: (login.headers.get('set-cookie') ?? '').split(';')[0]! };
}

beforeAll(() => {
  vi.stubEnv('OFFICE_OWNER_PASSCODE', PASSCODE);
  vi.stubEnv('OFFICE_SESSION_SECRET', 'test-session');
  vi.stubEnv('OFFICE_BOT_TOKEN', TOKEN);
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
});
beforeEach(emptyOffice);
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.close();
});

describe('secrets', () => {
  it('strips keys, tokens, passwords, cards and one-time codes, and leaves the rest', () => {
    const password = ['hunter', '2'].join('');
    const bearer = ['Bear', 'er ', 'x'.repeat(24)].join('');
    const github = ['gh', 'p_', 'a1'.repeat(18)].join('');
    const card = ['4111', '1111', '1111', '1111'].join('');
    const text = stripSecrets(
      `Ship login. password=${password} token=abcd api_key=xyz ${bearer} ${github} otp 123456 card ${card} keep the rest`,
    );
    expect(text).toContain('Ship login');
    expect(text).toContain('keep the rest');
    expect(text).not.toContain(password);
    expect(text).not.toContain(card);
    expect(text).not.toContain('123456');
    expect(text).not.toContain(github);
  });
});

describe('laptop history API', () => {
  it('refuses signed-out history and screenshots', async () => {
    expect((await read(history.GET(request('GET', '/api/history?bot=byte')))).code).toBe(401);
    expect((await read(shot.GET(request('GET', '/api/shot?id=1')))).code).toBe(401);
    expect((await read(history.GET(request('GET', '/api/history?bot=byte', { headers: BOT })))).code).toBe(401);
    const denied = await history.GET(request('GET', '/api/history?bot=byte'));
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('lets the owner read history and screenshots, and refuses writes without the bot token', async () => {
    const owner = await ownerCookie();
    expect((await read(history.POST(request('POST', '/api/history', { headers: owner, body: { kind: 'task', bot_id: 'byte' } })))).code).toBe(401);
    const wrote = await read(history.POST(request('POST', '/api/history', {
      headers: BOT,
      body: {
        kind: 'task', bot_id: 'byte', summary: 'Paint the title screen', project: 'office',
        shots: [{ mime: 'image/png', data: PNG }],
      },
    })));
    expect(wrote.code).toBe(200);
    const page = await read(history.GET(request('GET', '/api/history?bot=byte', { headers: owner })));
    expect(page.code).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('private, no-store');
    expect(page.body.tasks[0]).toMatchObject({ summary: 'Paint the title screen', project: 'office', state: 'in_progress' });
    const id = page.body.tasks[0].shots[0].id;
    const image = await read(shot.GET(request('GET', `/api/shot?id=${id}`, { headers: owner })));
    expect(image.code).toBe(200);
    expect(image.headers.get('Cache-Control')).toBe('private, no-store');
    expect(image.headers.get('Content-Type')).toBe('image/png');
    expect(image.bytes?.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  it('keeps a bare duplicate from erasing a summary, and fills one in', async () => {
    await history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'task', bot_id: 'byte', summary: 'Fix the door' } }));
    await history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'task', bot_id: 'byte' } }));
    let page = await read(history.GET(request('GET', '/api/history?bot=byte', { headers: await ownerCookie() })));
    expect(page.body.tasks).toHaveLength(1);
    expect(page.body.tasks[0].summary).toBe('Fix the door');
    await emptyOffice();
    await history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'task', bot_id: 'byte' } }));
    await history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'task', bot_id: 'byte', summary: 'Fix the door' } }));
    page = await read(history.GET(request('GET', '/api/history?bot=byte', { headers: await ownerCookie() })));
    expect(page.body.tasks[0].summary).toBe('Fix the door');
  });

  it('records an update without opening a second task, and done finishes it', async () => {
    await status.POST(request('POST', '/api/status', {
      headers: BOT, body: { bot_id: 'byte', status: 'working', new_task: true, task_summary: 'Draw a lamp' },
    }));
    await history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'update', bot_id: 'byte', text: 'Blocked in the shader' } }));
    await history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'done', bot_id: 'byte', text: 'Lamp is in' } }));
    const page = await read(history.GET(request('GET', '/api/history?bot=byte', { headers: await ownerCookie() })));
    expect(page.body.tasks).toHaveLength(1);
    expect(page.body.tasks[0].state).toBe('done');
    expect(page.body.tasks[0].updates.map((item: { text: string }) => item.text)).toEqual(['Blocked in the shader', 'Lamp is in']);
  });

  it('imports history twice without duplicates, check-ins or desk time', async () => {
    const file = {
      bots: {
        byte: {
          tasks: [{
            project: 'office', summary: 'Seed the laptop', started_at: '2026-12-01T10:00:00Z', state: 'done',
            updates: [{ at: '2026-12-01T11:00:00Z', text: 'Wrote the notes' }], screenshots: [],
          }],
        },
      },
    };
    expect((await read(history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'import', ...file } })))).body.imported).toBe(1);
    expect((await read(history.POST(request('POST', '/api/history', { headers: BOT, body: { kind: 'import', ...file } })))).body.imported).toBe(1);
    const page = await read(history.GET(request('GET', '/api/history?bot=byte', { headers: await ownerCookie() })));
    expect(page.body.tasks).toHaveLength(1);
    expect(page.body.tasks[0].updates).toHaveLength(1);
    const live = await read(status.GET(request('GET', '/api/status', { headers: BOT })));
    expect(live.body.bots.byte).toMatchObject({ status: 'idle', updated_at: null });
  });

  it('ignores a stranger rows and unknown import names', async () => {
    await db.exec(`INSERT INTO bot_status (bot_id, status, swarm_level) VALUES ('stranger', 'working', 2)`);
    const live = await read(status.GET(request('GET', '/api/status', { headers: BOT })));
    expect(live.body.bots.stranger).toBeUndefined();
    expect(Object.keys(live.body.bots)).toHaveLength(30);
    await history.POST(request('POST', '/api/history', {
      headers: BOT,
      body: { kind: 'import', bots: { stranger: { tasks: [{ summary: 'Nope', started_at: '2026-12-01T10:00:00Z', state: 'done', updates: [] }] } } },
    }));
    expect((await read(history.GET(request('GET', '/api/history?bot=stranger', { headers: await ownerCookie() })))).code).toBe(400);
  });

  it('stores GitHub activity for a builder and keeps it behind the owner session', async () => {
    await history.POST(request('POST', '/api/history', {
      headers: BOT,
      body: {
        kind: 'sync',
        bots: {
          byte: [{
            type: 'commit', repo: 'office', title: 'Add a lamp',
            url: 'https://github.com/example-owner/office/commit/abc1234', at: '2026-12-01T10:00:00Z',
          }],
        },
      },
    }));
    expect((await read(history.GET(request('GET', '/api/history?bot=byte')))).code).toBe(401);
    const page = await read(history.GET(request('GET', '/api/history?bot=byte', { headers: await ownerCookie() })));
    expect(page.body.repos[0]).toMatchObject({ repo: 'office', title: 'Add a lamp' });
  });
});
