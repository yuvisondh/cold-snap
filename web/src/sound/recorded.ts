import { add, between, RATE, silence, type Random } from "./dsp";
import index from "./recorded.json";

/*
 * A few seconds of real sound, cut by cut.py from three free recordings (see ASSETS.md): a train door that shuts, somebody
 * out of breath, a university hall. They give grain to the sounds made in code, which play alone if this file cannot load.
 */
export type Cuts = Record<keyof typeof index, Float32Array[]>;

/** Reads recorded.bin: one byte a sample, mu-law, each part at its own rate. */
export function open(bytes: Int8Array): Cuts {
  let at = 0;
  const parts = Object.entries(index).map(([name, { rate, lengths }]) => [name, lengths.map((n) => {
    const x = Float32Array.from(bytes.subarray(at, (at += n)), (v) => (Math.sign(v) * (256 ** (Math.abs(v) / 127) - 1)) / 255);
    return faster(x, rate / RATE);
  })]);
  return Object.fromEntries(parts) as Cuts;
}

/** Plays a sound at another speed, and so at another pitch. */
export function faster(x: Float32Array, speed: number): Float32Array {
  const y = new Float32Array(Math.floor((x.length - 1) / speed));
  for (let i = 0; i < y.length; i++) {
    const at = Math.floor(i * speed);
    y[i] = x[at]! + (x[at + 1]! - x[at]!) * (i * speed - at);
  }
  return y;
}

/** Makes a rushing sound such as a breath longer and keeps its pitch: small pieces, each taken from a little beside
 * its place. The start is stretched less than the end, so that it stays as quick as it was. */
export function longer(x: Float32Array, seconds: number, random: Random): Float32Array {
  const y = silence(seconds);
  const piece = Math.round(0.06 * RATE);
  for (let at = -piece / 2; at < y.length; at += piece / 2) {
    const from = Math.round(((at + piece / 2) / y.length) ** 0.75 * x.length - piece / 2 + (random() - 0.5) * 0.02 * RATE);
    for (let i = Math.max(0, -at); i < piece && at + i < y.length; i++) y[at + i]! += (x[from + i] ?? 0) * Math.sin((Math.PI * (i + 0.5)) / piece);
  }
  return y;
}

/** Lays pieces of a loop over each other in another loop, each from another place and at another pitch. */
export function scattered(x: Float32Array, length: number, count: number, random: Random): Float32Array {
  const y = new Float32Array(length);
  for (let k = 0; k < count; k++) {
    const [seconds, speed] = [between(3, 5, random), between(0.9, 1.12, random)];
    const n = Math.round(seconds * RATE);
    const [from, to] = [random() * x.length, Math.floor(random() * length)];
    for (let i = 0; i < n; i++) y[(to + i) % length]! += x[Math.floor(from + i * speed) % x.length]! * Math.sin((Math.PI * i) / n);
  }
  return y;
}

const strength = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
/** Adds one sound to another at a share of its strength. */
export const laid = (over: Float32Array, x: Float32Array, share: number): Float32Array => add(over, x, (share * strength(over)) / (strength(x) + 1e-9));
