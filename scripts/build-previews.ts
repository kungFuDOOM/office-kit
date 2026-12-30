/**
 * Takes pictures of the latest projects and adds them to public/activity.json: npm run previews
 * Run it right after npm run activity. Needs Chrome, and no token. When anything goes wrong the activity file
 * stays as it is, without pictures.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseActivity } from '../src/laptop/feed.ts';
import { previousActivity, serialize, type CapturePlan } from './activity.ts';
import { openCamera, type Camera } from './browser.ts';
import { ACTIVITY_FILE, LIVE_ROOT, PLAN_FILE, PREVIEW_DIR, PUBLIC_DIR } from './paths.ts';
import { collectPictures } from './previews.ts';

/** Stays well below the limit of the step in the workflow. */
const BUDGET = 3 * 60_000;
const DOWNLOAD_TIMEOUT = 15_000;

const log = (message: string): void => console.log(message);

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function download(path: string): Promise<Uint8Array | null> {
  if (!LIVE_ROOT) return null;
  const response = await fetch(LIVE_ROOT + path, { cache: 'no-store', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) });
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
}

async function run(): Promise<void> {
  const plan = (await readJson(PLAN_FILE)) as CapturePlan | null;
  const activity = parseActivity(await readJson(ACTIVITY_FILE));
  if (!plan || !activity) {
    log('Nothing to take pictures of. Run npm run activity first.');
    // Pictures from an earlier run can stay, as long as they are still there.
    const previews = activity?.previews.filter((preview) => existsSync(join(PUBLIC_DIR, preview.image)));
    if (activity && previews) await writeFile(ACTIVITY_FILE, serialize({ ...activity, previews }));
    return;
  }
  // First without pictures, so the file is right however this ends.
  await writeFile(ACTIVITY_FILE, serialize({ ...activity, previews: [] }));
  await rm(PLAN_FILE, { force: true });
  await rm(PREVIEW_DIR, { recursive: true, force: true });

  const published = await previousActivity(LIVE_ROOT && `${LIVE_ROOT}activity.json`, { fetchFn: fetch });
  let camera: Camera | null = null;
  try {
    if (!plan.reused) camera = await openCamera();
  } catch {
    log('::warning::No browser could be started, so there are no new pictures this time.');
  }
  try {
    const pictures = await collectPictures(activity, plan, {
      take: camera && ((url) => camera!.take(url)),
      download,
      published: published?.previews ?? [],
      privateNames: (process.env.PRIVATE_NAMES ?? '').split(/[,\n]/),
      log,
      deadline: Date.now() + BUDGET,
    });
    await mkdir(PREVIEW_DIR, { recursive: true });
    for (const { preview, image } of pictures) await writeFile(join(PUBLIC_DIR, preview.image), image);
    // Last, so it only ever mentions pictures that are there.
    await writeFile(ACTIVITY_FILE, serialize({ ...activity, previews: pictures.map(({ preview }) => preview) }));
    log(`Wrote ${pictures.length} pictures`);
  } finally {
    await camera?.close();
  }
}

try {
  await run();
} catch (error) {
  log(`::warning::No pictures this time: ${error instanceof Error ? error.name : 'failed'}`);
}
// A browser that does not want to stop must not keep the workflow waiting.
process.exit(0);
