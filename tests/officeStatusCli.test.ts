import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_CONFIG } from './office';

const script = fileURLToPath(new URL('../scripts/office-status.mjs', import.meta.url));
const TOKEN = 'very-secret-token';
const seen: { method: string; url: string; auth: string; bypass: string | string[] | undefined; body: unknown }[] = [];
const answers: Record<string, [number, unknown]> = {};
let server: Server;
let origin = '';
let folder = '';

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'office-status-'));
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const route = `${request.method} ${request.url}`;
      seen.push({ method: request.method!, url: request.url!, auth: request.headers.authorization ?? '', bypass: request.headers['x-vercel-protection-bypass'], body: body ? JSON.parse(body) : null });
      const [status, data] = answers[route] ?? [404, { error: 'not_found' }];
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(folder, { recursive: true });
});
beforeEach(() => {
  seen.length = 0;
});

function run(args: string[], env: Record<string, string> = { OFFICE_URL: origin, OFFICE_BOT_TOKEN: TOKEN }) {
  return new Promise<{ code: number | null; out: string }>((done) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: { PATH: process.env.PATH ?? '', OFFICE_ENV_FILE: join(folder, 'missing.env'), OFFICE_SEEN_DIR: join(folder, 'seen'), OFFICE_SYNC: '0', HOME: folder, OFFICE_CONFIG: FIXTURE_CONFIG, ...env },
    });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (out += chunk));
    child.on('close', (code) => {
      // Whatever happens, this never shows up on a screen.
      expect(out).not.toContain(TOKEN);
      done({ code, out });
    });
  });
}

describe('office-status', () => {
  it('can be run directly, and explains itself', async () => {
    expect(statSync(script).mode & 0o111).toBe(0o111);
    const { code, out } = await run([]);
    expect(code).toBe(0);
    for (const command of ['working', 'idle', 'list', 'whips', 'ack']) expect(out).toContain(`  ${command}`);
    expect((await run(['dance'])).code).toBe(2);
  });

  it('reports work and breaks', async () => {
    answers['POST /api/status'] = [200, { ok: true, bot: { status: 'working', swarm_level: 2, task_summary: 'Fix the lap timer' } }];
    expect(await run(['working', 'byte', 'Fix', 'the lap timer'])).toEqual({ code: 0, out: 'byte         working x2     Fix the lap timer\n' });
    await run(['working', 'byte']);
    await run(['idle', 'byte']);
    expect(seen.map(({ body }) => body)).toEqual([
      { bot_id: 'byte', status: 'working', task_summary: 'Fix the lap timer' },
      { bot_id: 'byte', status: 'working' },
      { bot_id: 'byte', status: 'idle' },
    ]);
    expect(new Set(seen.map(({ auth }) => auth))).toEqual(new Set([`Bearer ${TOKEN}`]));
  });

  it('lists coworkers and whips, and handles whips', async () => {
    answers['GET /api/status'] = [200, { mode: 'live', bots: {
      byte: { status: 'working', swarm_level: 0, task_summary: 'Busy' }, uma: { status: 'idle', swarm_level: 0, task_summary: null, stale: true },
    } }];
    expect((await run(['list'])).out).toBe('byte         working        Busy\numa          idle (stale)\n1 working, 1 idle\n');
    answers['GET /api/whip'] = [200, { events: [{ id: 3, bot_id: 'byte', action: 'swarm', created_at: '2026-01-01T12:00:00.000Z', payload: null }] }];
    expect((await run(['whips'])).out).toBe('#3 byte swarm 2026-01-01T12:00:00.000Z\n');
    answers['POST /api/whip/ack'] = [200, { ok: true, acknowledged: [3, 4] }];
    expect((await run(['ack', '3', '#4'])).out).toBe('Handled: 3, 4\n');
    expect(seen.at(-1)!.body).toEqual({ ids: [3, 4] });
  });

  it.each([['working'], ['idle'], ['ack'], ['ack', 'x']])('asks for what is missing: %s %s', async (...args) => {
    expect((await run(args)).code).toBe(1);
    expect(seen).toEqual([]);
  });

  it('reads the secrets file, lets the environment win, and touches nothing else in there', async () => {
    const file = join(folder, 'secrets.env');
    writeFileSync(file, `# notes\nDATABASE_URL=postgres://hidden\nexport OFFICE_BOT_TOKEN="${TOKEN}"\nOFFICE_URL=http://127.0.0.1:1\n`);
    answers['GET /api/whip'] = [200, { events: [] }];
    expect(await run(['whips'], { OFFICE_ENV_FILE: file, OFFICE_URL: origin })).toEqual({ code: 0, out: 'No whips waiting.\n' });
    expect(seen[0]!.auth).toBe(`Bearer ${TOKEN}`);
    const offline = await run(['whips'], { OFFICE_ENV_FILE: file });
    expect(offline).toMatchObject({ code: 1, out: expect.stringContaining('did not answer') });
    expect(offline.out).not.toContain('hidden');
  });

  it('sends the Vercel bypass header only when the secret is set', async () => {
    const secret = 'very-secret-bypass';
    const env = { OFFICE_URL: origin, OFFICE_BOT_TOKEN: TOKEN };
    const file = join(folder, 'bypass.env');
    writeFileSync(file, `VERCEL_AUTOMATION_BYPASS_SECRET=${secret}\n`);
    answers['GET /api/whip'] = [200, { events: [] }];
    answers['POST /api/status'] = [200, { ok: true, bot: { status: 'idle', swarm_level: 0 } }];
    const results = [
      await run(['whips'], { ...env, VERCEL_AUTOMATION_BYPASS_SECRET: secret }),
      await run(['idle', 'byte'], { ...env, VERCEL_AUTOMATION_BYPASS_SECRET: secret }),
      await run(['whips'], { ...env, OFFICE_ENV_FILE: file }),
      await run(['whips'], env),
    ];
    expect(seen.map(({ bypass }) => bypass)).toEqual([secret, secret, secret, undefined]);
    for (const { code, out } of results) {
      expect(code).toBe(0);
      expect(out).not.toContain(secret);
    }
  });

  it('fails politely', async () => {
    answers['GET /api/whip'] = [401, { error: 'unauthorized' }];
    expect(await run(['whips'])).toMatchObject({ code: 1, out: expect.stringContaining('did not accept') });
    expect(await run(['whips'], { OFFICE_URL: origin })).toMatchObject({ code: 1, out: 'OFFICE_BOT_TOKEN is not set.\n' });
    const open = await run(['whips'], { OFFICE_URL: 'http://office.test', OFFICE_BOT_TOKEN: TOKEN });
    expect(open).toMatchObject({ code: 1, out: expect.stringContaining('https://') });
  });
});
