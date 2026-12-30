import { isBot, unauthorized } from './auth.js';
import { database } from './db.js';
import { badRequest, guard, json, readBody } from './http.js';
import { withSchema } from './schema.js';

const MAX_IDS = 100;

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** Marks whip events as handled. Shared by PATCH /api/whip and POST /api/whip/ack. */
export function acknowledge(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isBot(request)) return unauthorized();
    const body = await readBody(request);
    const ids: unknown = body?.ids ?? (body?.id === undefined ? undefined : [body.id]);
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS || !ids.every(isId)) {
      return badRequest(`Send { id } or { ids } with 1 to ${MAX_IDS} whip event ids.`);
    }
    const sql = database();
    if (!sql) return json({ ok: true, mode: 'demo', acknowledged: [] });
    const rows = await withSchema(sql, () => sql`
      UPDATE whip_events SET handled_at = NOW()
      WHERE id = ANY(${ids}::bigint[]) AND handled_at IS NULL
      RETURNING id`);
    return json({ ok: true, acknowledged: rows.map((row) => Number(row.id)).sort((a, b) => a - b) });
  });
}
