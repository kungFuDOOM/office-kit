#!/usr/bin/env node
/**
 * Tells the office who is working, and shows which coworkers were whipped. Run it without arguments for help.
 * Settings come from the environment, or else from ~/.office-status.env. Who works here comes from
 * office.config.json. Never prints a secret.
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ENV_FILE = process.env.OFFICE_ENV_FILE || join(homedir(), '.office-status.env');
/** Nothing else is read from that file. */
const REQUIRED = ['OFFICE_URL', 'OFFICE_BOT_TOKEN'];
const SETTINGS = [...REQUIRED, 'OFFICE_CONFIG', 'VERCEL_AUTOMATION_BYPASS_SECRET'];
const TIMEOUT = 15_000;
const HISTORY_TIMEOUT = 30_000;
/** Every check-in made on this machine, one JSON object per line. Only ever added to, so bots cannot trip each other up. */
const SEEN_DIR = process.env.OFFICE_SEEN_DIR || join(homedir(), '.office-seen');
const SEEN_LOG = join(SEEN_DIR, 'log.jsonl');
const QUEUE = join(SEEN_DIR, 'queue.jsonl');
const LOCK = join(SEEN_DIR, 'drain.lock');
const LOCK_STALE_MS = 120_000;
/** Pauses before another try when the office does not answer in the background. */
const RETRY_MS = [2000, 10_000];
const CLOCK_SKEW_MS = 5 * 60_000;
const ISO_TIME = /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const MAX_SHOTS = 3;
const MAX_SHOT_BYTES = 350_000;
const MAX_COWORKERS = 30;

function readEnvFile() {
  const values = {};
  let text = '';
  try {
    text = readFileSync(ENV_FILE, 'utf8');
  } catch {
    // Not every box has the file. The environment may have everything.
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || !SETTINGS.includes(match[1])) continue;
    values[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  for (const name of SETTINGS) if (process.env[name]) values[name] = process.env[name];
  return values;
}

/** OFFICE_CONFIG, or the file in the checkout this script is in, or the one next to an installed copy. */
function readConfig() {
  const here = dirname(fileURLToPath(import.meta.url));
  const named = readEnvFile().OFFICE_CONFIG;
  const paths = named ? [named] : [join(here, '..', 'office.config.json'), join(here, 'office.config.json')];
  for (const path of paths) {
    try {
      const config = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof config === 'object' && config !== null) return { config, problem: null };
    } catch {
      // The next place may have it.
    }
  }
  return { config: {}, problem: 'office.config.json could not be read. Set OFFICE_CONFIG to its path.' };
}

const { config: CONFIG, problem: CONFIG_PROBLEM } = readConfig();
const texts = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : []);
const TEAM = (Array.isArray(CONFIG.coworkers) ? CONFIG.coworkers : [])
  .filter((c) => typeof c?.id === 'string' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(c.id) && c.id !== 'owner')
  .filter((c, i, all) => all.findIndex((other) => other.id === c.id) === i)
  .slice(0, MAX_COWORKERS);

/** Bot id, name in the office, and other names people use. Capitals, spaces and punctuation never matter. */
const COWORKERS = Object.fromEntries(
  TEAM.map((c) => [c.id, [typeof c.name === 'string' && c.name.trim() ? c.name.trim() : c.id, ...texts(c.aliases)]]),
);
const plain = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const IDS = new Map(Object.entries(COWORKERS).flatMap(([id, names]) => [id, ...names].map((name) => [plain(name), id])));

const GITHUB_NAME = /^[\w.-]{1,100}$/;
const OWNER = GITHUB_NAME.test(CONFIG.github?.owner ?? '') ? CONFIG.github.owner : '';
const repoNames = (value) => texts(value).filter((name) => name === '*' || GITHUB_NAME.test(name));

