import { FIXTURE_CONFIG } from './office';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../api/auth';
import * as history from '../api/history';
import * as status from '../api/status';
import * as whip from '../api/whip';
import { parseSeenAt } from '../api/_lib/status';
import { STAFF, STAFF_ORDER } from '../src/content/staff';
import { db, emptyOffice } from './officeDb';

vi.mock('@neondatabase/serverless', () => import('./officeDb'));

const TOKEN = 'bot-token';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

type Handler = (request: Request) => Promise<Response>;
type Bot = { status: string; task_summary: string | null; swarm_level: number; updated_at: string | null };
const HANDLERS: Record<string, Handler> = {
  'GET /api/status': status.GET, 'POST /api/status': status.POST, 'POST /api/whip': whip.POST, 'GET /api/whip': whip.GET,
  'POST /api/history': history.POST, 'GET /api/history': history.GET,
};
let ownerCookie = '';

async function ask(method: string, path: string, body?: object) {
  const route = path.split('?')[0]!;
  const headers: Record<string, string> = method === 'GET' && route.startsWith('/api/status') && ownerCookie
    ? { Cookie: ownerCookie }
    : { Authorization: `Bearer ${TOKEN}` };
  const response = await HANDLERS[`${method} ${route}`]!(new Request(`https://office.test${path}`, {
    method, headers, ...(body ? { body: JSON.stringify(body) } : {}),
  }));
  return { code: response.status, body: await response.json() };
}
const checkIn = (body: object) => ask('POST', '/api/status', { bot_id: 'byte', status: 'working', ...body });
const bot = async (id = 'byte'): Promise<Bot> => (await ask('GET', '/api/status')).body.bots[id];
const minutesAgo = async (id?: string): Promise<number> => Math.round((Date.now() - Date.parse((await bot(id)).updated_at!)) / MINUTE);

beforeAll(async () => {
  vi.stubEnv('OFFICE_OWNER_PASSCODE', 'open sesame');
  vi.stubEnv('OFFICE_SESSION_SECRET', 'test-session');
  vi.stubEnv('OFFICE_BOT_TOKEN', TOKEN);
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  vi.stubEnv('OFFICE_WHIP_WEBHOOK_URL', '');
  const login = await auth.POST(new Request('https://office.test/api/auth', {
    method: 'POST', body: JSON.stringify({ passcode: 'open sesame' }),
  }));
  ownerCookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
});
beforeEach(emptyOffice);
afterAll(async () => {
  vi.unstubAllEnvs();
  await db.close();
});

