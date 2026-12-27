import { BANDS, fft, weighted } from "./dsp";

/** Measuring tools for the checks, in Node and in check.mjs. The site does not load this. */

/** Mean power in each third-octave band of BANDS, dB. */
export function bands(x: Float32Array, rate: number): number[] {
  const n = 16384;
  const power = new Float64Array(n / 2);
  let frames = 0;
  const padded = x.length < n ? Float32Array.from({ length: n }, (_, i) => x[i] ?? 0) : x;
  for (let at = 0; at + n <= padded.length; at += n / 2, frames++) {
    const re = Float64Array.from({ length: n }, (_, i) => padded[at + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)));
    const im = new Float64Array(n);
    fft(re, im);
    for (let k = 0; k < n / 2; k++) power[k]! += re[k]! ** 2 + im[k]! ** 2;
  }
  return BANDS.map((hz) => {
    const [low, high] = [(hz * 2 ** (-1 / 6) * n) / rate, (hz * 2 ** (1 / 6) * n) / rate];
    let sum = 0;
    // Bins at the edges count by the share that lies inside.
    for (let k = Math.floor(low); k <= Math.ceil(high) && k < n / 2; k++) sum += power[k]! * Math.max(0, Math.min(k + 0.5, high) - Math.max(k - 0.5, low));
    return 10 * Math.log10(sum / frames / n / n * 8 / 3 + 1e-14);
  });
}

/** Middle of the energy between two frequencies, Hz. */
export function centre(x: Float32Array, rate: number, low = 100, high = 14_000): number {
  let [sum, all] = [0, 0];
  bands(x, rate).forEach((db, i) => {
    if (BANDS[i]! < low || BANDS[i]! > high) return;
    sum += 10 ** (db / 10) * Math.log2(BANDS[i]!);
    all += 10 ** (db / 10);
  });
  return 2 ** (sum / all);
}

export const peak = (x: Float32Array): number => x.reduce((most, v) => Math.max(most, Math.abs(v)), 0);

/** Highest point of the wave between samples too, dBFS (four times as many points, as BS.1770 asks). */
export function truePeak(x: Float32Array): number {
  const reach = 12;
  let most = 0;
  const taps = [0.25, 0.5, 0.75].map((shift) => Array.from({ length: 2 * reach }, (_, i) => {
    const t = i - reach + 1 - shift;
    return (Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / (reach + 1)));
  }));
  const near = peak(x) * 0.6;
  for (let i = 0; i < x.length; i++) {
    most = Math.max(most, Math.abs(x[i]!));
    if (Math.abs(x[i]!) < near) continue;
    for (const row of taps) {
      let sum = 0;
      for (let k = 0; k < row.length; k++) sum += (x[i + k - reach + 1] ?? 0) * row[k]!;
      most = Math.max(most, Math.abs(sum));
    }
  }
  return 20 * Math.log10(most + 1e-9);
}

/**
 * Jumps in a wave: how far the strongest step between samples stands out from the steps around it, over a place where
 * the end of a loop meets its start. A click is 10 or more; noise and rain stay below 5.
 */
export function click(x: Float32Array, at = 0): number {
  const n = x.length;
  // The third difference is small for every smooth sound, however loud and deep.
  const bend = (i: number) => {
    const v = (k: number) => x[(i + k + n) % n]!;
    return Math.abs(v(3) - 3 * v(2) + 3 * v(1) - v(0));
  };
  let here = 0;
  for (let i = at - 4; i < at + 2; i++) here = Math.max(here, bend(i));
  let around = 0;
  for (let i = at + 10; i < at + 2010; i++) around += bend(i) ** 2 + bend(2 * at - i) ** 2;
  return here / (Math.sqrt(around / 4000) + 1e-7);
}

/** Loudness in steps of `seconds`, dB. */
export const levels = (x: Float32Array, rate: number, seconds: number): number[] =>
  Array.from(weighted(x, rate, Math.round(rate * seconds)), (p) => 10 * Math.log10(p + 1e-10));

