import { LEVEL, RATE } from "./dsp";

/**
 * Size of a sound that would measure `db` dB(A) at the ear in real life. The range of real loudness is pressed together
 * to a little over half, so that leaves can be heard and a train does not startle. 50 dB(A) become -29 LUFS.
 */
export const sizeOf = (db: number): number => (db < 16 ? 0 : 10 ** ((-29 + 0.55 * (db - 50) - LEVEL) / 20));

/** Sounds playing at once, at most. */
export const VOICES = 24;
/** Of these, at most this many go on without end. The rest stay free for steps, bells and birds. */
const LOOPS = 18;
/** A sound this much smaller than all others together, 30 dB, is not heard through them. */
const HIDDEN = 0.032;
/** Endless sounds that add up to more than 64 dB(A) turn everything down a little, as ears do beside a train. */
const LOUD = sizeOf(64);
/** No sample leaves the page above this: -3.7 dBFS, so that the wave between samples stays below -3 too. */
const CEILING = 0.65;

/** `far` is outdoors and gets muffled by walls, `room` and `self` are around the person and echo in corridors. */
export type Bus = "far" | "room" | "self";
/** Finds a finished sound, or asks for it and answers null. */
export type Shelf = (name: string) => AudioBuffer[] | null;

export interface Shot {
  /** dB(A) at the ear. */
  level: number;
  rate?: number;
  pan?: number;
  /** Everything above this many Hz is dulled. */
  cut?: number;
  /** Seconds from now. */
  delay?: number;
  /** When all voices are taken, a lower rank makes way for a higher one. */
  rank?: number;
}

/** One of the voices: a source through a dulling filter, a volume and a side. The nodes stay, only the source is new. */
class Strip {
  source: AudioBufferSourceNode | null = null;
  rank = 0;
  /** When it falls silent by itself. Infinity for loops. */
  ends = 0;
  readonly cut: BiquadFilterNode;
  readonly gain: GainNode;
  readonly pan: StereoPannerNode;

  constructor(readonly context: BaseAudioContext) {
    this.cut = context.createBiquadFilter();
    this.gain = context.createGain();
    this.pan = context.createStereoPanner();
    this.cut.type = "lowpass";
    this.cut.Q.value = 0.5;
    this.cut.connect(this.gain).connect(this.pan);
  }

  start(sound: AudioBuffer, loop: boolean, bus: AudioNode, rank: number, delay: number, rate: number, offset: number): void {
    const { context } = this;
    this.stop();
    const source = context.createBufferSource();
    source.buffer = sound;
    source.loop = loop;
    source.playbackRate.value = rate;
    source.connect(this.cut);
    this.pan.disconnect();
    this.pan.connect(bus);
    source.start(context.currentTime + delay, offset);
    this.source = source;
    this.rank = rank;
    this.ends = loop ? Infinity : context.currentTime + delay + sound.duration / rate + 0.05;
  }

  /** Puts a value in place at once, before anything can be heard. */
  set(param: AudioParam, value: number): void {
    param.cancelScheduledValues(0);
    param.setValueAtTime(value, this.context.currentTime);
  }

  stop(): void {
    this.source?.stop();
    this.source?.disconnect();
    this.source = null;
    this.ends = 0;
  }
}

/** The mixing desk. It knows nothing about the campus, and it runs the same in a page and in an offline render. */
export class Mixer {
  private readonly strips: Strip[];
  private readonly buses: Record<Bus, GainNode>;
  private readonly walls: BiquadFilterNode;
  private readonly echo: ConvolverNode;
  private readonly send: GainNode;
  private readonly master: GainNode;
  private readonly eased: GainNode;
  private readonly last = new Map<string, number>();
  private volume = -1;
  private wall = -1;
  private rings = false;
  private power = 0;
  private ease = 1;
  /** Smaller sounds than this do not start, and end. */
  floor = 0;

