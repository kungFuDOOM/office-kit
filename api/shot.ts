import { isOwner, unauthorized } from './_lib/auth.js';
import { database } from './_lib/db.js';
import { readShot } from './_lib/history.js';
import { guard, json } from './_lib/http.js';

export function GET(request: Request): Promise<Response> {
  return guard(async () => {
    if (!isOwner(request)) return unauthorized();
    const id = Number(new URL(request.url).searchParams.get('id'));
    if (!Number.isSafeInteger(id) || id <= 0) return json({ error: 'bad_request', message: 'id has to be a screenshot number.' }, 400);
    const sql = database();
    if (!sql) return json({ error: 'not_found' }, 404);
    const shot = await readShot(sql, id);
    if (!shot) return json({ error: 'not_found' }, 404);
    return new Response(new Uint8Array(shot.bytes), {
      status: 200,
      headers: {
        'Content-Type': shot.mime,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
}