/** Moments, in seconds, that stand out from what is before and after them by `rise` dB. The ear hears each as an event of its own. */
export function events(x: Float32Array, rate: number, rise = 7): number[] {
  const step = 0.012;
  const level = levels(x, rate, step);
  const most = Math.max(...level);
  const out: number[] = [];
  let [low, top, at] = [-Infinity, -Infinity, 0];
  low = level[0]!;
  level.push(-100);
  level.forEach((now, i) => {
    if (now > top) top = now, at = i;
    if (top - low >= rise && top - now >= rise) {
      if (top > most - 30) out.push(at * step);
      low = top = now;
    }
    if (now < low) low = top = now;
  });
  return out;
}

/** Share of the time, 0 to 1, in which a sound is 10 dB or more below its loud moments: the room it leaves for others. */
export function rests(x: Float32Array, rate: number): number {
  const level = levels(x, rate, 0.025);
  const loud = [...level].sort((a, b) => b - a)[Math.floor(level.length * 0.03)]!;
  return level.filter((v) => v < loud - 10).length / level.length;
}

/** How unsteady a sound is: the spread of its loudness over eighths of a second, dB. One talker has 6 or more, a full room below 2. */
export function unrest(x: Float32Array, rate: number): number {
  const level = levels(x, rate, 0.125);
  const mean = level.reduce((sum, v) => sum + v, 0) / level.length;
  return Math.sqrt(level.reduce((sum, v) => sum + (v - mean) ** 2, 0) / level.length);
}

/** How far single tones stick out of what surrounds them between 150 and 1500 Hz, dB. Plain noise has about 8, one clear voice 20. */
export function tones(x: Float32Array, rate: number): number {
  const n = 4096;
  const all: number[] = [];
  for (let at = 0; at + n <= x.length; at += n * 2) {
    const re = Float64Array.from({ length: n }, (_, i) => x[at + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)));
    const im = new Float64Array(n);
    fft(re, im);
    const power = Array.from({ length: Math.ceil((1700 * n) / rate) }, (_, k) => re[k]! ** 2 + im[k]! ** 2 + 1e-20);
    let most = 0;
    for (let k = Math.ceil((150 * n) / rate); k < (1500 * n) / rate; k++) {
      const [a, b] = [Math.floor(k / 1.2), Math.min(Math.ceil(k * 1.2), power.length)];
      most = Math.max(most, power[k]! / (power.slice(a, b).reduce((sum, p) => sum + p, 0) / (b - a)));
    }
    all.push(10 * Math.log10(most));
  }
  return all.sort((a, b) => a - b)[Math.floor(all.length / 2)]!;
}

/** Every second sample, after everything above 11 kHz is taken out. Samples to listen to stay small that way. */
export function half(x: Float32Array): Float32Array {
  const reach = 24;
  const taps = Array.from({ length: 2 * reach + 1 }, (_, i) => {
    const t = i - reach;
    return (t === 0 ? 0.46 : Math.sin(Math.PI * 0.46 * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / (reach + 1)));
  });
  return Float32Array.from({ length: x.length >> 1 }, (_, i) => taps.reduce((sum, tap, k) => sum + tap * (x[2 * i + k - reach] ?? 0), 0));
}

/** WAV file of one or two channels. */
export function wav(channels: Float32Array[], rate: number): Uint8Array {
  const [count, length] = [channels.length, channels[0]!.length];
  const view = new DataView(new ArrayBuffer(44 + length * count * 2));
  const text = (at: number, word: string) => [...word].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"), view.setUint32(4, 36 + length * count * 2, true), text(8, "WAVEfmt "), view.setUint32(16, 16, true);
  view.setUint16(20, 1, true), view.setUint16(22, count, true), view.setUint32(24, rate, true), view.setUint32(28, rate * count * 2, true);
  view.setUint16(32, count * 2, true), view.setUint16(34, 16, true), text(36, "data"), view.setUint32(40, length * count * 2, true);
  for (let i = 0; i < length; i++) for (let c = 0; c < count; c++) view.setInt16(44 + (i * count + c) * 2, Math.max(-1, Math.min(1, channels[c]![i]!)) * 32767, true);
  return new Uint8Array(view.buffer);
}
