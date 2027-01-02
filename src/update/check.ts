/**
 * Tells the owner when the public kit has a newer release than the one this office was built from. Asks at most once
 * a day, and stays quiet whenever something goes wrong.
 */
import kit from '../../kit-version.json';

export const CURRENT_VERSION: string = kit.version;
export const VERSION_URL = 'https://raw.githubusercontent.com/kungFuDOOM/office-kit/main/kit-version.json';
export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const KEY = 'office.update.v1';
const TIMEOUT = 8000;

export type UpdateStorage = Pick<Storage, 'getItem' | 'setItem'>;

interface Saved {
  checkedAt: number;
  latest: string | null;
  dismissed: string | null;
}

const VERSION = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;
const version = (value: unknown): string | null => (typeof value === 'string' && VERSION.test(value) ? value : null);

export function isNewer(latest: string, current: string): boolean {
  const a = VERSION.exec(latest);
  const b = VERSION.exec(current);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(a[i]) - Number(b[i]);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

export interface UpdateOptions {
  /** The page address, for ?updateCheck=mock&latest=1.2.0, which shows the note for screenshots. */
  search?: string;
  storage?: UpdateStorage | null;
  fetchFn?: typeof fetch;
  now?: () => number;
  current?: string;
}

function browserStorage(): UpdateStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export class UpdateCheck {
  private readonly mock: string | null;
  private readonly mocked: boolean;
  private readonly storage: UpdateStorage | null;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly current: string;
  /** Stands in when the browser keeps nothing, so one visit still asks only once. */
  private saved: Saved = { checkedAt: 0, latest: null, dismissed: null };

  constructor({ search = '', storage, fetchFn, now, current }: UpdateOptions = {}) {
    const query = new URLSearchParams(search);
    this.mocked = query.get('updateCheck') === 'mock';
    this.mock = this.mocked ? version(query.get('latest')) : null;
    this.storage = storage === undefined ? browserStorage() : storage;
    this.fetchFn = fetchFn ?? ((input, init) => fetch(input, init));
    this.now = now ?? Date.now;
    this.current = current ?? CURRENT_VERSION;
  }

  /** The newer version to tell the owner about, or null. Only call this for the owner. */
  async available(): Promise<string | null> {
    if (this.mocked) return this.mock !== this.saved.dismissed ? this.mock : null;
    const saved = this.load();
    const age = this.now() - saved.checkedAt;
    if (age >= CHECK_EVERY_MS || age < 0) {
      // Noted before asking, so that being offline does not make it ask again and again.
      this.save({ ...saved, checkedAt: this.now() });
      const latest = await this.ask();
      if (latest) this.save({ ...this.load(), latest });
    }
    const { latest, dismissed } = this.load();
    return latest && latest !== dismissed && isNewer(latest, this.current) ? latest : null;
  }

  /** Keeps quiet about this version from now on. A later release shows up again. */
  dismiss(dismissed: string): void {
    // A pretend release is forgotten with the page.
    if (this.mocked) this.saved.dismissed = dismissed;
    else this.save({ ...this.load(), dismissed });
  }

  private async ask(): Promise<string | null> {
    try {
      const response = await this.fetchFn(VERSION_URL, {
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(TIMEOUT),
      });
      if (!response.ok) return null;
      const data: unknown = await response.json();
      return version((data as { version?: unknown } | null)?.version);
    } catch {
      return null;
    }
  }

  private load(): Saved {
    try {
      const data = JSON.parse(this.storage?.getItem(KEY) ?? 'null') as Partial<Saved> | null;
      if (data && typeof data.checkedAt === 'number') {
        return { checkedAt: data.checkedAt, latest: version(data.latest), dismissed: version(data.dismissed) };
      }
    } catch {
      // Unreadable or blocked: what this visit knows has to do.
    }
    return this.saved;
  }

  private save(saved: Saved): void {
    this.saved = saved;
    try {
      this.storage?.setItem(KEY, JSON.stringify(saved));
    } catch {
      // Storage full or blocked.
    }
  }
}
