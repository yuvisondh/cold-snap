import { add, between, RATE, type Random } from "./dsp";
import index from "./recorded.json";

/*
 * A few seconds of real sound, cut by cut.py from two free recordings (see ASSETS.md): a train door that shuts and a
 * university hall. They give grain to the sounds made in code, which play alone if this file cannot load.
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