describe('a chat with the owner, on a real database', () => {
  it('keeps a coworker at the desk for 8 hours from the time of the chat', async () => {
    expect((await checkIn({ seen_at: ago(7.9 * HOUR) })).body).toMatchObject({ ok: true, applied: true, bot: { status: 'working' } });
    expect(await bot()).toMatchObject({ status: 'working' });
    expect((await ask('POST', '/api/status', { bot_id: 'cleo', status: 'working', seen_at: ago(8.1 * HOUR) })).body.bot).toMatchObject({ status: 'idle', stale: true });
    expect(await bot('cleo')).toMatchObject({ status: 'idle' });
  });

  it('never lets an older chat replace a newer check-in, in whatever order they arrive', async () => {
    await checkIn({ seen_at: ago(2 * HOUR) });
    expect((await checkIn({ seen_at: ago(5 * HOUR) })).body).toMatchObject({ ok: true, applied: false, bot: { status: 'working' } });
    expect(await minutesAgo()).toBe(120);
    const same = ago(HOUR);
    expect((await checkIn({ seen_at: same })).body.applied).toBe(true);
    expect((await checkIn({ seen_at: same })).body.applied).toBe(false);
    expect(await minutesAgo()).toBe(60);
    await checkIn({ task_summary: 'Fixing the lap timer' });
    expect((await checkIn({ seen_at: ago(MINUTE) })).body.applied).toBe(false);
    expect(await bot()).toMatchObject({ status: 'working', task_summary: 'Fixing the lap timer' });
    await checkIn({ status: 'idle' });
    expect((await checkIn({ seen_at: ago(MINUTE) })).body.applied).toBe(false);
    expect(await bot()).toMatchObject({ status: 'idle' });
  });

  it('shows no old task after a chat, and still keeps it for a plain check-in', async () => {
    await checkIn({ task_summary: 'Old job' });
    await checkIn({});
    expect((await bot()).task_summary).toBe('Old job');
    await checkIn({ seen_at: new Date().toISOString() });
    expect(await bot()).toMatchObject({ status: 'working', task_summary: null });
  });

  it('forgives a clock that is a little fast, and refuses the future', async () => {
    const early = await checkIn({ seen_at: ago(-2 * MINUTE) });
    expect(early.code).toBe(200);
    expect(Date.parse(early.body.bot.updated_at)).toBeLessThanOrEqual(Date.now());
    expect((await checkIn({ seen_at: ago(-10 * MINUTE) })).code).toBe(400);
  });

  it.each([null, '', 5, 'yesterday', '2026-12-28', '2026-12-28T19:31:00', '2026-13-01T00:00:00Z', '0001-01-01T00:00:00Z'])('refuses %j as a time', async (time) => {
    expect(parseSeenAt(time)).toBeNull();
    expect((await checkIn({ seen_at: time })).code).toBe(400);
    expect((await bot()).updated_at).toBeNull();
  });

  it('reads time zones, and only takes a time for work', async () => {
    const now = Date.parse('2026-12-29T04:00:00Z');
    expect(parseSeenAt('2026-12-28T19:31:00-08:00', now)?.toISOString()).toBe('2026-12-29T03:31:00.000Z');
    expect((await checkIn({ status: 'idle', seen_at: ago(HOUR) })).code).toBe(400);
  });
});

describe('a new task, on a real database', () => {
  const task = (extra: object = {}) => checkIn({ new_task: true, ...extra });
  const taskId = async (id?: string): Promise<number | undefined> => ((await bot(id)) as { new_task_id?: number }).new_task_id;
  const age = (minutes: number) => db.exec(`UPDATE whip_events SET created_at = created_at - interval '${minutes} minutes'`);

  it('has a higher number every time, also for someone at the desk already, and chats have none', async () => {
    await checkIn({ seen_at: ago(0) });
    expect(await taskId()).toBeUndefined();
    expect((await task({ seen_at: ago(60_000) })).body).toMatchObject({ ok: true, new_task: true, bot: { status: 'working' } });
    const first = (await taskId())!;
    expect(first).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) expect((await checkIn({ seen_at: ago(0) })).body.new_task).toBe(false);
    await checkIn({});
    expect(await taskId()).toBe(first);
    expect((await task()).body.new_task).toBe(true);
    expect(await taskId()).toBeGreaterThan(first);
    expect(await taskId('cleo')).toBeUndefined();
  });

  it('counts as a check-in and clears an old summary', async () => {
    await checkIn({ task_summary: 'Old job' });
    await task();
    expect(await bot()).toMatchObject({ status: 'working', task_summary: null });
    expect(await minutesAgo()).toBe(0);
  });

  it('is one task when the same call comes twice', async () => {
    const at = ago(0);
    expect((await task({ seen_at: at })).body.new_task).toBe(true);
    const first = await taskId();
    expect((await task({ seen_at: at })).body.new_task).toBe(false);
    expect((await task({ seen_at: ago(5000) })).body.new_task).toBe(false);
    expect(await taskId()).toBe(first);
    expect((await task({ seen_at: ago(20_000) })).body.new_task).toBe(true);
  });

  it('shows nothing for a task from the past, which still counts for the 8 hours', async () => {
    expect((await task({ seen_at: ago(3 * HOUR) })).body).toMatchObject({ applied: true, new_task: false, bot: { status: 'working' } });
    expect(await taskId()).toBeUndefined();
    expect(await minutesAgo()).toBe(180);
  });

  it('is news for half an hour', async () => {
    await task();
    await age(29);
    expect(await taskId()).toBeGreaterThan(0);
    await age(2);
    expect(await taskId()).toBeUndefined();
    expect(await bot()).toMatchObject({ status: 'working' });
  });

  it('never turns up among the whips, and a whip cannot pretend to be a task', async () => {
    await task();
    await ask('POST', '/api/whip', { bot_id: 'cleo' });
    expect((await ask('GET', '/api/whip')).body.events).toMatchObject([{ bot_id: 'cleo', action: 'swarm' }]);
    expect((await ask('POST', '/api/whip', { bot_id: 'byte', action: 'office.task' })).code).toBe(400);
  });

  it.each([{ new_task: 'Buy milk' }, { new_task: 1 }, { new_task: null }, { new_task: true, status: 'idle' }])('refuses %j', async (body) => {
    expect((await checkIn(body)).code).toBe(400);
    expect((await bot()).updated_at).toBeNull();
  });
});