  constructor(readonly context: BaseAudioContext, private readonly shelf: Shelf, private readonly random: () => number = Math.random) {
    const gain = (value: number) => {
      const node = context.createGain();
      node.gain.value = value;
      return node;
    };
    this.master = gain(0);
    this.eased = gain(1);
    this.walls = context.createBiquadFilter();
    this.walls.type = "lowpass";
    this.walls.Q.value = 0.4;
    this.walls.frequency.value = 20_000;
    this.buses = { far: gain(1), room: gain(1), self: gain(1) };
    this.buses.far.connect(this.walls).connect(this.master);
    this.buses.room.connect(this.master);
    this.buses.self.connect(this.master);
    this.send = gain(0);
    this.echo = context.createConvolver();
    this.buses.room.connect(this.send);
    this.buses.self.connect(this.send);
    this.echo.connect(this.master);
    const ceiling = context.createWaveShaper();
    ceiling.curve = ceilingCurve();
    this.master.connect(this.eased).connect(ceiling).connect(context.destination);
    this.strips = Array.from({ length: VOICES }, () => new Strip(context));
  }

  /** Voices in use right now. */
  get playing(): number {
    let count = 0;
    for (const strip of this.strips) if (strip.source) count++;
    return count;
  }

  /** Tells how large an endless sound is, so that others can hide behind it. */
  note(size: number): void {
    this.power += size * size;
  }

  /** Call this at every step of the scene: lets go of what has ended. */
  tidy(): void {
    const now = this.context.currentTime;
    const all = Math.sqrt(this.power);
    this.power = 0;
    this.floor = HIDDEN * all;
    const ease = all > LOUD ? Math.sqrt(LOUD / all) : 1;
    if (Math.abs(ease - this.ease) > 0.02) this.eased.gain.setTargetAtTime((this.ease = ease), now, 0.4);
    for (const strip of this.strips) if (strip.source && strip.ends < now) strip.stop();
  }

  /** 0 to 1. Half way feels half as loud. */
  loud(volume: number, seconds: number): void {
    if (volume === this.volume) return;
    this.volume = volume;
    this.master.gain.cancelScheduledValues(0);
    this.master.gain.setTargetAtTime(volume ** 1.5, this.context.currentTime, seconds / 4);
  }

  /** How the outside comes in: everything above `cut` Hz is dulled and `size` is what is left. `echo` is how much rooms ring. */
  place(cut: number, size: number, echo: number): void {
    // Outdoors the echo is unplugged, because it costs time even when nothing goes in.
    if (echo > 0 !== this.rings) {
      if (this.rings) this.send.disconnect(), this.rings = false;
      else {
        const sound = this.echo.buffer ? null : this.shelf("echo");
        if (sound) this.echo.buffer = fitted(this.context, sound);
        if (this.echo.buffer) this.send.connect(this.echo), this.rings = true;
      }
    }
    const mark = cut + size * 1e5 + echo * 1e7;
    if (Math.abs(mark - this.wall) < 50) return;
    this.wall = mark;
    const now = this.context.currentTime;
    this.walls.frequency.setTargetAtTime(cut, now, 0.12);
    this.buses.far.gain.setTargetAtTime(size, now, 0.12);
    this.send.gain.setTargetAtTime(echo, now, 0.12);
  }

  /** Plays a short sound once. Never the same variant twice in a row. Answers how long it lasts, 0 if it cannot play. */
  play(name: string, bus: Bus, { level, rate = 1, pan = 0, cut = 16_000, delay = 0, rank = 1 }: Shot): number {
    const size = sizeOf(level);
    const sounds = size > 0 ? this.shelf(name) : null;
    if (!sounds) return 0;
    const strip = this.take(rank);
    if (!strip) return 0;
    const before = this.last.get(name) ?? -1;
    const pick = sounds.length < 2 ? 0 : (before + 1 + Math.floor(this.random() * (sounds.length - 1))) % sounds.length;
    this.last.set(name, pick);
    strip.set(strip.cut.frequency, cut);
    strip.set(strip.gain.gain, size);
    strip.set(strip.pan.pan, pan);
    strip.start(sounds[pick]!, false, this.buses[bus], rank, delay, rate, 0);
    return sounds[pick]!.duration / rate;
  }

