import type { NeonQueryFunction } from '@neondatabase/serverless';

type Sql = NeonQueryFunction<false, false>;

/** The one setup of this isolate, shared by every request that needs it. */
let setup: Promise<void> | null = null;
let ready = false;
/** Another isolate can create the same table at the same moment, which fails once although IF NOT EXISTS is there. */
const ATTEMPTS = 3;

/** Creates whatever tables of the office are missing. Additive only, and runs once per isolate. */
export function ensureSchema(sql: Sql): Promise<void> {
  setup ??= createWithRetry(sql).then(
    () => {
      ready = true;
    },
    (error: unknown) => {
      setup = null;
      throw error;
    },
  );
  return setup;
}

async function createWithRetry(sql: Sql): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await createTables(sql);
    } catch (error) {
      if (attempt >= ATTEMPTS) throw error;
    }
  }
}

async function createTables(sql: Sql): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS bot_status (
      bot_id text PRIMARY KEY,
      status text NOT NULL DEFAULT 'idle',
      task_summary text,
      swarm_level integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS whip_events (
      id bigserial PRIMARY KEY,
      bot_id text NOT NULL,
      action text NOT NULL DEFAULT 'swarm',
      payload jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      handled_at timestamptz
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_tasks (
      id bigserial PRIMARY KEY,
      bot_id text NOT NULL,
      project text,
      summary text,
      state text NOT NULL DEFAULT 'in_progress',
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz,
      source_key text,
      UNIQUE (bot_id, source_key)
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_updates (
      id bigserial PRIMARY KEY,
      task_id bigint NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
      bot_id text NOT NULL,
      body text NOT NULL,
      at timestamptz NOT NULL DEFAULT now(),
      source_key text,
      UNIQUE (bot_id, source_key)
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS work_shots (
      id bigserial PRIMARY KEY,
      task_id bigint NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
      bot_id text NOT NULL,
      mime text NOT NULL,
      bytes bytea NOT NULL,
      byte_size integer NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      source_key text,
      UNIQUE (bot_id, source_key)
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS repo_items (
      bot_id text NOT NULL,
      kind text NOT NULL,
      repo text NOT NULL,
      title text NOT NULL,
      url text NOT NULL,
      at timestamptz NOT NULL,
      number integer,
      state text,
      PRIMARY KEY (bot_id, url)
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS office_sync (
      key text PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS office_invites (
      id bigserial PRIMARY KEY,
      label text NOT NULL DEFAULT '',
      access_level text NOT NULL,
      share_level text NOT NULL,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz,
      revoked_at timestamptz
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS office_links (
      id bigserial PRIMARY KEY,
      host_url text NOT NULL,
      token text NOT NULL,
      bypass_secret text,
      office_name text NOT NULL,
      access_level text NOT NULL,
      share_level text NOT NULL,
      guest_share_level text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      last_synced_at timestamptz,
      revoked boolean NOT NULL DEFAULT false,
      UNIQUE (host_url, token)
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS office_guest_floors (
      invite_id bigint PRIMARY KEY REFERENCES office_invites(id) ON DELETE CASCADE,
      office_name text NOT NULL,
      share_level text NOT NULL,
      bots jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS office_guest_shots (
      invite_id bigint NOT NULL REFERENCES office_invites(id) ON DELETE CASCADE,
      shot_id bigint NOT NULL,
      mime text NOT NULL,
      bytes bytea NOT NULL,
      PRIMARY KEY (invite_id, shot_id)
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS owner_tasks (
      id bigserial PRIMARY KEY,
      bot_id text NOT NULL,
      task text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      delivery_status text NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'delivered', 'failed')),
      response_status integer,
      delivered_at timestamptz
    )`;
  await sql`CREATE INDEX IF NOT EXISTS owner_tasks_created ON owner_tasks (created_at)`;
  await sql`CREATE INDEX IF NOT EXISTS work_tasks_bot_started ON work_tasks (bot_id, started_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_shots_created ON work_shots (created_at)`;
}

export function resetSchemaCache(): void {
  setup = null;
  ready = false;
}

/**
 * Runs a query, and creates the tables only when they are missing. `run` is tried again after that, so give it one
 * statement, or only reads.
 */
export async function withSchema<T>(sql: Sql, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/does not exist|undefined_table/i.test(message)) throw error;
    // A setup that finished is out of date now. One that is still running is worth waiting for.
    if (ready) resetSchemaCache();
    await ensureSchema(sql);
    return run();
  }
}
