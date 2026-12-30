import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAccess, LiveClient, POLL_MS, unlock } from '../src/live/client';
import { parseLiveStatus } from '../src/live/status';

const reply = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
const page = (status = 200): Response => new Response('<!doctype html><title>Office</title>', { status });
const office = (swarm = 0) => ({
  mode: 'live',
  staleAfterMinutes: 20,
  bots: { byte: { status: 'working', task_summary: 'Busy', swarm_level: swarm, updated_at: null } },
});
const locked = { error: 'unauthorized', authRequired: true };

describe('reading the status', () => {
  it('takes the live answer and tidies it up', () => {
    const bots = parseLiveStatus({
      mode: 'live',
      bots: {
        a: { status: 'working', task_summary: '  Hi ', swarm_level: 99 },
        b: { status: 'idle', task_summary: '', swarm_level: 3 },
        c: { status: 'asleep' },
        d: null,
      },
    });
    expect([...bots!]).toEqual([
      ['a', { status: 'working', task: 'Hi', swarm: 5 }],
      ['b', { status: 'idle', task: null, swarm: 0 }],
    ]);
  });

  it('takes the number of a new task, and nothing else in its place', () => {
    const task = (new_task_id: unknown) => parseLiveStatus({ mode: 'live', bots: { a: { status: 'working', new_task_id } } })!.get('a')!.newTask;
    expect(task(7)).toBe(7);
    for (const odd of [undefined, null, 0, -1, 1.5, '7', {}]) expect(task(odd)).toBeUndefined();
  });

  it.each([null, [], 'x', {}, { mode: 'live' }, { mode: 'live', bots: {} }, { ...office(), mode: 'demo' }])(
    'does not take %j for a live office', (raw) => expect(parseLiveStatus(raw)).toBeNull(),
  );
});

describe('the door', () => {
  it.each([
    ['locked', () => reply({ authRequired: true, authenticated: false })],
    ['open', () => reply({ authRequired: true, authenticated: true })],
    ['open', () => reply({ authRequired: false, authenticated: true })],
    ['open', () => reply({ error: 'server_error' }, 500)],
    ['missing', () => page()],
    ['missing', () => page(404)],
    ['open', () => Promise.reject(new TypeError('offline'))],
  ])('is %s', async (access, answer) => {
    expect(await checkAccess(async () => answer())).toBe(access);
  });

  it.each([
    ['ok', () => reply({ ok: true, authenticated: true })],
    ['wrong', () => reply({ error: 'wrong_passcode' }, 401)],
    ['offline', () => reply({}, 500)],
    ['offline', () => Promise.reject(new TypeError('offline'))],
  ])('answers %s to a passcode', async (result, answer) => {
    const fetchFn = vi.fn(async (_: unknown, _init?: RequestInit) => answer());
    expect(await unlock('secret', fetchFn)).toBe(result);
    expect(fetchFn).toHaveBeenCalledWith('/api/auth', expect.objectContaining({ method: 'POST', body: '{"passcode":"secret"}' }));
  });
});

describe('polling', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(answer: () => Response | Promise<Response>) {
    const onStatus = vi.fn();
    const onLocked = vi.fn();
    const fetchFn = vi.fn(async (_path: unknown, _init?: RequestInit) => answer());
    const client = new LiveClient({ onStatus, onLocked }, fetchFn);
    return { client, onStatus, onLocked, fetchFn };
  }

  it('asks right away and then every five seconds', async () => {
    const t = setup(() => reply(office()));
    t.client.start();
    t.client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(t.onStatus).toHaveBeenCalledTimes(4);
    t.client.stop();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(t.fetchFn).toHaveBeenCalledTimes(4);
  });

  it.each([['a missing page', () => page(404)], ['the game itself', () => page()]])('gives up on %s', async (_, answer) => {
    const t = setup(answer);
    t.client.start();
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    expect(t.onStatus).not.toHaveBeenCalled();
  });

  it('sits out a bad connection, and stays quiet in demo mode', async () => {
    const answers = [() => Promise.reject(new TypeError('offline')), () => reply({}, 500), () => reply({ ...office(), mode: 'demo' })];
    const t = setup(() => (answers.shift() ?? (() => reply(office())))());
    t.client.start();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(t.onStatus).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(t.onStatus).toHaveBeenCalledTimes(1);
  });

  it('asks for the passcode when the session runs out, and waits', async () => {
    let answer = () => reply(locked, 401);
    const t = setup(() => answer());
    t.client.start();
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    expect(t.onLocked).toHaveBeenCalledTimes(1);
    answer = () => reply(office());
    t.client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onStatus).toHaveBeenCalledTimes(1);
  });

  it('rests in a hidden tab and catches up afterwards', async () => {
    const t = setup(() => reply(office()));
    t.client.start();
    await vi.advanceTimersByTimeAsync(0);
    t.client.setHidden(true);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    t.client.setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onStatus).toHaveBeenCalledTimes(2);
  });

  it('asks at once for a player who comes back, and only once for all the events of that', async () => {
    const t = setup(() => reply(office()));
    t.client.refresh();
    expect(t.fetchFn).not.toHaveBeenCalled();
    t.client.start();
    await vi.advanceTimersByTimeAsync(2000);
    // Focus alone, as on a second screen.
    t.client.refresh();
    t.client.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.onStatus).toHaveBeenCalledTimes(2);
    t.client.setHidden(true);
    await vi.advanceTimersByTimeAsync(60_000);
    t.client.refresh();
    expect(t.fetchFn).toHaveBeenCalledTimes(2);
    // Another app for a minute: visibilitychange, focus and pageshow.
    for (let i = 0; i < 3; i++) {
      t.client.setHidden(false);
      t.client.refresh();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(t.fetchFn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(t.fetchFn).toHaveBeenCalledTimes(4);
  });

  it('sends a whip and marks any status asked for before the answer as out of date', async () => {
    let finishPoll = (_: Response): void => {};
    const fetchFn = vi.fn((path: unknown, _init?: RequestInit) =>
      path === '/api/whip'
        ? Promise.resolve(reply({ ok: true, mode: 'live', swarm_level: 3 }))
        : new Promise<Response>((resolve) => { finishPoll = resolve; }));
    const onStatus = vi.fn();
    const client = new LiveClient({ onStatus, onLocked: vi.fn() }, fetchFn as typeof fetch);
    client.start();
    expect(await client.whip('byte')).toBe(3);
    expect(fetchFn).toHaveBeenLastCalledWith('/api/whip', expect.objectContaining({ method: 'POST', body: '{"bot_id":"byte"}' }));
    finishPoll(reply(office(2)));
    await vi.advanceTimersByTimeAsync(0);
    expect(onStatus.mock.lastCall![1]).toEqual(new Set(['byte']));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    finishPoll(reply(office(3)));
    await vi.advanceTimersByTimeAsync(0);
    expect(onStatus).toHaveBeenCalledTimes(2);
    expect(onStatus.mock.lastCall![1]).toEqual(new Set());
  });

  it.each([
    ['demo mode', () => reply({ ok: true, mode: 'demo', swarm_level: 1 })],
    ['an error', () => reply({}, 500)],
    ['no connection', () => Promise.reject(new TypeError('offline'))],
  ])('has no level to report after %s', async (_, answer) => {
    expect(await setup(answer).client.whip('byte')).toBeNull();
  });
});
