import { CONFIG, type Coworker } from '../config/office';

export interface StaffInfo {
  id: string;
  name: string;
  role: string;
  /** One sentence about what this coworker does. */
  job: string;
  lines: string[];
}

/** Small talk that suits any team. Everyone gets three of these. */
export const SMALL_TALK: readonly string[] = [
  'I fixed one thing and two more came out to say thank you. I have named them.',
  'Good news: it works. Better news: I even know why.',
  'It is a tiny change, I promise. Famous last words, lovingly preserved.',
  'I made a plan, then a backup plan, then a snack. Only one of them is finished.',
  'My to-do list and I are no longer on speaking terms. We are on writing terms.',
  'I wrote it down, so future me can be mildly impressed.',
  'Drink some water. That was the whole message. You are welcome.',
  'I tested it twice. The second time was for emotional support.',
  'Somebody left the meeting room tidy. I am investigating this miracle.',
  'I have a very good feeling about today. I also have a rollback plan.',
  'The coffee machine and I have an understanding. It hums, I wait.',
  'I renamed a folder and now I feel like a new person.',
  'If anybody asks, the ficus approved it.',
  'I am not stuck. I am circling the answer with great dignity.',
  'Ship it small, ship it often, snack in between.',
  'I left clear notes. Past me never did, so I am breaking the cycle.',
  'The best part of done is crossing it off with a very long line.',
  'I read the whole error message. All of it. It was right there.',
];

/** An evenly spread whole number that is always the same for the same text. */
export function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return (value ^ (value >>> 15)) >>> 0;
}

/** Three different lines, the same ones every time for the same id. */
function linesFor(id: string): string[] {
  const start = hash(id) % SMALL_TALK.length;
  return [0, 7, 13].map((step) => SMALL_TALK[(start + step) % SMALL_TALK.length]!);
}

function entry({ id, name, role, bio }: Coworker): StaffInfo {
  return { id, name, role, job: bio, lines: linesFor(id) };
}

export const STAFF: Record<string, StaffInfo> = Object.fromEntries(CONFIG.coworkers.map((c) => [c.id, entry(c)]));
export const STAFF_ORDER: string[] = CONFIG.coworkers.map((c) => c.id);

/** Never fails: someone the world knows but the config does not still gets a friendly entry. */
export function staffInfo(id: string, def?: { name: string; role: string }): StaffInfo {
  const known = Object.hasOwn(STAFF, id) ? STAFF[id] : undefined;
  if (known) return known;
  return {
    id,
    name: def?.name || id || 'New coworker',
    role: def?.role || 'Team member',
    job: 'Just joined the team and is settling in nicely.',
    lines: [
      "Hi! I'm new here. My desk has a plant and I've already told it everything.",
      "I'm still learning where everything is. So far I have found the snacks.",
      'Everyone is so friendly here. Even the printer beeped at me.',
    ],
  };
}