/** Repos each coworker looks after. The lead (zone boss) without any gets github.defaultRepos. * means all. */
const BUILDERS = Object.fromEntries(
  TEAM.flatMap((c) => {
    const own = repoNames(c.repos);
    const repos = own.length > 0 || c.zone !== 'boss' ? own : repoNames(CONFIG.github?.defaultRepos);
    return repos.length > 0 ? [[c.id, repos.includes('*') ? 'all' : repos]] : [];
  }),
);
/** Scratch repos never show up. */
const SKIP_REPOS = /^tmp-/i;
const RECENT_REPOS = 12;

const HELP = `Usage: office-status <command>

  seen <name>                         the owner just talked to this coworker: at the desk for 8 hours
  task <name> [summary]               the owner just gave this coworker a new task: the same, and they react to it
  update <name> <text>                add a progress note to the current task, without a reaction
  done <name> [text]                  this coworker finished the job: ends the swarm boost, no check-in
  ... --shot <path>                   attach a screenshot, up to 3 times
  ... --project <name>                optional project name for a task
  ... --at <ISO time>                 for an earlier moment, such as 2026-01-31T09:30:00-08:00, without a reaction
  ... --wait                          wait for the answer of the office and show it
  import <file>                       seed work history from a JSON file, without checking anybody in
  sync                                collect recent team commits and pull requests with gh
  record                              show the last chat or task of everybody, as recorded on this machine
  replay                              send those again, without reactions, a newer check-in always stays
  names                               show the names that work
  working <name> [task summary...]    put a coworker at their desk, or check in again
  idle <name>                         send a coworker on a break
  list                                show what everybody is doing
  whips                               show the whips nobody has handled yet
  ack <id...>                         mark whips as handled

A coworker goes on a break 8 hours after the last check-in.
seen, task, update and done return right away and never fail, whatever happens. Only with --wait do they report
trouble with exit code 1.
A swarm boost ends with done, with the next new task, or 30 minutes after the last whip.
Needs OFFICE_URL and OFFICE_BOT_TOKEN, from the environment or from ${ENV_FILE}.
Names, aliases and repos come from office.config.json, see OFFICE_CONFIG.
VERCEL_AUTOMATION_BYPASS_SECRET is optional, for a deployment behind Vercel's protection.`;

/** A mistake the person at the keyboard can fix. */
class Problem extends Error {}
/** Trouble that may be over in a moment. */
class Offline extends Problem {}

function readSettings() {
  const settings = readEnvFile();
  for (const name of REQUIRED) if (!settings[name]) throw new Problem(`${name} is not set.`);
  return {
    origin: readOrigin(settings.OFFICE_URL),
    token: settings.OFFICE_BOT_TOKEN,
    bypassSecret: settings.VERCEL_AUTOMATION_BYPASS_SECRET,
  };
}

function readOrigin(value) {
  if (!URL.canParse(value)) throw new Problem('OFFICE_URL is not a web address.');
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  // The token would travel in the open.
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Problem('OFFICE_URL has to start with https://');
  }
  return url.origin;
}

