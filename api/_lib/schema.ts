import type { NeonQueryFunction } from '@neondatabase/serverless';

type Sql = NeonQueryFunction<false, false>;

let ready = false;

/** Additive tables for laptop history, screenshots and GitHub activity. Runs once per isolate. */
export async function ensureSchema(sql: Sql): Promise<void> {
  if (ready) return;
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
  await sql`CREATE INDEX IF NOT EXISTS work_tasks_bot_started ON work_tasks (bot_id, started_at DESC)`;
  await sql`CREATE INDEX IF NOT EXISTS work_shots_created ON work_shots (created_at)`;
  ready = true;
}

export function resetSchemaCache(): void {
  ready = false;
}

/** Runs a history query, and creates the tables only when they are missing. */
export async function withSchema<T>(sql: Sql, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/does not exist|undefined_table/i.test(message)) throw error;
    ready = false;
    await ensureSchema(sql);
    return run();
  }
}