describe('the whip, on a real database', () => {
  it('boosts someone who had a chat hours ago, without adding time at the desk', async () => {
    await checkIn({ seen_at: ago(7 * HOUR) });
    for (const level of [1, 2, 3, 4, 5, 5]) {
      expect((await ask('POST', '/api/whip', { bot_id: 'byte' })).body).toMatchObject({ mode: 'live', swarm_level: level });
    }
    expect(await bot()).toMatchObject({ status: 'working', swarm_level: 5 });
    expect(await minutesAgo()).toBe(420);
    await checkIn({ seen_at: ago(0) });
    expect(await bot()).toMatchObject({ swarm_level: 5 });
  });

  it('records the whip for someone on a break, but brings nobody back to the desk', async () => {
    await checkIn({ seen_at: ago(9 * HOUR) });
    for (const id of ['byte', 'cleo']) {
      expect((await ask('POST', '/api/whip', { bot_id: id })).body).toMatchObject({ mode: 'live', swarm_level: 0 });
      expect(await bot(id)).toMatchObject({ status: 'idle', swarm_level: 0 });
    }
    expect((await db.query('SELECT bot_id FROM whip_events ORDER BY id')).rows).toEqual([{ bot_id: 'byte' }, { bot_id: 'cleo' }]);
    await checkIn({ seen_at: ago(0) });
    expect(await bot()).toMatchObject({ status: 'working', swarm_level: 0 });
  });
});

const script = fileURLToPath(new URL('../scripts/office-status.mjs', import.meta.url));

