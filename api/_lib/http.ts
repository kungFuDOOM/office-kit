const MAX_BODY = 16 * 1024;

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', ...headers },
  });
}

export function badRequest(message: string): Response {
  return json({ error: 'bad_request', message }, 400);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The body as an object, or null when it is too large or anything else. */
export async function readBody(request: Request, limit = MAX_BODY): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (text.length > limit) return null;
    const body: unknown = JSON.parse(text);
    return isObject(body) ? body : null;
  } catch {
    return null;
  }
}

/** Keeps the details of a database problem in the server log, by name only, and out of the response. */
export async function guard(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    console.error('Office API request failed:', error instanceof Error ? error.name : 'unknown error');
    return json({ error: 'server_error' }, 500);
  }
}
