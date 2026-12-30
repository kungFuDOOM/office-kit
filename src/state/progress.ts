export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const KEY = 'office.save.v1';
// Bounds what a tampered save can make the game hold on to.
const MAX_ENTRIES = 500;
const MAX_TALKS = 1_000_000_000;

export function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Who the player has met and which line each coworker says next. Never throws, whatever storage does. */
export class Progress {
  private readonly storage: StorageLike | null;
  private readonly metIds = new Set<string>();
  private readonly talks = new Map<string, number>();

  constructor(storage: StorageLike | null = defaultStorage()) {
    this.storage = storage;
    this.load();
  }

  get met(): ReadonlySet<string> {
    return this.metIds;
  }

  hasMet(id: string): boolean {
    return this.metIds.has(id);
  }

  meet(id: string): boolean {
    if (this.metIds.has(id)) return false;
    this.metIds.add(id);
    this.save();
    return true;
  }

  countOf(ids: readonly string[]): number {
    return new Set(ids.filter((id) => this.metIds.has(id))).size;
  }

  nextLine(id: string, count: number): number {
    if (!Number.isInteger(count) || count <= 0) return 0;
    const n = this.talks.get(id) ?? 0;
    this.talks.set(id, n >= MAX_TALKS ? 0 : n + 1);
    this.save();
    return n % count;
  }

  reset(): void {
    this.metIds.clear();
    this.talks.clear();
    try {
      this.storage?.removeItem(KEY);
    } catch {
      // Nothing useful to do: the in memory state is already clear.
    }
  }

  private load(): void {
    try {
      const data: unknown = JSON.parse(this.storage?.getItem(KEY) ?? 'null');
      if (typeof data !== 'object' || data === null) return;
      const { version, met, talks } = data as Record<string, unknown>;
      if (version !== 1) return;
      if (Array.isArray(met)) {
        for (const id of met.slice(0, MAX_ENTRIES)) if (typeof id === 'string') this.metIds.add(id);
      }
      if (typeof talks === 'object' && talks !== null) {
        for (const [id, n] of Object.entries(talks).slice(0, MAX_ENTRIES)) {
          if (Number.isInteger(n) && n >= 0 && n <= MAX_TALKS) this.talks.set(id, n);
        }
      }
    } catch {
      // Unreadable save or blocked storage: start fresh.
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(
        KEY,
        JSON.stringify({ version: 1, met: [...this.metIds], talks: Object.fromEntries(this.talks) }),
      );
    } catch {
      // Storage full or blocked: progress lasts for this visit only.
    }
  }
}
