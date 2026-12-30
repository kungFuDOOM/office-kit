/** The game's side of api/links.ts. Everything that comes back is checked again before it is shown. */
import { cleanTasks, isAccessLevel, isShareLevel, parseFloor, type AccessLevel, type Floor, type FloorTask, type ShareLevel } from './types';

const TIMEOUT = 12_000;

/** A floor other than this office: a guest's, pushed here, or one of an office this one joined. */
export interface FloorRef {
  kind: 'guest' | 'visit';
  /** The invite for a guest floor, the link for a visit. */
  id: number;
}

export interface InviteRow {
  id: number;
  label: string;
  accessLevel: AccessLevel;
  shareLevel: ShareLevel;
  lastSeenAt: string | null;
  guestFloor: { officeName: string; shareLevel: ShareLevel; updatedAt: string | null } | null;
}

export interface LinkRow {
  id: number;
  url: string;
  officeName: string;
  accessLevel: AccessLevel;
  shareLevel: ShareLevel;
  myShareLevel: ShareLevel;
  lastSyncedAt: string | null;
  revoked: boolean;
}

export interface Overview {
  mode: 'live' | 'demo';
  invites: InviteRow[];
  links: LinkRow[];
}

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

export interface FloorView extends Floor {
  /** Only known for a visit. A guest floor exists because of a full invite. */
  accessLevel: AccessLevel;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function failure(status: number, body: unknown): string {
  if (isObject(body) && typeof body.message === 'string') return body.message;
  if (status === 401) return 'Please sign in with the owner passcode again. Linking is for the owner only.';
  if (status === 429) return 'Too many requests. Wait a minute and try again.';
  if (status === 503) return 'Linking offices needs a live database.';
  if (status === 404) return 'That floor is not there any more.';
  return 'The office did not answer. Try again.';
}

export const floorQuery = ({ kind, id }: FloorRef): string => `${kind === 'guest' ? 'floor' : 'link'}=${id}`;

export class LinksClient {
  constructor(private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init)) {}

  private async ask<T>(query: string, read: (body: Record<string, unknown>) => T | null, send?: object): Promise<Result<T>> {
    try {
      const response = await this.fetchFn(`/api/links${query}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(TIMEOUT),
        ...(send ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(send) } : {}),
      });
      const body: unknown = await response.json().catch(() => null);
      const value = response.ok && isObject(body) ? read(body) : null;
      if (value !== null) return { ok: true, value };
      // A static host answers with a page or nothing, which means there is no API at all.
      const status = response.ok || response.status === 405 ? 503 : response.status;
      return { ok: false, status, message: failure(status, body) };
    } catch {
      return { ok: false, status: 0, message: failure(0, null) };
    }
  }

  overview(sync = false): Promise<Result<Overview>> {
    return this.ask(sync ? '?sync=1' : '', (body) => {
      if ((body.mode !== 'live' && body.mode !== 'demo') || !Array.isArray(body.invites) || !Array.isArray(body.links)) return null;
      return { mode: body.mode, invites: body.invites as InviteRow[], links: body.links as LinkRow[] };
    });
  }

  create(input: { label: string; accessLevel: AccessLevel; shareLevel: ShareLevel }): Promise<Result<string>> {
    return this.ask('', (body) => (typeof body.code === 'string' ? body.code : null), { action: 'create', ...input });
  }

  join(input: { code: string; shareLevel: ShareLevel; bypass: string }): Promise<Result<string>> {
    return this.ask('', (body) => (typeof body.officeName === 'string' ? body.officeName : null), { action: 'join', ...input });
  }

  revoke(id: number): Promise<Result<true>> {
    return this.ask('', () => true, { action: 'revoke', id });
  }

  unlink(id: number): Promise<Result<true>> {
    return this.ask('', () => true, { action: 'unlink', id });
  }

  floor(ref: FloorRef): Promise<Result<FloorView>> {
    return this.ask(`?${floorQuery(ref)}`, (body) => {
      const floor = parseFloor(body.floor);
      if (!floor) return null;
      const access = isObject(body.floor) ? body.floor.accessLevel : null;
      return { ...floor, accessLevel: isAccessLevel(access) ? access : 'full' };
    });
  }

  /** Null when the history could not be fetched. */
  async tasks(ref: FloorRef, botId: string, level: ShareLevel): Promise<FloorTask[] | null> {
    if (level === 'status' || !isShareLevel(level)) return [];
    const result = await this.ask(`?${floorQuery(ref)}&bot=${encodeURIComponent(botId)}`, (body) =>
      Array.isArray(body.tasks) ? cleanTasks(body.tasks, level) : null,
    );
    return result.ok ? result.value : null;
  }

  shotUrl(ref: FloorRef, id: number): string {
    return `/api/links?${floorQuery(ref)}&shot=${id}`;
  }
}
