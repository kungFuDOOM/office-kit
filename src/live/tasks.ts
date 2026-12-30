import { defaultStorage, type StorageLike } from '../state/progress';
import { isObject } from './status';

const KEY = 'office.tasks.v1';
const MAX_ENTRIES = 500;

/**
 * Which new tasks this browser has shown a reaction to, and who was at the desk the last time. Phones like to reload a
 * tab that was in the background, and this is what makes every reaction play once anyway. Never throws.
 */
export class TaskLedger {
  private shown = new Map<string, number>();
  private desk = new Set<string>();

  constructor(private readonly storage: StorageLike | null = defaultStorage()) {
    this.load();
  }

  /** Looks at the saved list every time, because another tab may have shown it in the meantime. */
  isNew(bot: string, task: number): boolean {
    this.load();
    return task > (this.shown.get(bot) ?? 0);
  }

  markShown(bot: string, task: number): void {
    this.shown.set(bot, Math.max(task, this.shown.get(bot) ?? 0));
    this.save();
  }

  wasAtDesk(bot: string): boolean {
    return this.desk.has(bot);
  }

  setAtDesk(bot: string, atDesk: boolean): void {
    if (this.desk.has(bot) === atDesk) return;
    if (atDesk) this.desk.add(bot);
    else this.desk.delete(bot);
    this.save();
  }

  private load(): void {
    try {
      const data: unknown = JSON.parse(this.storage?.getItem(KEY) ?? 'null');
      if (!isObject(data)) return;
      if (isObject(data.shown)) {
        for (const [bot, task] of Object.entries(data.shown).slice(0, MAX_ENTRIES)) {
          if (Number.isSafeInteger(task)) this.shown.set(bot, Math.max(task as number, this.shown.get(bot) ?? 0));
        }
      }
      if (Array.isArray(data.desk)) {
        this.desk = new Set(data.desk.slice(0, MAX_ENTRIES).filter((bot): bot is string => typeof bot === 'string'));
      }
    } catch {
      // Unreadable or blocked storage: this visit still remembers for itself.
    }
  }

  private save(): void {
    try {
      this.storage?.setItem(KEY, JSON.stringify({ shown: Object.fromEntries(this.shown), desk: [...this.desk] }));
    } catch {
      // Storage full or blocked: remembered for this visit only.
    }
  }
}
