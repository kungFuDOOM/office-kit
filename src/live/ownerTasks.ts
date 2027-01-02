import { isObject } from './status';

/** The server gives the webhook a few seconds, on top of the way there and back. */
const TIMEOUT = 12_000;
export const MAX_TASK = 1000;
export const NOT_SET_UP = 'Task link not set up yet, see SETUP.md';

type Fetch = typeof fetch;
const browserFetch: Fetch = (input, init) => fetch(input, init);

export type SendResult = { ok: true; delivered: boolean } | { ok: false; message: string };

export async function sendOwnerTask(botId: string, task: string, fetchFn: Fetch = browserFetch): Promise<SendResult> {
  const fail = (message: string): SendResult => ({ ok: false, message });
  try {
    const response = await fetchFn('/api/tasks', {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bot_id: botId, task }),
    });
    if (response.status === 401) return fail('Only the owner can do that. Unlock the office again.');
    if (response.status === 429) return fail('Too many tasks at once. Wait a minute and try again.');
    const data: unknown = await response.json().catch(() => null);
    if (response.ok && isObject(data) && data.ok === true) return { ok: true, delivered: data.delivered === true };
    if (isObject(data) && data.error === 'task_link_not_set_up') return fail(NOT_SET_UP);
    if (isObject(data) && data.error === 'database_not_configured') return fail('Tasks need a live database.');
    return fail('That did not work. Try again.');
  } catch {
    return fail('No answer from the office. The task may or may not have arrived.');
  }
}

export interface GivenTask {
  task: string;
  at: string;
  delivery: 'pending' | 'delivered' | 'failed';
}

export interface TaskList {
  /** Whether the office has somewhere to send tasks. */
  linked: boolean;
  tasks: GivenTask[];
}

export type TaskListLoader = (botId: string) => Promise<TaskList | null>;

/** The latest tasks the owner gave one coworker. Null when they could not be fetched. */
export function createTaskListLoader(fetchFn: Fetch = browserFetch): TaskListLoader {
  return async (botId) => {
    try {
      const response = await fetchFn(`/api/tasks?bot_id=${encodeURIComponent(botId)}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT),
      });
      const data: unknown = response.ok ? await response.json() : null;
      if (!isObject(data) || !Array.isArray(data.tasks)) return null;
      const tasks = data.tasks.flatMap((item: unknown): GivenTask[] => {
        if (!isObject(item) || typeof item.task !== 'string' || typeof item.created_at !== 'string') return [];
        const delivery = item.delivery_status;
        return [{
          task: item.task,
          at: item.created_at,
          delivery: delivery === 'delivered' || delivery === 'failed' ? delivery : 'pending',
        }];
      });
      return { linked: data.linked !== false, tasks };
    } catch {
      return null;
    }
  };
}
