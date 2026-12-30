import { assetUrl } from '../world/loader';

export interface WhipSound {
  /** Plays the crack, with a cartoon yelp when it got somebody moving. */
  crack(yelp: boolean): void;
}

const VOLUME = 0.32;
const SAMPLE_VOLUME = 0.4;
const SAMPLE_PITCH = { min: 0.94, max: 1.06 };
const SAMPLES = ['assets/audio/whip-crack-1.mp3', 'assets/audio/whip-crack-2.mp3'];
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'] as const;

/**
 * Plays a recorded crack, or a synthesized one until a recording is ready.
 * Silent, never an error, wherever Web Audio is missing or blocked.
 */
export class WhipAudio implements WhipSound {
  private context: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private readonly samples: AudioBuffer[] = [];

  /** Browsers only allow sound after user input. Kept listening, since phones suspend it again. */
  listen(target: Window = window): void {
    for (const type of GESTURES) target.addEventListener(type, this.unlock, { capture: true, passive: true });
  }

  crack(yelp: boolean): void {
    const { context } = this;
    // Sounds queued on a suspended context would all go off at once later.
    if (!context || context.state !== 'running') return;
    try {
      const out = context.createGain();
      out.gain.value = VOLUME;
      out.connect(context.destination);
      const now = context.currentTime;
      const sample = this.samples[Math.floor(Math.random() * this.samples.length)];
      if (sample) {
        playSample(context, sample, now);
      } else {
        this.burst(context, out, now, { type: 'highpass', from: 1800, to: 1800, peak: 1, length: 0.045 });
        this.burst(context, out, now + 0.004, { type: 'bandpass', from: 3800, to: 700, peak: 0.8, length: 0.16 });
        this.tone(context, out, now, { type: 'square', from: 1500, to: 120, peak: 0.35, length: 0.05 });
      }
      if (yelp) {
        this.tone(context, out, now + 0.07, { type: 'triangle', from: 420, to: 1250, peak: 0.4, length: 0.16 });
        this.tone(context, out, now + 0.24, { type: 'triangle', from: 1100, to: 520, peak: 0.25, length: 0.14 });
      }
    } catch {
      // A missing sound must never stop the game.
    }
  }

  private readonly unlock = (): void => {
    try {
      if (!this.context) {
        this.context = new AudioContext();
        for (const path of SAMPLES) void this.load(this.context, path);
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => undefined);
    } catch {
      // No Web Audio here.
    }
  };

  private async load(context: AudioContext, path: string): Promise<void> {
    try {
      const response = await fetch(assetUrl(path));
      if (response.ok) this.samples.push(await context.decodeAudioData(await response.arrayBuffer()));
    } catch {
      // Offline or not decodable. The synthesized crack covers for it.
    }
  }

  private burst(
    context: AudioContext,
    out: AudioNode,
    at: number,
    shape: { type: BiquadFilterType; from: number; to: number; peak: number; length: number },
  ): void {
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer(context);
    const filter = context.createBiquadFilter();
    filter.type = shape.type;
    filter.frequency.setValueAtTime(shape.from, at);
    filter.frequency.exponentialRampToValueAtTime(shape.to, at + shape.length);
    source.connect(filter).connect(envelope(context, at, shape.peak, shape.length)).connect(out);
    source.start(at);
    source.stop(at + shape.length);
  }

  private tone(
    context: AudioContext,
    out: AudioNode,
    at: number,
    shape: { type: OscillatorType; from: number; to: number; peak: number; length: number },
  ): void {
    const source = context.createOscillator();
    source.type = shape.type;
    source.frequency.setValueAtTime(shape.from, at);
    source.frequency.exponentialRampToValueAtTime(shape.to, at + shape.length);
    source.connect(envelope(context, at, shape.peak, shape.length)).connect(out);
    source.start(at);
    source.stop(at + shape.length);
  }

  private noiseBuffer(context: AudioContext): AudioBuffer {
    if (this.noise) return this.noise;
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.25), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    this.noise = buffer;
    return buffer;
  }
}

function playSample(context: AudioContext, sample: AudioBuffer, at: number): void {
  const source = context.createBufferSource();
  source.buffer = sample;
  source.playbackRate.value = SAMPLE_PITCH.min + Math.random() * (SAMPLE_PITCH.max - SAMPLE_PITCH.min);
  const gain = context.createGain();
  gain.gain.value = SAMPLE_VOLUME;
  source.connect(gain).connect(context.destination);
  source.start(at);
}

function envelope(context: AudioContext, at: number, peak: number, length: number): GainNode {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  return gain;
}
