import { assetUrl } from '../world/loader';
import { parseActivity, type Activity } from './feed';

const KEEP_FOR = 5 * 60 * 1000;
const TIMEOUT = 10_000;

export type ActivityLoader = () => Promise<Activity | null>;

/** Reads the published activity file. Gives null when it is missing or broken, and tries again next time. */
export function createActivityLoader(
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
  now: () => number = Date.now,
): ActivityLoader {
  let cached: { activity: Activity; at: number } | null = null;
  let pending: Promise<Activity | null> | null = null;

  const load = async (): Promise<Activity | null> => {
    try {
      const response = await fetchFn(assetUrl('activity.json'), {
        cache: 'no-cache',
        signal: AbortSignal.timeout(TIMEOUT),
      });
      const activity = response.ok ? parseActivity(await response.json()) : null;
      if (activity) cached = { activity, at: now() };
    } catch {
      // Offline, too slow, or not JSON. The laptop falls back to what it had, or says it is offline.
    }
    return cached?.activity ?? null;
  };

  return () => {
    if (cached && now() - cached.at < KEEP_FOR) return Promise.resolve(cached.activity);
    pending ??= load().finally(() => {
      pending = null;
    });
    return pending;
  };
}
