import type { Cue } from '../arcade/types';
import { defaultStorage, type StorageLike } from '../state/progress';

const KEY = 'office.arcade.sound';
const VOLUME = 0.11;
/** Hits on a wall or a paddle can come in bunches. One of a kind at a time is plenty. */
const MIN_GAP = 0.03;

interface Note {
  type: OscillatorType;
  from: number;
  to: number;
  length: number;
  /** Seconds after the cue. */
  at?: number;
  peak?: number;
}

const beep = (from: number, to: number, length: number, at = 0, peak = 1): Note => ({
  type: 'square', from, to, length, at, peak,
});
const thud = (from: number, to: number, length: number, at = 0, peak = 1): Note => ({
  type: 'sawtooth', from, to, length, at, peak,
});
const soft = (from: number, to: number, length: number, at = 0, peak = 1): Note => ({
  type: 'triangle', from, to, length, at, peak,
});

const SOUNDS: Readonly<Record<Cue, readonly Note[]>> = {
  start: [beep(330, 330, 0.07), beep(494, 494, 0.07, 0.08), beep(659, 659, 0.12, 0.16)],
  over: [soft(392, 370, 0.16, 0.25), soft(311, 294, 0.16, 0.42), soft(233, 196, 0.34, 0.59)],
  record: [beep(659, 659, 0.08), beep(784, 784, 0.08, 0.09), beep(1047, 1047, 0.18, 0.18)],
  eat: [beep(440, 880, 0.09), beep(880, 1175, 0.06, 0.07, 0.6)],
  crash: [thud(220, 50, 0.3)],
  launch: [soft(300, 700, 0.12)],
  wall: [soft(300, 280, 0.04, 0, 0.7)],
  paddle: [soft(220, 440, 0.07)],
  crack: [beep(240, 200, 0.05, 0, 0.7)],
  brick: [beep(620, 540, 0.06, 0, 0.8)],
  lost: [thud(330, 70, 0.35, 0, 0.8)],
  clear: [beep(523, 523, 0.08), beep(659, 659, 0.08, 0.09), beep(784, 784, 0.08, 0.18), beep(1047, 1047, 0.2, 0.27)],
  shot: [beep(900, 300, 0.07, 0, 0.35)],
  chip: [beep(260, 180, 0.05, 0, 0.7)],
  blast: [thud(260, 60, 0.16, 0, 0.8)],
  hurt: [thud(400, 40, 0.4)],
};

/** The beeps of the arcade cabinets. Silent, never an error, wherever Web Audio is missing or blocked. */
export class ArcadeAudio {
  private context: AudioContext | null = null;
  private readonly last = new Map<Cue, number>();
  private off = false;

  constructor(private readonly storage: StorageLike | null = defaultStorage()) {
    try {
      this.off = storage?.getItem(KEY) === 'off';
    } catch {
      // Blocked storage: the sound starts out on.
    }
  }

  get muted(): boolean {
    return this.off;
  }

  toggle(): void {
    this.off = !this.off;
    try {
      this.storage?.setItem(KEY, this.off ? 'off' : 'on');
    } catch {
      // The choice lasts for this visit only.
    }
  }

  /** Browsers only allow sound after user input, so this is called from every press. */
  unlock(): void {
    try {
      this.context ??= new AudioContext();
      if (this.context.state !== 'running') void this.context.resume().catch(() => undefined);
    } catch {
      // No Web Audio here.
    }
  }

  /** Lets the sound hardware rest while nobody plays. */
  sleep(): void {
    void this.context?.suspend().catch(() => undefined);
  }

  play(cue: Cue): void {
    const { context } = this;
    if (this.off || !context || context.state !== 'running') return;
    const now = context.currentTime;
    if (now - (this.last.get(cue) ?? -1) < MIN_GAP) return;
    this.last.set(cue, now);
    try {
      for (const note of SOUNDS[cue]) playNote(context, now, note);
    } catch {
      // A missing sound must never stop the game.
    }
  }
}

function playNote(context: AudioContext, now: number, note: Note): void {
  const at = now + (note.at ?? 0);
  const end = at + note.length;
  const source = context.createOscillator();
  source.type = note.type;
  source.frequency.setValueAtTime(note.from, at);
  source.frequency.exponentialRampToValueAtTime(note.to, end);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(VOLUME * (note.peak ?? 1), at + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  source.connect(gain).connect(context.destination);
  source.start(at);
  source.stop(end);
}
