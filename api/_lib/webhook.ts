import { createHmac } from 'node:crypto';

const TIMEOUT = 4000;

export interface WhipEvent {
  event: 'office.whip';
  whip_id: number;
  bot_id: string;
  action: string;
  swarm_level: number;
  payload: Record<string, unknown> | null;
  /** ISO timestamp. */
  timestamp: string;
}

export const signBody = (body: string, secret: string): string =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/** True once the other side accepted the event. A webhook that is missing, slow or broken never stops a whip. */
export async function sendWebhook(event: WhipEvent): Promise<boolean> {
  const url = process.env.OFFICE_WHIP_WEBHOOK_URL;
  if (!url) return false;
  const body = JSON.stringify(event);
  const secret = process.env.OFFICE_WHIP_WEBHOOK_SECRET;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Office-Signature': signBody(body, secret) } : {}) },
      body,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    return response.ok;
  } catch (error) {
    console.warn('Whip webhook failed:', error instanceof Error ? error.name : 'unknown error');
    return false;
  }
}
