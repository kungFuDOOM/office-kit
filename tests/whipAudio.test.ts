import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhipAudio } from '../src/audio/whip';

const URLS = [1, 2].map((n) => `/office/assets/audio/whip-crack-${n}.mp3`);

class FakeParam {
  value = 1;
  readonly from: number[] = [];
  setValueAtTime(value: number): void {
    this.from.push(value);
  }
  exponentialRampToValueAtTime(): void {}
}

class FakeAudioNode {
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  readonly playbackRate = new FakeParam();
  type = '';
  buffer: unknown = null;
  target: unknown = null;
  readonly start = vi.fn();
  readonly stop = vi.fn();
  connect(target: unknown): unknown {
    this.target = target;
    return target;
  }
}

/** Decodes a file to an object holding its url, so tests can tell the recordings apart. */
class FakeAudioContext {
  static all: FakeAudioContext[] = [];
  state = 'running';
  readonly currentTime = 0;
  readonly sampleRate = 100;
  readonly destination = {};
  readonly sources: FakeAudioNode[] = [];
  readonly tones: FakeAudioNode[] = [];
  readonly resume = vi.fn(async () => {
    this.state = 'running';
  });
  readonly decodeAudioData = vi.fn(async (data: unknown): Promise<unknown> => ({ url: data }));

  constructor() {
    FakeAudioContext.all.push(this);
  }
  createGain(): FakeAudioNode {
    return new FakeAudioNode();
  }
  createBiquadFilter(): FakeAudioNode {
    return new FakeAudioNode();
  }
  createBufferSource(): FakeAudioNode {
    const node = new FakeAudioNode();
    this.sources.push(node);
    return node;
  }
  createOscillator(): FakeAudioNode {
    const node = new FakeAudioNode();
    this.tones.push(node);
    return node;
  }
  createBuffer(_: number, length: number): unknown {
    return { getChannelData: () => new Float32Array(length) };
  }

  get recordings(): FakeAudioNode[] {
    return this.sources.filter((source) => URLS.includes(urlOf(source)));
  }
}

const urlOf = (source: FakeAudioNode): string => (source.buffer as { url?: string }).url ?? '';
const waves = (context: FakeAudioContext): string[] => context.tones.map((tone) => tone.type);
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
const found = async (url: string): Promise<unknown> => ({ ok: true, arrayBuffer: async () => url });

describe('whip audio', () => {
  const fetchFn = vi.fn(found);

  beforeEach(() => {
    FakeAudioContext.all = [];
    fetchFn.mockReset().mockImplementation(found);
    vi.stubEnv('BASE_URL', '/office/');
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('fetch', fetchFn);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function listen() {
    const target = new EventTarget();
    const audio = new WhipAudio();
    audio.listen(target as unknown as Window);
    return { audio, gesture: (type = 'pointerdown') => target.dispatchEvent(new Event(type)) };
  }

  function unlock() {
    const { audio, gesture } = listen();
    gesture();
    const context = FakeAudioContext.all[0];
    if (!context) throw new Error('The gesture did not create an audio context.');
    return { audio, gesture, context };
  }

  function expectSynthesized(context: FakeAudioContext): void {
    expect(context.recordings).toHaveLength(0);
    expect(context.sources).toHaveLength(2);
    expect(waves(context)).toEqual(['square']);
  }

  it('loads both recordings under the base path, once, on the first gesture', async () => {
    const { gesture } = listen();
    expect(fetchFn).not.toHaveBeenCalled();
    gesture();
    gesture('click');
    await settle();
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(URLS);
    expect(FakeAudioContext.all).toHaveLength(1);
  });

  it('plays a recording at a modest volume instead of the synthesized crack', async () => {
    const { audio, context } = unlock();
    await settle();
    audio.crack(false);
    expect(context.sources).toHaveLength(1);
    expect(context.recordings).toHaveLength(1);
    expect(context.tones).toHaveLength(0);
    const source = context.recordings[0]!;
    expect(source.start).toHaveBeenCalledTimes(1);
    const gain = source.target as FakeAudioNode;
    expect(gain.gain.value).toBeGreaterThanOrEqual(0.35);
    expect(gain.gain.value).toBeLessThanOrEqual(0.45);
    expect(gain.target).toBe(context.destination);
  });

  it('picks either recording and varies the pitch within range', async () => {
    const { audio, context } = unlock();
    await settle();
    const random = vi.spyOn(Math, 'random');
    for (const roll of [0, 0.25, 0.75, 0.9999]) {
      random.mockReturnValue(roll);
      audio.crack(false);
    }
    expect(context.recordings.map(urlOf)).toEqual([URLS[0], URLS[0], URLS[1], URLS[1]]);
    const rates = context.recordings.map((source) => source.playbackRate.value);
    expect(rates[0]).toBeCloseTo(0.94);
    expect(rates[3]).toBeCloseTo(1.06);
    expect(new Set(rates).size).toBe(4);
    for (const rate of rates) {
      expect(rate).toBeGreaterThanOrEqual(0.94);
      expect(rate).toBeLessThanOrEqual(1.06);
    }
  });

  it('adds the synthesized yelp on top of a recording', async () => {
    const { audio, context } = unlock();
    await settle();
    audio.crack(true);
    expect(context.recordings).toHaveLength(1);
    expect(waves(context)).toEqual(['triangle', 'triangle']);
    expect(context.tones.map((tone) => tone.frequency.from[0])).toEqual([420, 1100]);
  });

  it('synthesizes the crack while the recordings are still loading', () => {
    fetchFn.mockImplementation(() => new Promise(() => undefined));
    const { audio, context } = unlock();
    audio.crack(false);
    expectSynthesized(context);
  });

  it.each([
    ['the network fails', () => Promise.reject(new Error('offline'))],
    ['the files are missing', async () => ({ ok: false, arrayBuffer: async () => '' })],
    [
      'fetch itself throws',
      () => {
        throw new Error('blocked');
      },
    ],
  ])('synthesizes the crack when %s', async (_, respond: () => Promise<unknown>) => {
    fetchFn.mockImplementation(respond);
    const { audio, context } = unlock();
    await settle();
    audio.crack(false);
    expectSynthesized(context);
  });

  it('synthesizes the crack when nothing can be decoded', async () => {
    const { audio, context } = unlock();
    context.decodeAudioData.mockRejectedValue(new Error('bad data'));
    await settle();
    expect(context.decodeAudioData).toHaveBeenCalledTimes(2);
    audio.crack(false);
    expectSynthesized(context);
  });

  it('keeps using the one recording that loaded', async () => {
    fetchFn.mockImplementation((url) => (url === URLS[0] ? Promise.reject(new Error('offline')) : found(url)));
    const { audio, context } = unlock();
    await settle();
    for (let i = 0; i < 5; i++) audio.crack(false);
    expect(context.recordings.map(urlOf)).toEqual(Array(5).fill(URLS[1]));
  });

  it('stays silent while suspended and resumes on the next gesture', async () => {
    const { audio, gesture, context } = unlock();
    await settle();
    context.state = 'suspended';
    audio.crack(true);
    expect([context.sources.length, context.tones.length]).toEqual([0, 0]);
    gesture('touchend');
    await settle();
    expect(context.resume).toHaveBeenCalledTimes(1);
    audio.crack(false);
    expect(context.recordings).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('never throws without Web Audio', () => {
    vi.stubGlobal('AudioContext', undefined);
    const { audio, gesture } = listen();
    expect(() => {
      gesture();
      audio.crack(true);
    }).not.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