  /** Starts a loop somewhere in its middle, silent. Answers null while the sound is not made yet. */
  loop(name: string, bus: Bus, rate: number, pan: number, cut: number): Strip | null {
    const sounds = this.shelf(name);
    let going = 0;
    for (const { ends } of this.strips) if (ends === Infinity) going++;
    const strip = sounds && going < LOOPS ? this.take(9) : null;
    if (!sounds || !strip) return null;
    strip.set(strip.cut.frequency, cut);
    strip.set(strip.gain.gain, 0);
    strip.set(strip.pan.pan, pan);
    strip.start(sounds[0]!, true, this.buses[bus], 9, 0, rate, this.random() * sounds[0]!.duration * 0.99);
    return strip;
  }

  /** A free voice, or the least important one below `rank`. */
  private take(rank: number): Strip | null {
    let least: Strip | null = null;
    for (const strip of this.strips) {
      if (!strip.source) return strip;
      if (strip.rank < rank && (!least || strip.rank < least.rank)) least = strip;
    }
    return least;
  }
}

/** A sound that goes on: it takes a voice when it can be heard and gives it back when it cannot. */
export class Steady {
  private strip: Strip | null = null;
  private playing = "";
  private quiet = 0;
  private size = 0;
  private rate = 1;
  private cut = 0;
  private pan = 0;

  constructor(private readonly mixer: Mixer, private readonly name: string, private readonly bus: Bus) {}

  /** Call this at every step of the scene. `seconds` is how long the way to the new values takes. */
  hear(dt: number, level: number, rate = 1, cut = 16_000, pan = 0, name = this.name, seconds = 0.3): void {
    let size = sizeOf(level);
    this.mixer.note(size);
    // Another sound under the same name of place, such as a road that got wet, has to wait until this one has faded.
    if (size < this.mixer.floor || (this.strip && name !== this.playing)) size = 0;
    if (size === 0) {
      if (!this.strip) return;
      this.quiet += dt;
      if (this.quiet > 2) return this.rest();
    } else this.quiet = 0;
    if (!this.strip) {
      this.strip = this.mixer.loop(name, this.bus, rate, pan, cut);
      if (!this.strip) return;
      [this.playing, this.size, this.rate, this.cut, this.pan] = [name, 0, rate, cut, pan];
    }
    const now = this.mixer.context.currentTime;
    const { strip } = this;
    // Steps too small to hear are left out, so a calm scene sends nothing to the sound thread.
    if (Math.abs(size - this.size) > this.size * 0.01 || (size === 0 && this.size > 0)) strip.gain.gain.setTargetAtTime((this.size = size), now, seconds / 3);
    if (Math.abs(rate - this.rate) > 0.002) strip.source!.playbackRate.setTargetAtTime((this.rate = rate), now, seconds / 3);
    if (Math.abs(cut - this.cut) > this.cut * 0.02) strip.cut.frequency.setTargetAtTime((this.cut = cut), now, seconds / 3);
    if (Math.abs(pan - this.pan) > 0.01) strip.pan.pan.setTargetAtTime((this.pan = pan), now, seconds / 3);
  }

  rest(): void {
    this.strip?.stop();
    this.strip = null;
    this.quiet = 0;
  }
}

/** Straight up to 0.4 of full scale, then bending so that nothing passes CEILING. */
function ceilingCurve(): Float32Array<ArrayBuffer> {
  const knee = 0.4;
  return Float32Array.from({ length: 4097 }, (_, i) => {
    const x = (i - 2048) / 2048;
    const over = Math.max(Math.abs(x) - knee, 0);
    return Math.sign(x) * (Math.min(Math.abs(x), knee) + (CEILING - knee) * Math.tanh(over / (CEILING - knee)));
  });
}

/** The echo has to have the sample rate of the page. */
function fitted(context: BaseAudioContext, sound: AudioBuffer[]): AudioBuffer {
  const length = Math.floor(sound[0]!.duration * context.sampleRate);
  const out = context.createBuffer(2, length, context.sampleRate);
  for (const side of [0, 1]) {
    const from = sound[side % sound.length]!.getChannelData(0);
    const to = out.getChannelData(side);
    for (let i = 0; i < length - 2; i++) {
      const at = (i * RATE) / context.sampleRate;
      const k = Math.floor(at);
      to[i] = from[k]! + (from[k + 1]! - from[k]!) * (at - k);
    }
  }
  return out;
}
