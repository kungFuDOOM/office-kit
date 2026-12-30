import { FIXTURE_CONFIG } from './office';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../api/auth';
import * as history from '../api/history';
import * as status from '../api/status';
import { db, emptyOffice } from './officeDb';

vi.mock('@neondatabase/serverless', () => import('./officeDb'));

const TOKEN = 'bot-token';
const PASSCODE = 'open sesame';
const script = fileURLToPath(new URL('../scripts/office-status.mjs', import.meta.url));
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

type Handler = (request: Request) => Promise<Response>;
const HANDLERS: Record<string, Handler> = {
  'GET /api/status': status.GET,
  'POST /api/status': status.POST,
  'GET /api/history': history.GET,
  'POST /api/history': history.POST,
};

let server: Server;
let origin = '';
let folder = '';
let ownerCookie = '';

beforeAll(async () => {
  vi.stubEnv('OFFICE_OWNER_PASSCODE', PASSCODE);
  vi.stubEnv('OFFICE_SESSION_SECRET', 'test-session');
  vi.stubEnv('OFFICE_BOT_TOKEN', TOKEN);
  vi.stubEnv('DATABASE_URL', 'postgresql://user:hidden@db.test/office');
  const login = await auth.POST(new Request('https://office.test/api/auth', {
    method: 'POST', body: JSON.stringify({ passcode: PASSCODE }),
  }));
  ownerCookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk as Buffer));
    request.on('end', async () => {
      const path = request.url ?? '/';
      const route = path.split('?')[0]!;
      const handler = HANDLERS[`${request.method} ${route}`];
      if (!handler) {
        response.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'not_found' }));
        return;
      }
      const raw = Buffer.concat(chunks);
      const headers: Record<string, string> = {};
      if (request.headers.authorization) headers.Authorization = request.headers.authorization;
      if (request.headers.cookie) headers.Cookie = request.headers.cookie;
      if (raw.length) headers['Content-Type'] = 'application/json';
      const answer = await handler(new Request(`https://office.test${path}`, {
        method: request.method, headers, ...(raw.length ? { body: raw } : {}),
      }));
      response.writeHead(answer.status, { 'Content-Type': 'application/json' }).end(await answer.text());
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(async () => {
  await emptyOffice();
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = mkdtempSync(join(tmpdir(), 'office-cli-'));
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  vi.unstubAllEnvs();
  await db.close();
});

function run(args: string[], path = process.env.PATH ?? '') {
  return new Promise<{ code: number | null; out: string }>((done) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: {
        PATH: path,
        HOME: folder,
        OFFICE_SEEN_DIR: join(folder, 'seen'),
        OFFICE_ENV_FILE: join(folder, 'missing.env'),
        OFFICE_URL: origin,
        OFFICE_BOT_TOKEN: TOKEN,
        OFFICE_SYNC: '0',
        OFFICE_CONFIG: FIXTURE_CONFIG,
      },
    });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (out += chunk));
    child.on('close', (code) => done({ code, out }));
  });
}

async function historyOf(bot = 'byte') {
  const response = await history.GET(new Request(`https://office.test/api/history?bot=${bot}`, {
    headers: { Cookie: ownerCookie },
  }));
  return response.json();
}

async function statusOf(bot = 'byte') {
  const response = await status.GET(new Request('https://office.test/api/status', {
    headers: { Authorization: `Bearer ${TOKEN}` },
  }));
  return (await response.json()).bots[bot];
}

