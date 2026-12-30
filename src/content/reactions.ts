import type { Reaction, SlackKind } from '../sim/activity';
import { hash } from './staff';

/** Favorite ways to slack off, favorite first. The empty ones are the diligent people. */
const HABITS: readonly (readonly SlackKind[])[] = [
  ['phone', 'shuffle'],
  ['doze', 'phone'],
  ['phone', 'doze'],
  ['shuffle', 'phone'],
  ['shuffle', 'doze'],
  [],
];

/** Everyone gets one of these as a line of their own, the shared ones follow. */
const PERSONAL: readonly Record<Reaction, string>[] = [
  { startled: 'I was thinking! With my eyes closed!', annoyed: 'I was mid thought. It was a good one.' },
  { startled: 'That nap was on the calendar!', annoyed: 'This was not on the calendar.' },
  { startled: 'I was reviewing the inside of my eyelids!', annoyed: 'Requesting changes to that whip.' },
  { startled: 'I was backing up my dreams!', annoyed: 'I have a copy of that ouch now.' },
  { startled: 'Step one: wake up! Done!', annoyed: 'That was not on the checklist.' },
  { startled: 'Next slide! I mean, good morning!', annoyed: 'I am putting that in the appendix.' },
  { startled: 'I was on the phone for work! Really!', annoyed: 'Per my last email: ouch.' },
  { startled: 'It was a very long loading screen!', annoyed: 'I had that handled. Mostly.' },
];

const SHARED: Readonly<Record<Reaction, readonly string[]>> = {
  startled: [
    'YIKES! On it!',
    'I was resting my pixels!',
    'Wah! Working! Look at me work!',
    'It was a power nap! Power restored!',
    'Coffee mode: activated!',
    'Zoom zoom! Busy busy!',
    'Nobody told me it was Monday!',
  ],
  annoyed: [
    'Hey! I was already working!',
    'Rude. Productive, but rude.',
    'Wrong desk, friend!',
    'Do I look like a slacker?',
    'I had a flow state. Had.',
    'HR is going to love this one.',
    'Careful, I just dusted in here!',
  ],
};

/** What someone says when the whip calls in one more helper. */
const SWARM_LINES: readonly string[] = [
  'More hands! Fewer typos!',
  'Reinforcements are here!',
  'Swarm mode: engaged!',
  'I split the work in two! Sort of!',
  'Many bots, one keyboard!',
  'Now we are cooking in parallel!',
];

export function pickSwarmLine(last: string | undefined, rng: () => number): string {
  const lines = SWARM_LINES.filter((line) => line !== last);
  return lines[Math.floor(rng() * lines.length)] ?? 'Swarm mode: engaged!';
}

/** The same habits every time for the same id. */
export function slackHabits(id: string): readonly SlackKind[] {
  return HABITS[hash(id) % HABITS.length]!;
}

export function reactionLines(id: string, reaction: Reaction): string[] {
  return [PERSONAL[hash(id) % PERSONAL.length]![reaction], ...SHARED[reaction]];
}

/** The first line on the first try, then a random one that differs from the last. */
export function pickReaction(
  id: string,
  reaction: Reaction,
  last: string | undefined,
  rng: () => number,
): string {
  const lines = reactionLines(id, reaction);
  if (last === undefined) return lines[0] ?? '!';
  const others = lines.filter((line) => line !== last);
  return others[Math.floor(rng() * others.length)] ?? last;
}
