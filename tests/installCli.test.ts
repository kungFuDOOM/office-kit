import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/install-office-status.sh', import.meta.url));
let home = '';

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'office-install-'));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function run(command: string, args: string[], env: Record<string, string> = {}) {
  const { status, stdout, stderr } = spawnSync(command, args, {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '', HOME: home, ...env },
  });
  return { code: status, out: `${stdout}${stderr}` };
}
const install = (args: string[] = [], env: Record<string, string> = {}) => run('sh', [script, ...args], env);
const bin = (name: string) => join(home, '.local', 'bin', name);

describe.skipIf(process.platform === 'win32')('install-office-status.sh', () => {
  it('installs office-status by default, and removes it again', () => {
    expect(install().code).toBe(0);
    expect(lstatSync(bin('office-status')).isSymbolicLink()).toBe(true);
    expect(run(bin('office-status'), ['list']).out).toContain('OFFICE_URL is not set.');
    expect(install(['uninstall']).code).toBe(0);
    expect(existsSync(bin('office-status'))).toBe(false);
  });

  it.each([
    ['--name', ['--name', 'second-status'], {}],
    ['OFFICE_STATUS_NAME', [], { OFFICE_STATUS_NAME: 'second-status' }],
  ] as const)('keeps a second office apart with %s', (_how, args, env) => {
    install();
    expect(install([...args], env).code).toBe(0);
    // The first office has one address, the second another, and each command reads its own.
    writeFileSync(join(home, '.office-status.env'), 'OFFICE_URL=http://first.example.invalid\nOFFICE_BOT_TOKEN=a\n');
    writeFileSync(join(home, '.second-status.env'), 'OFFICE_URL=not-an-address\nOFFICE_BOT_TOKEN=b\n');
    expect(run(bin('second-status'), ['list']).out).toContain('OFFICE_URL is not a web address.');
    expect(run(bin('office-status'), ['list']).out).toContain('OFFICE_URL has to start with https://');

    expect(install(['uninstall', ...args], env).code).toBe(0);
    expect(existsSync(bin('second-status'))).toBe(false);
    expect(existsSync(bin('office-status'))).toBe(true);
  });

  it.each(['../office', 'a b', '-x', '.hidden', 'x$(id)', ''])('refuses the name %j', (name) => {
    expect(install([`--name=${name}`]).code).toBe(2);
    expect(existsSync(join(home, '.local'))).toBe(false);
  });
});
