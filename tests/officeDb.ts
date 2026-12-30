import { PGlite } from '@electric-sql/pglite';
import { resetSchemaCache } from '../api/_lib/schema';

/** The tables of the real database, in memory. */
const SCHEMA = `
  CREATE TABLE bot_status (
    bot_id text PRIMARY KEY,
    status text NOT NULL DEFAULT 'idle',
    task_summary text,
    swarm_level integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE whip_events (
    id bigserial PRIMARY KEY,
    bot_id text NOT NULL,
    action text NOT NULL DEFAULT 'swarm',
    payload jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    handled_at timestamptz
  );
  CREATE TABLE work_tasks (
    id bigserial PRIMARY KEY,
    bot_id text NOT NULL,
    project text,
    summary text,
    state text NOT NULL DEFAULT 'in_progress',
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    source_key text,
    UNIQUE (bot_id, source_key)
  );
  CREATE TABLE work_updates (
    id bigserial PRIMARY KEY,
    task_id bigint NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
    bot_id text NOT NULL,
    body text NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    source_key text,
    UNIQUE (bot_id, source_key)
  );
  CREATE TABLE work_shots (
    id bigserial PRIMARY KEY,
    task_id bigint NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
    bot_id text NOT NULL,
    mime text NOT NULL,
    bytes bytea NOT NULL,
    byte_size integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    source_key text,
    UNIQUE (bot_id, source_key)
  );
  CREATE TABLE repo_items (
    bot_id text NOT NULL,
    kind text NOT NULL,
    repo text NOT NULL,
    title text NOT NULL,
    url text NOT NULL,
    at timestamptz NOT NULL,
    number integer,
    state text,
    PRIMARY KEY (bot_id, url)
  );
  CREATE TABLE office_sync (
    key text PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now()
  );`;

export const db = new PGlite();

/** A database that was just made: no tables at all. */
export async function emptyDatabase(): Promise<void> {
  resetSchemaCache();
  await db.exec('DROP TABLE IF EXISTS work_shots, work_updates, work_tasks, repo_items, office_sync, bot_status, whip_events');
}

export async function emptyOffice(): Promise<void> {
  await emptyDatabase();
  await db.exec(SCHEMA);
}

/** Stands in for the driver, with the same tagged template. */
export const neon = () => async (strings: TemplateStringsArray, ...values: unknown[]) => {
  const text = strings.reduce((sql, part, i) => `${sql}$${i}${part}`);
  return (await db.query(text, values)).rows;
};
