/**
 * Writes public/activity.json, what the coders' laptops in the game show. Run it with Node 24: npm run activity
 * Uses GITHUB_TOKEN when it is set. Public data only. The pictures are added by build-previews.ts, which runs
 * apart from this so the browser never gets near the token.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { buildActivity, serialize } from './activity.ts';
import { ACTIVITY_FILE, LIVE_ROOT, PLAN_FILE } from './paths.ts';

await rm(PLAN_FILE, { force: true });
const collected = await buildActivity(LIVE_ROOT && `${LIVE_ROOT}activity.json`, {
  fetchFn: fetch,
  token: process.env.GITHUB_TOKEN,
  log: (message) => console.log(message),
});

if (collected) {
  await writeFile(ACTIVITY_FILE, serialize(collected.activity));
  await mkdir(dirname(PLAN_FILE), { recursive: true });
  await writeFile(PLAN_FILE, JSON.stringify(collected.plan), { mode: 0o600 });
  console.log(`Wrote ${collected.activity.items.length} items`);
} else {
  // The game shows its offline screen when the file is missing, which beats an old or empty one.
  await rm(ACTIVITY_FILE, { force: true });
  console.log('::warning::No activity file this time, the laptops with real work will show their offline screen.');
}
