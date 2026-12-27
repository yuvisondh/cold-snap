import { RATE } from "./dsp";
import { cook } from "./recipes";

/** Just enough of Web Audio to watch what the mixer does, without a browser. Values arrive at once. */
class Param {
  value = 0;
  calls = 0;
  setTargetAtTime(value: number): this { return this.go(value); }
  setValueAtTime(value: number): this { return this.go(value); }
  cancelScheduledValues(): this { return this; }
  private go(value: number): this {
    if (!Number.isFinite(value)) throw new Error("A sound parameter is not a number");
    this.value = value;
    this.calls++;
    return this;
  }
}

class Node {
  constructor(readonly context: Studio) {}
  readonly gain = new Param();
  readonly frequency = new Param();
  readonly Q = new Param();
  readonly pan = new Param();
  readonly playbackRate = new Param();
  type = "";
  curve: Float32Array | null = null;
  buffer: { duration: number; name?: string } | null = null;
  loop = false;
  to: Node | null = null;
  private stops = Infinity;
  private starts = Infinity;
  connect(to: Node): Node { return (this.to = to); }
  disconnect(): void { this.to = null; }
  start(at: number): void {
    this.starts = at;
    if (!this.loop) this.stops = at + this.buffer!.duration / this.playbackRate.value;
    this.context.sources.add(this);
    this.context.begun.push({ name: this.buffer!.name ?? "", at, size: this.to!.to!.gain.value });
  }
  stop(): void { this.stops = Math.min(this.stops, this.context.currentTime); }
  get playing(): boolean { return this.starts < Infinity && this.stops > this.context.currentTime; }
}

export class Studio {
  currentTime = 0;
  sampleRate = 48_000;
  readonly sources = new Set<Node>();
  /** Every sound that was started, with its time and size. */
  readonly begun: { name: string; at: number; size: number }[] = [];
  readonly destination = new Node(this);
  readonly nodes: Node[] = [];
  private make = (): Node => {
    const node = new Node(this);
    this.nodes.push(node);
    return node;
  };
  createGain = this.make;
  createBiquadFilter = this.make;
  createStereoPanner = this.make;
  createConvolver = this.make;
  createWaveShaper = this.make;
  createBufferSource = this.make;
  createBuffer(_: number, length: number, rate: number) {
    const data = new Float32Array(length);
    return { duration: length / rate, getChannelData: () => data };
  }

  /** Names and sizes of all that plays now. */
  heard(): Map<string, number> {
    const out = new Map<string, number>();
    for (const source of this.sources) {
      if (!source.playing) { this.sources.delete(source); continue; }
      const size = source.to!.to!.gain.value;
      out.set(source.buffer!.name!, Math.max(out.get(source.buffer!.name!) ?? 0, size));
    }
    return out;
  }
  get voices(): number {
    let count = 0;
    for (const source of this.sources) if (source.playing) count++;
    return count;
  }
}

/** Finished sounds by name; only their lengths matter here. */
export function shelf(): (name: string) => AudioBuffer[] {
  const made = new Map<string, AudioBuffer[]>();
  return (name) => {
    let sounds = made.get(name);
    if (!sounds) {
      // Loops all start the same way here, so one second of silence stands in for each; echo needs real samples.
      sounds = (name === "echo" ? cook(name) : SHORT.has(name.split(/[@+]/)[0]!) ? cook(name) : [new Float32Array(RATE)]).map((x) => ({ duration: x.length / RATE, name, getChannelData: () => x }) as unknown as AudioBuffer);
      made.set(name, sounds);
    }
    return sounds;
  };
}
const SHORT = new Set(["concrete", "snow", "tick", "finish", "heart", "drip", "gong", "chime"]);
