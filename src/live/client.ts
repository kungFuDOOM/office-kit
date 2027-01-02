import { clampSwarm, isObject, parseLiveStatus, type LiveBots } from './status';

export const POLL_MS = 5000;
const TIMEOUT = 8000;
/** Coming back to a tab sets off a few browser events at once, and one question is enough for all of them. */
const JUST_ASKED = 1000;

/** `missing` means this is a static site without any API, so there is nothing to unlock or to poll. */
export type Access = 'open' | 'locked' | 'missing';
export type UnlockResult = 'ok' | 'wrong' | 'offline';

type Fetch = typeof fetch;
const browserFetch: Fetch = (input, init) => fetch(input, init);

interface Reply {
  status: number;
  /** Null for a web page, which is what static hosts and the development server send for unknown addresses. */
  body: Record<string, unknown> | null;
}

/** Null when there is no answer at all. */
async function ask(fetchFn: Fetch, path: string, method = 'GET', body?: object): Promise<Reply | null> {
  try {
    const response = await fetchFn(path, {
      method,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT),
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
    const data: unknown = await response.json().catch(() => null);
    return { status: response.status, body: isObject(data) ? data : null };
  } catch {
    return null;
  }
}

const isMissing = ({ status, body }: Reply): boolean => status === 404 || status === 405 || (status < 400 && body === null);

export async function checkAccess(fetchFn: Fetch = browserFetch): Promise<Access> {
  const reply = await ask(fetchFn, '/api/auth');
  if (reply && isMissing(reply)) return 'missing';
  return reply?.body?.authRequired === true && reply.body.authenticated !== true ? 'locked' : 'open';
}

/**
 * True only for someone who showed the passcode, and null without an answer. An office without a passcode has no
 * owner, so nothing owner only is offered there.
 */
export async function checkOwner(fetchFn: Fetch = browserFetch): Promise<boolean | null> {
  const reply = await ask(fetchFn, '/api/auth');
  return reply ? reply.body?.authRequired === true && reply.body.authenticated === true : null;
}

export async function unlock(passcode: string, fetchFn: Fetch = browserFetch): Promise<UnlockResult> {
  const reply = await ask(fetchFn, '/api/auth', 'POST', { passcode });
  if (reply?.status === 401) return 'wrong';
  return reply?.status === 200 && reply.body?.authenticated === true ? 'ok' : 'offline';
}

export interface LiveHandlers {
  /**
   * Fresh status. The swarm of a `boosted` coworker may be older than the last crack of the whip, so the game should
   * hold on to its own number for them.
   */
  onStatus(bots: LiveBots, boosted: ReadonlySet<string>): void;
  /** The session ran out. Polling waits for the next start. */
  onLocked(): void;
}

/** Keeps the office up to date, and passes the crack of the whip on to the real coworkers. */
export class LiveClient {
  private readonly handlers: LiveHandlers;
  private readonly fetchFn: Fetch;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up with every start and stop, so an answer from before cannot sneak in. */
  private run = 0;
  private running = false;
  private hidden = false;
  private askedAt = -Infinity;
  /** Counts requests and answers, to tell which came first. */
  private clock = 0;
  private readonly pending = new Map<string, number>();
  private readonly settled = new Map<string, number>();

  constructor(handlers: LiveHandlers, fetchFn: Fetch = browserFetch) {
    this.handlers = handlers;
    this.fetchFn = fetchFn;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.next();
  }

  stop(): void {
    this.running = false;
    this.run += 1;
    clearTimeout(this.timer);
  }

  /** Nobody looks at a hidden tab, so it stops asking and catches up when it is back. */
  setHidden(hidden: boolean): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    if (this.running) this.next();
  }

  /** Asks right now instead of at the next turn, for a player who just came back. */
  refresh(): void {
    if (this.running && !this.hidden && Date.now() - this.askedAt > JUST_ASKED) this.next();
  }

  /** The new swarm level, or null when the signal did not get through. */
  async whip(botId: string): Promise<number | null> {
    this.pending.set(botId, (this.pending.get(botId) ?? 0) + 1);
    const reply = await ask(this.fetchFn, '/api/whip', 'POST', { bot_id: botId });
    const left = (this.pending.get(botId) ?? 1) - 1;
    if (left > 0) this.pending.set(botId, left);
    else this.pending.delete(botId);
    this.settled.set(botId, ++this.clock);
    if (reply?.status === 401 && reply.body?.authRequired === true) this.lock();
    const sent = reply?.status === 200 && reply.body?.ok === true && reply.body.mode === 'live';
    return sent ? clampSwarm(reply.body?.swarm_level) : null;
  }

  private next(): void {
    clearTimeout(this.timer);
    this.run += 1;
    if (!this.hidden) void this.poll(this.run);
  }

  private lock(): void {
    if (!this.running) return;
    this.stop();
    this.handlers.onLocked();
  }

  private async poll(run: number): Promise<void> {
    const asked = ++this.clock;
    this.askedAt = Date.now();
    const reply = await ask(this.fetchFn, '/api/status');
    if (run !== this.run) return;
    if (reply && isMissing(reply)) {
      this.stop();
      return;
    }
    if (reply?.status === 401 && reply.body?.authRequired === true) {
      this.lock();
      return;
    }
    const bots = reply?.status === 200 ? parseLiveStatus(reply.body) : null;
    if (bots) {
      const late = [...this.settled].filter(([, at]) => at > asked).map(([id]) => id);
      this.handlers.onStatus(bots, new Set([...this.pending.keys(), ...late]));
    }
    // No answer changes nothing: everyone stays where they were last seen.
    if (run === this.run) this.timer = setTimeout(() => this.next(), POLL_MS);
  }
}