describe('office-status history, through the real CLI and API', () => {
  it('keeps a task summary in history and out of the bot status', async () => {
    expect((await run(['task', 'bytebot', 'Sketch a fictional login form', '--wait'])).code).toBe(0);
    expect(await statusOf()).toMatchObject({ status: 'working', task_summary: null });
    expect((await historyOf()).tasks[0]).toMatchObject({ summary: 'Sketch a fictional login form', state: 'in_progress' });
  });

  it('does not let a bare task hide the last real one, and a later update attaches to the new job', async () => {
    await run(['task', 'bytebot', 'First real job', '--wait']);
    await run(['task', 'bytebot', '--wait']);
    expect((await historyOf()).tasks[0].summary).toBe('First real job');
    await run(['update', 'bytebot', 'Started the next job', '--wait']);
    const page = await historyOf();
    expect(page.tasks[0].updates.map((item: { text: string }) => item.text)).toContain('Started the next job');
    expect(page.tasks.some((task: { summary: string | null }) => task.summary === 'First real job')).toBe(true);
  });

  it('starts a new job a few seconds after done', async () => {
    await run(['task', 'bytebot', 'Job A', '--wait']);
    await run(['done', 'bytebot', '--wait']);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await run(['task', 'bytebot', 'Job B', '--wait']);
    const page = await historyOf();
    expect(page.tasks).toHaveLength(2);
    expect(page.tasks[0]).toMatchObject({ summary: 'Job B', state: 'in_progress' });
    expect(page.tasks[1]).toMatchObject({ summary: 'Job A', state: 'done' });
  });

  it('keeps a real task visible after six bare tasks', async () => {
    await run(['task', 'bytebot', 'Real seeded job', '--wait']);
    for (let i = 0; i < 6; i++) await run(['task', 'bytebot', '--wait']);
    const page = await historyOf();
    expect(page.tasks.some((task: { summary: string | null }) => task.summary === 'Real seeded job')).toBe(true);
  });

  it('imports a done task with a screenshot once, and honors a later done state', async () => {
    mkdirSync(join(folder, 'shots'));
    writeFileSync(join(folder, 'shots', 'one.png'), PNG);
    const file = join(folder, 'seed.json');
    const seed = (state: 'in_progress' | 'done') => writeFileSync(file, JSON.stringify({
      bots: {
        byte: {
          tasks: [{
            project: 'Sample Arcade', summary: 'Seed the laptop', started_at: '2026-12-01T10:00:00Z', state,
            updates: [{ at: '2026-12-01T11:00:00Z', text: 'Wrote the notes' }],
            screenshots: ['shots/one.png'],
          }],
        },
      },
    }));
    seed('in_progress');
    const first = await run(['import', file]);
    expect(first.code).toBe(0);
    expect((await run(['import', file])).code).toBe(0);
    // A machine without an image tool cannot attach it. CI installs one, so there it always has to arrive.
    const attached = process.env.CI || !first.out.includes('no image tool') ? 1 : 0;
    let page = await historyOf();
    expect(page.tasks).toHaveLength(1);
    expect(page.tasks[0].shots).toHaveLength(attached);
    expect(page.tasks[0].state).toBe('in_progress');
    seed('done');
    expect((await run(['import', file])).code).toBe(0);
    page = await historyOf();
    expect(page.tasks).toHaveLength(1);
    expect(page.tasks[0].state).toBe('done');
    seed('in_progress');
    expect((await run(['import', file])).code).toBe(0);
    page = await historyOf();
    expect(page.tasks[0].state).toBe('done');
    expect((await statusOf()).status).toBe('idle');
  });

  it('reports an unknown coworker on import', async () => {
    const file = join(folder, 'bad.json');
    writeFileSync(file, JSON.stringify({ bots: { nobody: { tasks: [] } } }));
    expect(await run(['import', file])).toMatchObject({ code: 1, out: expect.stringContaining('Unknown coworker') });
  });

  it('says so when no image tool is installed, and still records the update', async () => {
    writeFileSync(join(folder, 'one.png'), PNG);
    await run(['task', 'bytebot', 'Keep going', '--wait']);
    // Nothing can be found on an empty folder as PATH. The CLI itself is started by its full path.
    const result = await run(['update', 'bytebot', 'Still working', '--shot', join(folder, 'one.png'), '--wait'], folder);
    expect(result.code).toBe(0);
    expect(result.out).toContain('skipped screenshot');
    expect(result.out).toContain('no image tool');
    const page = await historyOf();
    expect(page.tasks[0].shots).toHaveLength(0);
    expect(page.tasks[0].updates.map((item: { text: string }) => item.text)).toContain('Still working');
  });

  it('skips an unreadable screenshot and still records the update', async () => {
    await run(['task', 'bytebot', 'Keep going', '--wait']);
    const result = await run(['update', 'bytebot', 'Still working', '--shot', join(folder, 'missing.png'), '--wait']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('skipped screenshot');
    expect((await historyOf()).tasks[0].updates.map((item: { text: string }) => item.text)).toContain('Still working');
  });
});