async function call(method, path, body, timeout = TIMEOUT) {
  const { origin, token, bypassSecret } = readSettings();
  let response;
  try {
    response = await fetch(origin + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(bypassSecret ? { 'x-vercel-protection-bypass': bypassSecret } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new Offline('The office did not answer. Check OFFICE_URL and the connection.');
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw new Problem('The office did not accept OFFICE_BOT_TOKEN.');
  if (response.status === 404 && path.startsWith('/api/history')) return { missing: true };
  if (!response.ok || !data) {
    const reason = data?.message ?? data?.error;
    const Trouble = response.status >= 500 ? Offline : Problem;
    throw new Trouble(`The office answered with status ${response.status}${reason ? `: ${reason}` : ''}`);
  }
  return data;
}

function describe(id, bot) {
  const swarm = bot.swarm_level > 0 ? ` x${bot.swarm_level}` : '';
  const state = `${bot.status}${swarm}${bot.stale ? ' (stale)' : ''}`;
  return `${id.padEnd(12)} ${state.padEnd(14)} ${bot.task_summary ?? ''}`.trimEnd();
}

function needBot(id) {
  if (!id) throw new Problem('Which coworker? Add a name.');
  // The office has the last word on names this file does not know.
  return IDS.get(plain(id)) ?? id;
}

const nameOf = (id) => COWORKERS[id]?.[0] ?? id;

function takeFlags(args) {
  const words = [];
  const shots = [];
  let time;
  let wait = false;
  let project;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--wait') wait = true;
    else if (arg === '--at') time = args[++i] ?? '';
    else if (arg.startsWith('--at=')) time = arg.slice(5);
    else if (arg === '--shot') shots.push(args[++i] ?? '');
    else if (arg.startsWith('--shot=')) shots.push(arg.slice(7));
    else if (arg === '--project') project = args[++i] ?? '';
    else if (arg.startsWith('--project=')) project = arg.slice(10);
    else if (arg.startsWith('--')) throw new Problem(`Unknown option: ${arg}`);
    else words.push(arg);
  }
  if (shots.length > MAX_SHOTS) throw new Problem('Attach at most 3 screenshots.');
  if (shots.some((path) => !path)) throw new Problem('--shot needs a file path.');
  return { words, shots, time, wait, project };
}

function splitName(words) {
  for (let n = words.length; n >= 1; n--) {
    const id = IDS.get(plain(words.slice(0, n).join(' ')));
    if (id) return { id, rest: words.slice(n) };
  }
  return null;
}

function readTime(time) {
  const now = Date.now();
  const at = time === undefined ? now : ISO_TIME.test(time) ? Date.parse(time) : NaN;
  if (Number.isNaN(at)) throw new Problem('--at needs a full time with a time zone, such as 2026-01-31T09:30:00-08:00');
  if (at > now + CLOCK_SKEW_MS) throw new Problem('--at is in the future.');
  return { at: new Date(Math.min(at, now)).toISOString(), past: time !== undefined };
}

/** Reads what comes after `seen`, `task` or `done`. A name may have spaces. */
function readSeen(kind, args) {
  const { words, shots, time, wait, project } = takeFlags(args);
  const named = splitName(words);
  if (!named) {
    if (CONFIG_PROBLEM) throw new Problem(CONFIG_PROBLEM);
    const name = words.join(' ');
    throw new Problem(`${name ? `Nobody here is called ${name}.` : 'Which coworker?'} See: office-status names`);
  }
  if (kind === 'seen' && (named.rest.length > 0 || shots.length > 0 || project)) {
    throw new Problem('seen takes a name, and optionally --at or --wait.');
  }
  return { kind, id: named.id, text: named.rest.join(' ').trim(), shots, project, wait, ...readTime(time) };
}

function readUpdate(args) {
  const job = readSeen('update', args);
  if (!job.text && job.shots.length === 0) throw new Problem('update needs a note, a screenshot, or both.');
  return job;
}

/** A machine where this cannot be saved still gets its check-in sent. */
function note(entry) {
  try {
    mkdirSync(SEEN_DIR, { recursive: true, mode: 0o700 });
    appendFileSync(SEEN_LOG, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/** The latest chat with everybody, or task for them, and what the office last said about it. */
function readRecord() {
  let text = '';
  try {
    text = readFileSync(SEEN_LOG, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Problem(`Cannot read ${SEEN_LOG}`);
  }
  const latest = new Map();
  const results = new Map();
  for (const line of text.split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const { bot, at, kind, result } = entry ?? {};
    if (!Object.hasOwn(COWORKERS, bot) || typeof at !== 'string' || !ISO_TIME.test(at)) continue;
    if (result) results.set(`${bot} ${at}`, result);
    else if (!(Date.parse(latest.get(bot)?.at) >= Date.parse(at))) latest.set(bot, { at, kind: kind === 'task' ? kind : 'seen' });
  }
  return [...latest].map(([id, { at, kind }]) => ({ id, at, kind, result: results.get(`${id} ${at}`) ?? 'not sent yet' }));
}

const OLD_OFFICE = 'waiting, this office does not take earlier times yet';
const takesEarlierTimes = async () => (await call('GET', '/api/status')).acceptsSeenAt === true;

/** Only asked after a screenshot failed, to tell a missing tool from a bad file. */
function hasImageTool() {
  return [
    ['magick', ['-version']],
    ['convert', ['-version']],
    ['ffmpeg', ['-version']],
    ['python3', ['-I', '-c', 'import PIL']],
  ].some(([command, argv]) => spawnSync(command, argv, { stdio: 'ignore', timeout: 15_000 }).status === 0);
}

/** How a skipped screenshot is named in the answer. */
const skippedShot = (name) => (hasImageTool() ? name : `${name} (no image tool: install ffmpeg, ImageMagick, or Python with Pillow)`);

function compressShot(path) {
  const source = resolve(path);
  if (!existsSync(source)) return null;
  const dir = mkdtempSync(join(tmpdir(), 'office-shot-'));
  const out = join(dir, 'shot.jpg');
  const smaller = join(dir, 'shot-small.jpg');
  const pillow = [
    'from PIL import Image, ImageOps',
    'import sys',
    'im = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert("RGB")',
    'im.thumbnail((1280, 1280))',
    'im.save(sys.argv[2], "JPEG", quality=72, optimize=True)',
  ].join('; ');
  const attempts = [
    ['magick', [source, '-auto-orient', '-strip', '-resize', '1280x1280>', '-quality', '72', out]],
    ['convert', [source, '-auto-orient', '-strip', '-resize', '1280x1280>', '-quality', '72', out]],
    ['ffmpeg', ['-y', '-i', source, '-vf', "scale='min(1280,iw)':-2", '-q:v', '5', '-map_metadata', '-1', out]],
    ['python3', ['-I', '-c', pillow, source, out]],
  ];
  try {
    for (const [command, argv] of attempts) {
      const result = spawnSync(command, argv, { stdio: 'ignore', timeout: 15_000 });
      if (result.status !== 0 || !existsSync(out)) continue;
      let data = readFileSync(out);
      if (data.length > MAX_SHOT_BYTES) {
        spawnSync('ffmpeg', ['-y', '-i', out, '-q:v', '8', '-map_metadata', '-1', smaller], { stdio: 'ignore', timeout: 15_000 });
        data = existsSync(smaller) ? readFileSync(smaller) : data;
      }
      if (data.length > 0 && data.length <= MAX_SHOT_BYTES) return { mime: 'image/jpeg', data: data.toString('base64') };
    }
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function shotsOf(paths) {
  const shots = [];
  const skipped = [];
  for (const path of paths) {
    const shot = compressShot(path);
    if (shot) shots.push(shot);
    else skipped.push(skippedShot(path));
  }
  return { shots, skipped };
}

async function sendHistory(body) {
  try {
    return await call('POST', '/api/history', body, HISTORY_TIMEOUT);
  } catch (error) {
    if (error instanceof Problem && /status 404/.test(error.message)) return { missing: true };
    throw error;
  }
}

/** Passes one chat or new task on and says how that went. Never mentions what anybody is working on. */
async function sendSeen(id, at, isNewTask, summary) {
  const { applied, new_task: shown } = await call('POST', '/api/status', {
    bot_id: id,
    status: 'working',
    seen_at: at,
    ...(isNewTask ? { new_task: true } : {}),
  });
  if (isNewTask) {
    if (shown === undefined) return 'sent as a chat, this office does not show new tasks yet';
    return shown ? 'sent' : 'the office has this task already';
  }
  return applied === false ? 'the office has this one or a newer one' : 'sent';
}

/** An office from before the 8 hour rule ignores the time, and would take an old chat for a new one. */
async function deliver({ kind, id, at, past, again = false, text = '', shots = [], project }) {
  let result;
  try {
    if (past && !(await takesEarlierTimes())) result = OLD_OFFICE;
    else {
      result = await sendSeen(id, at, kind === 'task' && !past && !again, text);
      if (kind === 'task' && (text || shots.length > 0 || project)) {
        const packed = shotsOf(shots);
        await sendHistory({
          kind: 'task', bot_id: id, at, summary: text || undefined, project: project || undefined,
          shots: packed.shots,
        });
        if (packed.skipped.length > 0) result = `${result}; skipped screenshot ${packed.skipped.join(', ')}`;
      }
    }
  } catch (error) {
    note({ bot: id, at, result: `failed: ${explain(error)}` });
    throw error;
  }
  note({ bot: id, at, result });
  return result;
}

/** Ends the boost and marks the task finished. An office from before this refuses it, and changes nothing. */
async function sendDone(id, at, text = '', shots = []) {
  const { cleared } = await call('POST', '/api/status', { bot_id: id, done: true, done_at: at });
  const packed = shotsOf(shots);
  if (text || packed.shots.length > 0) {
    await sendHistory({ kind: 'done', bot_id: id, at, text: text || undefined, shots: packed.shots });
  }
  const note = packed.skipped.length > 0 ? `; skipped screenshot ${packed.skipped.join(', ')}` : '';
  return `${cleared ? 'boost cleared' : 'there was no boost to clear'}${note}`;
}

async function sendUpdate(id, at, text, shots) {
  const packed = shotsOf(shots);
  if (!text && packed.shots.length === 0) {
    return packed.skipped.length > 0 ? `skipped screenshot ${packed.skipped.join(', ')}` : 'nothing to send';
  }
  const answer = await sendHistory({
    kind: 'update', bot_id: id, at, text: text || undefined, shots: packed.shots,
  });
  if (answer?.missing) return 'this office does not keep work history yet';
  return packed.skipped.length > 0 ? `sent; skipped screenshot ${packed.skipped.join(', ')}` : 'sent';
}

const showSeen = ({ kind, id, at, result }) => `${nameOf(id).padEnd(13)} ${kind} ${at}  ${result}`;

function enqueue(job) {
  try {
    mkdirSync(SEEN_DIR, { recursive: true, mode: 0o700 });
    appendFileSync(QUEUE, `${JSON.stringify({ ...job, qid: `${Date.now()}-${Math.random().toString(16).slice(2)}` })}\n`, { mode: 0o600 });
    spawnDetached(DRAIN);
  } catch {
    spawnDetached(JOB, JSON.stringify(job));
  }
}

function spawnDetached(...argv) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...argv], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  child.on('error', () => {});
  child.unref();
}

function readQueue() {
  try {
    return readFileSync(QUEUE, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function writeQueue(jobs) {
  writeFileSync(QUEUE, jobs.map((job) => JSON.stringify(job)).join('\n') + (jobs.length ? '\n' : ''), { mode: 0o600 });
}

async function processJob(job) {
  if (job.kind === 'update') return sendUpdate(job.id, job.at, job.text, job.shots ?? []);
  if (job.kind === 'done') return sendDone(job.id, job.at, job.text, job.shots ?? []);
  return deliver(job);
}

function takeLock() {
  try {
    mkdirSync(LOCK);
    writeFileSync(join(LOCK, 'pid'), String(process.pid));
    return true;
  } catch {
    try {
      const age = Date.now() - statSync(LOCK).mtimeMs;
      if (age < LOCK_STALE_MS) return false;
      rmSync(LOCK, { recursive: true, force: true });
      mkdirSync(LOCK);
      writeFileSync(join(LOCK, 'pid'), String(process.pid));
      return true;
    } catch {
      return false;
    }
  }
}

async function drainQueue() {
  mkdirSync(SEEN_DIR, { recursive: true, mode: 0o700 });
  if (!takeLock()) return;
  try {
    for (;;) {
      const jobs = readQueue();
      if (jobs.length === 0) break;
      const job = jobs[0];
      for (const pause of [...RETRY_MS, null]) {
        try {
          await processJob(job);
          break;
        } catch (error) {
          if (!(error instanceof Offline) || pause === null) break;
          await sleep(pause);
        }
      }
      writeQueue(readQueue().filter((item) => item.qid !== job.qid));
    }
  } finally {
    rmSync(LOCK, { recursive: true, force: true });
    if (readQueue().length > 0) spawnDetached(DRAIN);
    else if (process.env.OFFICE_SYNC !== '0') spawnDetached(SYNC);
  }
}

/** The office gets to know right away, but the caller never has to wait for that. */
async function checkIn(kind, args) {
  const chat = readSeen(kind, args);
  const saved = kind === 'seen' || kind === 'task' ? note({ bot: chat.id, at: chat.at, kind }) : true;
  if (chat.wait) {
    const result = kind === 'done' ? await sendDone(chat.id, chat.at, chat.text, chat.shots)
      : kind === 'update' ? await sendUpdate(chat.id, chat.at, chat.text, chat.shots)
        : await deliver(chat);
    return showSeen({ ...chat, result });
  }
  if (kind === 'seen') sendLater(chat);
  else enqueue(chat);
  if (kind === 'update') return `${nameOf(chat.id)} update at ${chat.at}`;
  if (kind === 'done') return `${nameOf(chat.id)} done at ${chat.at}`;
  const what = kind === 'task' ? 'got a new task' : 'seen';
  return `${nameOf(chat.id)} ${what} at ${chat.at}${saved ? '' : ' (could not be recorded on this machine)'}`;
}

function sendLater(chat) {
  spawnDetached(DELIVER, chat.kind, chat.id, chat.at, chat.past ? 'past' : 'now');
}

async function deliverInBackground([kind, id, at, when]) {
  for (const pause of [...RETRY_MS, null]) {
    try {
      await deliver({ kind, id, at, past: when === 'past' });
      return;
    } catch (error) {
      if (!(error instanceof Offline) || pause === null) return;
      await sleep(pause);
    }
  }
}

function ghJson(args) {
  const result = spawnSync('gh', args, { encoding: 'utf8', timeout: 30_000 });
  if (result.status !== 0) throw new Problem('gh could not read GitHub. Sign in with gh auth login.');
  return JSON.parse(result.stdout || '[]');
}

function belongs(botId, repo) {
  const own = BUILDERS[botId];
  if (!own) return false;
  if (own === 'all') return true;
  return own.some((name) => name.toLowerCase() === repo.toLowerCase());
}

async function collectActivity() {
  if (CONFIG_PROBLEM) throw new Problem(CONFIG_PROBLEM);
  if (!OWNER) throw new Problem('There is no github.owner in office.config.json, so there is nothing to sync.');
  const repos = ghJson(['repo', 'list', OWNER, '--limit', '100', '--json', 'name,isFork,owner,pushedAt']);
  const bots = Object.fromEntries(Object.keys(BUILDERS).map((id) => [id, []]));
  const needed = new Set(Object.values(BUILDERS).flatMap((own) => (own === 'all' ? [] : own.map((name) => name.toLowerCase()))));
  const usable = repos
    .filter((repo) => !repo.isFork && (repo.owner?.login ?? OWNER).toLowerCase() === OWNER.toLowerCase() && !SKIP_REPOS.test(repo.name))
    .sort((a, b) => Date.parse(b.pushedAt ?? 0) - Date.parse(a.pushedAt ?? 0));
  const chosen = usable.filter((repo, index) => needed.has(repo.name.toLowerCase()) || index < RECENT_REPOS);
  for (const repo of chosen) {
    const name = repo.name;
    let commits = [];
    let pulls = [];
    try {
      commits = ghJson(['api', `repos/${OWNER}/${name}/commits?per_page=8`]);
    } catch {
      commits = [];
    }
    try {
      pulls = ghJson(['api', `repos/${OWNER}/${name}/pulls?state=open&per_page=8`]);
    } catch {
      pulls = [];
    }
    const items = [
      ...commits.flatMap((row) => {
        const title = String(row.commit?.message ?? '').split('\n')[0] ?? '';
        const at = row.commit?.author?.date ?? row.commit?.committer?.date;
        const sha = row.sha;
        if (!title || !at || !sha) return [];
        return [{ type: 'commit', repo: name, title, url: `https://github.com/${OWNER}/${name}/commit/${sha}`, at }];
      }),
      ...pulls.flatMap((row) => {
        if (!row.number || !row.title || !row.updated_at) return [];
        return [{
          type: 'pr', repo: name, title: row.title, url: `https://github.com/${OWNER}/${name}/pull/${row.number}`,
          at: row.updated_at, number: row.number, state: 'open',
        }];
      }),
    ];
    for (const id of Object.keys(BUILDERS)) {
      if (belongs(id, name)) bots[id].push(...items);
    }
  }
  for (const id of Object.keys(bots)) {
    const pulls = bots[id].filter((item) => item.type === 'pr').sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 12);
    const commits = bots[id].filter((item) => item.type === 'commit').sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 18);
    bots[id] = [...pulls, ...commits];
  }
  return bots;
}

async function syncNow() {
  const bots = await collectActivity();
  const answer = await sendHistory({ kind: 'sync', bots });
  if (answer?.missing) throw new Problem('This office does not keep GitHub activity yet.');
  return `Synced GitHub activity for ${Object.keys(bots).length} builders.`;
}

async function maybeSync() {
  if (!OWNER || Object.keys(BUILDERS).length === 0) return;
  try {
    const check = await sendHistory({ kind: 'sync-check' });
    if (check?.missing || check?.due !== true) return;
    await syncNow();
  } catch {
    // A missed sync never holds up a check-in.
  }
}

function resolveBot(name) {
  return IDS.get(plain(name)) ?? (Object.hasOwn(COWORKERS, name) ? name : null);
}

async function importFile(file) {
  if (!file) throw new Problem('Which file? Add a path.');
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const folder = dirname(resolve(file));
  const bots = {};
  const unknown = [];
  const skipped = [];
  for (const [name, value] of Object.entries(raw.bots ?? {})) {
    const id = resolveBot(name);
    if (!id || typeof value !== 'object' || value === null) {
      unknown.push(name);
      continue;
    }
    const tasks = [];
    for (const task of value.tasks ?? []) {
      const shots = [];
      for (const shot of (task.screenshots ?? []).slice(0, MAX_SHOTS)) {
        if (typeof shot !== 'string') continue;
        const packed = compressShot(resolve(folder, shot));
        if (packed) shots.push(packed);
        else skipped.push(skippedShot(shot));
      }
      tasks.push({ ...task, screenshots: undefined, shots });
    }
    bots[id] = { tasks };
  }
  if (unknown.length > 0) throw new Problem(`Unknown coworker: ${unknown.join(', ')}`);
  let imported = 0;
  for (const [id, value] of Object.entries(bots)) {
    for (const task of value.tasks) {
      const answer = await sendHistory({ kind: 'import', bots: { [id]: { tasks: [task] } } });
      if (answer?.missing) throw new Problem('This office does not keep work history yet.');
      imported += answer?.imported ?? 0;
    }
  }
  const extra = skipped.length > 0 ? ` Skipped screenshot ${skipped.join(', ')}.` : '';
  return `Imported ${imported} tasks for ${Object.keys(bots).length} coworkers.${extra}`;
}

const COMMANDS = {
  seen: (args) => checkIn('seen', args),
  task: (args) => checkIn('task', args),
  update: (args) => checkIn('update', args),
  done: (args) => checkIn('done', args),
  import: ([file]) => importFile(file),
  sync: () => syncNow(),
  async record() {
    const chats = readRecord();
    return chats.length > 0 ? chats.map(showSeen).join('\n') : 'Nothing recorded on this machine.';
  },
  async replay() {
    const chats = readRecord();
    if (chats.length === 0) return 'Nothing recorded on this machine.';
    if (!(await takesEarlierTimes())) {
      throw new Problem('This office does not take earlier times yet. Nothing was sent. Try again after the update.');
    }
    let failed = 0;
    for (const { kind, id, at } of chats) {
      let result;
      try {
        result = await deliver({ kind, id, at, past: false, again: true });
      } catch (error) {
        failed += 1;
        result = `failed: ${explain(error)}`;
      }
      console.log(showSeen({ kind, id, at, result }));
    }
    if (failed > 0) throw new Problem(`${failed} of ${chats.length} did not get through. Run replay again later.`);
    return `Replayed ${chats.length}.`;
  },
  async names() {
    if (CONFIG_PROBLEM) throw new Problem(CONFIG_PROBLEM);
    if (TEAM.length === 0) return 'There are no coworkers in office.config.json yet.';
    return Object.entries(COWORKERS)
      .map(([id, [name, ...others]]) => {
        const best = name.toLowerCase().replace(/[^a-z0-9-]/g, '');
        const also = [...new Set([name, id, ...others])].filter((other) => other !== best);
        return `${best.padEnd(12)} ${also.join(', ')}`.trimEnd();
      })
      .join('\n');
  },
  async working([name, ...words]) {
    const id = needBot(name);
    const summary = words.join(' ').trim();
    const { bot } = await call('POST', '/api/status', {
      bot_id: id,
      status: 'working',
      ...(summary ? { task_summary: summary } : {}),
    });
    return describe(id, bot);
  },
  async idle([name]) {
    const id = needBot(name);
    const { bot } = await call('POST', '/api/status', { bot_id: id, status: 'idle' });
    return describe(id, bot);
  },
  async list() {
    const { mode, bots } = await call('GET', '/api/status');
    const lines = Object.entries(bots).map(([id, bot]) => describe(id, bot));
    const working = Object.values(bots).filter((bot) => bot.status === 'working').length;
    const note = mode === 'live' ? '' : ' (demo mode, the server has no database)';
    return [...lines, `${working} working, ${lines.length - working} idle${note}`].join('\n');
  },
  async whips() {
    const { events } = await call('GET', '/api/whip');
    if (events.length === 0) return 'No whips waiting.';
    return events
      .map(({ id, bot_id: bot, action, created_at: at, payload }) =>
        `#${id} ${bot} ${action} ${at}${payload ? ` ${JSON.stringify(payload)}` : ''}`)
      .join('\n');
  },
  async ack(args) {
    const ids = args.map((id) => Number(id.replace(/^#/, '')));
    if (ids.length === 0 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      throw new Problem('Add one or more whip ids, as shown by: office-status whips');
    }
    const { acknowledged } = await call('POST', '/api/whip/ack', { ids });
    return acknowledged.length > 0 ? `Handled: ${acknowledged.join(', ')}` : 'Nothing to do, those were handled already.';
  },
};

/** Anything unexpected is reported by type only, because its message could quote a header. */
function explain(error) {
  return error instanceof Problem ? error.message : `Something went wrong (${error?.name ?? 'unknown'}).`;
}

const DRAIN = '--drain';
const JOB = '--job';
const DELIVER = '--deliver';
const SYNC = '--sync';
const NEVER_FAIL = ['seen', 'task', 'done', 'update'];
const [name, ...args] = process.argv.slice(2);
// A caller that hangs up early is not a problem either.
if (NEVER_FAIL.includes(name)) for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
if (!name || ['help', '-h', '--help'].includes(name)) {
  console.log(HELP);
} else if (name === DRAIN) {
  await drainQueue();
} else if (name === JOB) {
  try {
    await processJob(JSON.parse(args[0] ?? '{}'));
  } catch {
    // Background delivery never reports to the caller.
  }
} else if (name === DELIVER) {
  await deliverInBackground(args);
} else if (name === SYNC) {
  await maybeSync();
} else if (!Object.hasOwn(COMMANDS, name)) {
  console.error(`Unknown command: ${name}\n\n${HELP}`);
  process.exitCode = 2;
} else {
  try {
    console.log(await COMMANDS[name](args));
  } catch (error) {
    console.error(explain(error));
    process.exitCode = NEVER_FAIL.includes(name) && !args.includes('--wait') ? 0 : 1;
  }
}
