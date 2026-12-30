import { STAFF_ORDER } from '../content/staff';
import type { BotLive, LiveBots } from './status';

/** Made up statuses for tests and screenshots, picked with ?statusMode= in the address. */
export const STATUS_MODES = ['all-working', 'all-idle', 'mixed', 'demo-swarm'] as const;
export type StatusMode = (typeof STATUS_MODES)[number];

const TASKS: readonly string[] = [
  'Sorting the sprint board and handing out the next tasks',
  'Fixing a login screen that forgot its manners',
  'Painting new tiles for the sunset level',
  'Reviewing the access logs from last night',
  'Rendering the launch video, scene 4 of 9',
  'Verifying the nightly backup',
  'Tidying the documentation index',
  'Trimming the roadmap deck to ten slides',
];

/** Who is at work in the mixed modes: every other coworker, starting with the first. */
const busy = (index: number): boolean => index % 2 === 0;

/** Unknown words are ignored, so a typo opens the normal office. */
export function parseStatusMode(value: string | null): StatusMode | null {
  return STATUS_MODES.find((mode) => mode === value) ?? null;
}

export function demoStatus(mode: StatusMode, ids: readonly string[] = STAFF_ORDER): LiveBots {
  return new Map(
    ids.map((id, i): [string, BotLive] => {
      const works = mode === 'all-working' || (mode !== 'all-idle' && busy(i));
      // Two at work get a swarm to show off. They are far enough down the list to sit in the big coding rooms.
      const swarm = mode === 'demo-swarm' && (i === 2 || i === 4) ? 3 - i / 2 : 0;
      return [id, works ? { status: 'working', task: TASKS[i % TASKS.length]!, swarm } : { status: 'idle', task: null, swarm: 0 }];
    }),
  );
}
