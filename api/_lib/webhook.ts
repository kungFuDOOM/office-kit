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

export interface TaskEvent {
  type: 'office.task';
  taskId: number;
  /** Display name. */
  bot: string;
  botId: string;
  task: string;
  /** ISO timestamp. */
  sentAt: string;
}

/** Stripe style. The time is part of what is signed, so the receiver can turn away old requests. */
export const signTimed = (body: string, secret: string, time: number): string =>
  `t=${time},v1=${createHmac('sha256', secret).update(`${time}.${body}`).digest('hex')}`;

/** Unlike a whip, a task is never sent unsigned. */
export const taskLinkReady = (): boolean =>
  Boolean(process.env.OFFICE_TASK_WEBHOOK_URL && process.env.OFFICE_TASK_WEBHOOK_SECRET);

/** The status is null when there was no answer at all. */
export async function sendTaskWebhook(event: TaskEvent): Promise<{ delivered: boolean; status: number | null }> {
  const url = process.env.OFFICE_TASK_WEBHOOK_URL;
  const secret = process.env.OFFICE_TASK_WEBHOOK_SECRET;
  if (!url || !secret) return { delivered: false, status: null };
  const body = JSON.stringify(event);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Office-Signature': signTimed(body, secret, Math.floor(Date.now() / 1000)),
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    return { delivered: response.ok, status: response.status };
  } catch (error) {
    console.warn('Task webhook failed:', error instanceof Error ? error.name : 'unknown error');
    return { delivered: false, status: null };
  }
}