describe('office-status seen', () => {
  let server: Server;
  let origin = '';
  let folder = '';
  let requests: { route: string; body: Record<string, unknown> | null }[] = [];
  /** How this office treats a request. */
  let office: 'new' | 'old' | 'slow' | 'broken' = 'new';
  /** Ends the request of a slow office for good, so nothing tries again in the middle of another test. */
  let hangUp = (): void => undefined;

  beforeAll(async () => {
    server = createServer((request, response) => {
      let text = '';
      request.on('data', (chunk) => (text += chunk));
      request.on('end', async () => {
        const body = text ? JSON.parse(text) : null;
        requests.push({ route: `${request.method} ${request.url}`, body });
        if (office === 'slow') {
          hangUp = () => response.writeHead(400).end('{}');
          return;
        }
        if (office === 'broken') {
          response.writeHead(400).end('{}');
          return;
        }
        // The office from before this rule had never heard of seen_at.
        if (office === 'old' && body) {
          delete body.seen_at;
          delete body.new_task;
        }
        const path = (request.url ?? '').split('?')[0]!;
        if (!HANDLERS[`${request.method} ${path}`]) {
          response.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'not_found' }));
          return;
        }
        const answer = await ask(request.method!, request.url ?? path, body ?? undefined);
        if (office === 'old') {
          delete answer.body.acceptsSeenAt;
          delete answer.body.new_task;
        }
        response.writeHead(answer.code, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
    folder = mkdtempSync(join(tmpdir(), 'office-seen-'));
    requests = [];
    office = 'new';
  });

  const environment = (extra: Record<string, string> = {}) => ({
    PATH: process.env.PATH ?? '', HOME: folder, OFFICE_SEEN_DIR: join(folder, 'seen'), OFFICE_SYNC: '0', OFFICE_CONFIG: FIXTURE_CONFIG,
    OFFICE_ENV_FILE: join(folder, 'missing.env'), OFFICE_URL: origin, OFFICE_BOT_TOKEN: TOKEN, ...extra,
  });
  function run(args: string[], extra: Record<string, string> = {}) {
    return new Promise<{ code: number | null; out: string; ms: number }>((done) => {
      const start = performance.now();
      const child = spawn(process.execPath, [script, ...args], { env: environment(extra) });
      let out = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (out += chunk));
      // Only comes once every process that holds the pipes is gone.
      child.on('close', (code) => {
        expect(out).not.toContain(TOKEN);
        done({ code, out, ms: performance.now() - start });
      });
    });
  }
  const record = (): Record<string, string>[] => {
    const file = join(folder, 'seen', 'log.jsonl');
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
  };
  const until = (check: () => void | Promise<void>) => vi.waitFor(check, { timeout: 5000, interval: 25 });

  it('knows all 35 by id, by name and by nickname, and prefers a name without spaces', async () => {
    const { code, out } = await run(['names']);
    expect(code).toBe(0);
    const lines = out.trimEnd().split('\n').map((line) => line.split(/ {2,}/));
    expect(lines).toHaveLength(30);
    const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const owners = new Map<string, string>();
    lines.forEach(([best = '', others = ''], i) => {
      const id = STAFF_ORDER[i]!;
      const names = [best, ...others.split(', ').filter(Boolean)].map(plain);
      expect(best).toMatch(/^[a-z-]+$/);
      expect(names).toEqual(expect.arrayContaining([plain(id), plain(STAFF[id]!.name)]));
      for (const name of names) {
        expect(owners.get(name) ?? id, name).toBe(id);
        owners.set(name, id);
      }
    });
  });

  it.each([
    [['bytebot'], 'byte'], [['Byte'], 'byte'], [['BYTE BOT'], 'byte'], [['supernova'], 'nova'], [['super-nova'], 'nova'],
    [['Super Nova'], 'nova'], [['Super', 'Nova'], 'nova'], [['C.L.E.O.'], 'cleo'], [['dot'], 'dot'],
    [['pxbot'], 'pixel'], [['px-bot'], 'pixel'], [['Pixel'], 'pixel'], [['g-g'], 'gigi'], [['H'], 'hal'],
  ])('takes %j for %s', async (name, id) => {
    expect((await run(['seen', ...name, '--wait'])).code).toBe(0);
    expect(requests).toEqual([{ route: 'POST /api/status', body: { bot_id: id, status: 'working', seen_at: expect.any(String) } }]);
    expect(await bot(id)).toMatchObject({ status: 'working', task_summary: null });
  });

  it('takes the same names for the other commands', async () => {
    expect((await run(['working', 'bytebot', 'Fix it'])).out).toBe('byte         working        Fix it\n');
    expect((await run(['idle', 'Super Nova'])).out).toBe('nova         idle\n');
  });

  it('reports in the background, and leaves nothing for the caller to wait for', async () => {
    office = 'slow';
    const { code, out, ms } = await run(['seen', 'bytebot']);
    expect(code).toBe(0);
    expect(out).toMatch(/^Byte seen at \S+Z\n$/);
    // The office never answers this one, and the command would wait 15 seconds for it.
    expect(ms).toBeLessThan(4000);
    await until(() => expect(requests).toHaveLength(1));
    hangUp();
    await until(() => expect(record()).toHaveLength(2));
  });

  it('also finishes for a shell that runs it in the background and reads the pipe to the end', () => {
    office = 'slow';
    const shell = spawnSync('sh', ['-c', `"${process.execPath}" "${script}" seen cleo & wait; echo done`], {
      env: environment({ OFFICE_URL: 'http://127.0.0.1:1' }), encoding: 'utf8', timeout: 4000,
    });
    expect(shell.error).toBeUndefined();
    expect(shell.stdout).toMatch(/^Cleo seen at \S+\ndone\n$/);
  });

  it('puts the coworker at the desk and notes how it went', async () => {
    await run(['seen', 'bytebot']);
    await until(async () => expect(await bot()).toMatchObject({ status: 'working' }));
    await until(() => expect(record()).toEqual([
      { bot: 'byte', at: expect.any(String), kind: 'seen' }, { bot: 'byte', at: expect.any(String), result: 'sent' },
    ]));
  });

  it.each([
    [['seen']], [['seen', 'bob']], [['seen', 'constructor']], [['seen', '--at']], [['seen', 'cleo', '--at', 'noon']], [['seen', 'cleo', '--at']],
    [['seen', 'cleo', '--at', '2026-12-28T19:31:00']], [['seen', 'cleo', '--at', '2099-01-01T00:00:00Z']], [['seen', 'cleo', '--loud']],
  ])('explains itself but never fails the caller: %j', async (args) => {
    const { code, out } = await run(args);
    expect(code).toBe(0);
    expect(out).toMatch(/\w/);
    expect(record()).toEqual([]);
    expect(requests).toEqual([]);
    expect((await run(['seen', '--wait', ...args.slice(1)])).code).toBe(1);
  });

  it('never fails without a network, settings or a place for the record', async () => {
    expect((await run(['seen', 'cleo'], { OFFICE_URL: 'http://127.0.0.1:1' })).code).toBe(0);
    expect((await run(['seen', 'cleo'], { OFFICE_URL: '' })).code).toBe(0);
    expect(await run(['seen', 'cleo'], { OFFICE_SEEN_DIR: '/dev/null/seen' })).toMatchObject({ code: 0, out: expect.stringContaining('could not be recorded') });
    await until(() => expect(requests).toHaveLength(1));
    expect((await run(['seen', 'cleo', '--wait'], { OFFICE_URL: 'http://127.0.0.1:1' }))).toMatchObject({ code: 1, out: expect.stringContaining('did not answer') });
    office = 'broken';
    expect((await run(['seen', 'cleo'])).code).toBe(0);
    await until(() => expect(requests).toHaveLength(2));
    expect((await run(['seen', 'cleo', '--wait'])).code).toBe(1);
  });

  it('sends the time of an earlier chat, in either spelling', async () => {
    const at = ago(3 * HOUR);
    await run(['seen', 'dot', '--at', at, '--wait']);
    await run(['seen', `--at=${ago(4 * HOUR)}`, 'cleo', '--wait']);
    expect([await minutesAgo('dot'), await minutesAgo('cleo')]).toEqual([180, 240]);
    expect((await run(['seen', 'dot', '--at', ago(5 * HOUR), '--wait'])).out).toContain('the office has this one or a newer one');
    expect(await minutesAgo('dot')).toBe(180);
  });

  it('keeps an earlier chat to itself while the office would mistake it for a new one, and replays it later', async () => {
    office = 'old';
    const at = ago(3 * HOUR);
    expect(await run(['seen', 'bytebot', '--at', at, '--wait'])).toMatchObject({ code: 0, out: expect.stringContaining('waiting') });
    await run(['seen', 'bytebot', '--at', ago(6 * HOUR), '--wait']);
    await run(['seen', 'cleo', '--at', ago(2 * HOUR), '--wait']);
    expect((await run(['replay']))).toMatchObject({ code: 1, out: expect.stringContaining('Nothing was sent') });
    expect(requests.every(({ route }) => route === 'GET /api/status')).toBe(true);
    // A chat that is going on right now is safe to send, because that office uses the current time anyway.
    await run(['seen', 'uma', '--wait']);
    expect(await bot('uma')).toMatchObject({ status: 'working' });

    office = 'new';
    await ask('POST', '/api/status', { bot_id: 'cleo', status: 'working', seen_at: ago(HOUR) });
    expect((await run(['record'])).out).toMatch(new RegExp(`Byte +seen ${at} +waiting`));
    const replay = await run(['replay']);
    expect(replay).toMatchObject({ code: 0, out: expect.stringContaining('Replayed 3.') });
    expect([await minutesAgo('byte'), await minutesAgo('cleo'), await minutesAgo('uma')]).toEqual([180, 60, 0]);
    expect((await run(['record'])).out).toMatch(new RegExp(`Byte +seen ${at} +sent`));
    await run(['replay']);
    expect(await minutesAgo('byte')).toBe(180);
  });

  describe('and office-status task', () => {
    const tasks = async () => (await db.query('SELECT bot_id FROM whip_events ORDER BY id')).rows;

    it('reports a new task in the background, without a word about it', async () => {
      const { code, out, ms } = await run(['task', 'Super', 'Nova']);
      expect([code, out]).toEqual([0, expect.stringMatching(/^Nova got a new task at \S+Z\n$/)]);
      expect(ms).toBeLessThan(4000);
      await until(() => expect(record()).toEqual([
        { bot: 'nova', at: expect.any(String), kind: 'task' }, { bot: 'nova', at: expect.any(String), result: 'sent' },
      ]));
      expect(requests).toEqual([{ route: 'POST /api/status', body: { bot_id: 'nova', status: 'working', seen_at: expect.any(String), new_task: true } }]);
      expect(await tasks()).toEqual([{ bot_id: 'nova' }]);
    });

    it('lets go of the caller and its pipes while the office is slow', async () => {
      office = 'slow';
      const { code, ms } = await run(['task', 'cleo']);
      expect(code).toBe(0);
      expect(ms).toBeLessThan(4000);
      await until(() => expect(requests).toHaveLength(1));
      hangUp();
      await until(() => expect(record()).toHaveLength(2));
    });

    it.each([[['task']], [['task', 'bob']], [['task', 'cleo', '--at', 'noon']]])('never fails the caller: %j', async (args) => {
      expect((await run(args)).code).toBe(0);
      expect((await run([...args, '--wait'])).code).toBe(1);
      expect(record()).toEqual([]);
    });

    it('causes no reaction for an earlier task or a replay', async () => {
      await run(['task', 'dot', '--at', ago(2 * MINUTE), '--wait']);
      expect(requests.at(-1)!.body).not.toHaveProperty('new_task');
      expect(await tasks()).toEqual([]);
      expect(await minutesAgo('dot')).toBe(2);

      // The office was away for this one, and is back a moment later.
      expect((await run(['task', 'uma', '--wait'], { OFFICE_URL: 'http://127.0.0.1:1' })).code).toBe(1);
      expect((await run(['record'])).out).toMatch(/Uma +task \S+ +failed/);
      expect((await run(['replay'])).out).toContain('Replayed 2.');
      expect(await bot('uma')).toMatchObject({ status: 'working' });
      expect(await tasks()).toEqual([]);
    });

    it('is a plain check-in for an office that does not know tasks yet', async () => {
      office = 'old';
      expect(await run(['task', 'bytebot', '--wait'])).toMatchObject({ code: 0, out: expect.stringContaining('sent as a chat') });
      expect(await bot()).toMatchObject({ status: 'working' });
      expect((await run(['task', 'cleo', '--at', ago(HOUR), '--wait'])).out).toContain('waiting');
      expect(await bot('cleo')).toMatchObject({ status: 'idle' });
      office = 'new';
      await run(['replay']);
      expect(await minutesAgo('cleo')).toBe(60);
      expect(await tasks()).toEqual([]);
    });
  });

  it('survives a damaged record, and says when a replay did not get through', async () => {
    expect((await run(['replay'])).out).toBe('Nothing recorded on this machine.\n');
    mkdirSync(join(folder, 'seen'));
    writeFileSync(join(folder, 'seen', 'log.jsonl'), `{"bot":"byte","at"\nnull\n{"bot":"bob","at":"${ago(0)}"}\n{"bot":"dot","at":"${ago(HOUR)}"}\n`);
    expect(await run(['replay'])).toMatchObject({ code: 0, out: expect.stringContaining('Replayed 1.') });
    expect(await run(['replay'], { OFFICE_URL: 'http://127.0.0.1:1' })).toMatchObject({ code: 1 });
  });

});
