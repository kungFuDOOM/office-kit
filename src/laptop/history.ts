import { OWNER } from './feed';

export interface HistoryShot {
  id: number;
  mime: string;
}

export interface HistoryUpdate {
  at: string;
  text: string;
}

export interface HistoryTask {
  id: number;
  project: string | null;
  summary: string | null;
  state: 'in_progress' | 'done';
  started_at: string;
  finished_at: string | null;
  updates: HistoryUpdate[];
  shots: HistoryShot[];
}

export interface RepoItem {
  type: 'commit' | 'pr';
  repo: string;
  title: string;
  url: string;
  at: string;
  number?: number;
  state?: string;
}

export interface BotHistory {
  bot_id: string;
  tasks: HistoryTask[];
  repos: RepoItem[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function time(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

function parseTask(raw: unknown): HistoryTask | null {
  if (!isObject(raw) || typeof raw.id !== 'number') return null;
  const started = time(raw.started_at);
  if (!started) return null;
  const updates = Array.isArray(raw.updates)
    ? raw.updates.flatMap((item) => {
        if (!isObject(item)) return [];
        const at = time(item.at);
        const line = text(item.text);
        return at && line ? [{ at, text: line }] : [];
      })
    : [];
  const shots = Array.isArray(raw.shots)
    ? raw.shots.flatMap((item) =>
        isObject(item) && typeof item.id === 'number' && typeof item.mime === 'string' ? [{ id: item.id, mime: item.mime }] : [],
      )
    : [];
  return {
    id: raw.id,
    project: text(raw.project),
    summary: text(raw.summary),
    state: raw.state === 'done' ? 'done' : 'in_progress',
    started_at: started,
    finished_at: time(raw.finished_at),
    updates,
    shots: shots.slice(0, 3),
  };
}

function parseRepo(raw: unknown): RepoItem | null {
  if (!isObject(raw) || (raw.type !== 'commit' && raw.type !== 'pr')) return null;
  if (typeof raw.repo !== 'string' || typeof raw.title !== 'string' || typeof raw.url !== 'string') return null;
  if (!OWNER || !raw.url.startsWith(`https://github.com/${OWNER}/`)) return null;
  const at = time(raw.at);
  if (!at || !raw.title.trim()) return null;
  return {
    type: raw.type,
    repo: raw.repo,
    title: raw.title,
    url: raw.url,
    at,
    ...(typeof raw.number === 'number' ? { number: raw.number } : {}),
    ...(typeof raw.state === 'string' ? { state: raw.state } : {}),
  };
}

export function parseHistory(raw: unknown): BotHistory | null {
  if (!isObject(raw) || typeof raw.bot_id !== 'string') return null;
  const tasks = Array.isArray(raw.tasks) ? raw.tasks.map(parseTask).filter((task) => task !== null) : [];
  const repos = Array.isArray(raw.repos) ? raw.repos.map(parseRepo).filter((item) => item !== null) : [];
  return { bot_id: raw.bot_id, tasks, repos };
}

export type HistoryLoader = (botId: string) => Promise<BotHistory | null>;

/** Reads work history for one coworker. Null when the office has no history API. */
export function createHistoryLoader(fetchFn: typeof fetch = (input, init) => fetch(input, init)): HistoryLoader {
  return async (botId: string) => {
    try {
      const response = await fetchFn(`/api/history?bot=${encodeURIComponent(botId)}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      return parseHistory(await response.json());
    } catch {
      return null;
    }
  };
}
