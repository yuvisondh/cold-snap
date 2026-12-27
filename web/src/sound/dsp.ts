/** Sample arithmetic for the sounds. No Web Audio here, so all of it runs in the worker and in the tests. */

/** Samples per second of every sound made here. Nothing on campus needs more than 16 kHz. */
export const RATE = 32_000;
/** Loudness every sound is brought to, so that the scene can speak in decibels. */
export const LEVEL = -23;

export type Random = () => number;
/** Decibels per third-octave band at a frequency. */
export type Curve = (hz: number) => number;

/** Straight lines between points of [Hz, dB] on a logarithmic frequency axis. */
export function curve(...points: [number, number][]): Curve {
  return (hz) => {
    let i = 1;
    while (i < points.length - 1 && points[i]![0] < hz) i++;
    const [a, b] = [points[i - 1]!, points[i]!];
    return a[1] + ((b[1] - a[1]) * Math.log2(hz / a[0])) / Math.log2(b[0] / a[0]);
  };
}

/** Forward Fourier transform in place; the length is a power of two. Swap the two arrays to go back. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const [a, b] = [re[i]!, im[i]!];
      re[i] = re[j]!, im[i] = im[j]!, re[j] = a, im[j] = b;
    }
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) cos[i] = Math.cos((2 * Math.PI * i) / n), sin[i] = -Math.sin((2 * Math.PI * i) / n);
  for (let size = 2; size <= n; size *= 2) {
    const [half, step] = [size / 2, n / size];
    for (let start = 0; start < n; start += size) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const [a, b] = [start + k, start + k + half];
        const x = re[b]! * cos[t]! - im[b]! * sin[t]!;
        const y = re[b]! * sin[t]! + im[b]! * cos[t]!;
        re[b] = re[a]! - x, im[b] = im[a]! - y;
        re[a]! += x, im[a]! += y;
      }
    }
  }
}

/** Middles of the third-octave bands, 25 Hz to 12.5 kHz. */
export const BANDS = Array.from({ length: 28 }, (_, i) => 1000 * 2 ** ((i - 16) / 3));

/** Even noise whose bands follow a curve. It is made of whole waves, so its end runs into its start. */
export function hiss(length: number, shape: Curve, random: Random): Float32Array {
  const re = new Float64Array(length);
  const im = new Float64Array(length);
  for (let k = Math.ceil((18 * length) / RATE); k < length / 2; k++) {
    const hz = (k * RATE) / length;
    const size = 10 ** (shape(hz) / 20) / Math.sqrt(hz);
    const turn = 2 * Math.PI * random();
    re[k] = size * Math.cos(turn), im[k] = size * Math.sin(turn);
  }
  // Only half of the spectrum is filled, so the real part holds the sound.
  fft(im, re);
  return Float32Array.from(re);
}

/** Gives a loop the third-octave bands of a curve and leaves its rhythm alone. */
export function tuned(x: Float32Array, shape: Curve): Float32Array {
  const n = x.length;
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  fft(re, im);
  const energy = new Float64Array(BANDS.length);
  const bandOf = (k: number) => Math.min(Math.max(Math.log2((k * RATE) / n / BANDS[0]!) * 3, 0), BANDS.length - 1);
  for (let k = 1; k < n / 2; k++) energy[Math.round(bandOf(k))]! += re[k]! ** 2 + im[k]! ** 2;
  const most = Math.max(...BANDS.map(shape));
  const change = BANDS.map((hz, i) => Math.min(shape(hz) - most - 10 * Math.log10(energy[i]! + 1e-9), 60));
  re[0] = im[0] = 0;
  for (let k = 1; k < n / 2; k++) {
    const at = bandOf(k);
    const i = Math.min(Math.floor(at), BANDS.length - 2);
    const size = 10 ** ((change[i]! + (change[i + 1]! - change[i]!) * (at - i)) / 20);
    re[k]! *= size, im[k]! *= size;
    re[n - k] = im[n - k] = 0;
  }
  re[n / 2] = im[n / 2] = 0;
  fft(im, re);
  return Float32Array.from(re);
}

/** Puts a loop into a large room far from the listener: only what the walls give back within `seconds` is left. */
export function distant(x: Float32Array, seconds: number, random: Random): Float32Array {
  const n = x.length;
  const [re, im] = [Float64Array.from(x), new Float64Array(n)];
  const [roomRe, roomIm] = [new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < seconds * RATE; i++) roomRe[i] = (random() - 0.5) * Math.exp((-6.9 * i) / (seconds * RATE));
  fft(re, im), fft(roomRe, roomIm);
  for (let k = 0; k < n; k++) {
    const [a, b] = [re[k]!, im[k]!];
    re[k] = a * roomRe[k]! - b * roomIm[k]!, im[k] = a * roomIm[k]! + b * roomRe[k]!;
  }
  fft(im, re);
  return Float32Array.from(re);
}

/** Adds what a roof, a wall and the ground nearby throw back within `seconds`, each time duller and softer. */
export function nearby(x: Float32Array, size: number, seconds: number, random: Random): Float32Array {
  const back = filter(Float32Array.from(x), "low", 2600);
  for (let i = 0; i < 16; i++) {
    const t = between(0.009, seconds, random);
    add(x, back, (random() < 0.5 ? -1 : 1) * size * (1 - t / seconds) * between(0.5, 1, random), t * RATE);
  }
  return x;
}

export type Pass = "low" | "high" | "band" | "bell";

/** Second-order filter in place. A loop is run through once more first, so that it stays seamless. */
export function filter(x: Float32Array, pass: Pass, hz: number, q = Math.SQRT1_2, { loop = false, gain = 0 } = {}): Float32Array {
  const w = (2 * Math.PI * hz) / RATE;
  const [c, a] = [Math.cos(w), Math.sin(w) / (2 * q)];
  const g = 10 ** (gain / 40);
  const [b0, b1, b2, a0, a2] =
    pass === "low" ? [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, 1 - a]
    : pass === "high" ? [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + a, 1 - a]
    : pass === "band" ? [a, 0, -a, 1 + a, 1 - a]
    : [1 + a * g, -2 * c, 1 - a * g, 1 + a / g, 1 - a / g];
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  const run = (from: number, write: boolean) => {
    for (let i = from; i < x.length; i++) {
      const now = x[i]!;
      const y = (b0 * now + b1 * x1 + b2 * x2 + 2 * c * y1 - a2 * y2) / a0;
      x2 = x1, x1 = now, y2 = y1, y1 = y;
      if (write) x[i] = y;
    }
  };
  if (loop) run(Math.max(x.length - RATE, 0), false);
  run(0, true);
  return x;
}

/** Adds a small thing that rings: a sine that starts at sample `at` and fades by 60 dB in `seconds`. Runs round the end. */
export function ping(x: Float32Array, at: number, hz: number, seconds: number, size: number, { rise = 0.0004, bend = 0, turn = 0 } = {}): void {
  const n = Math.ceil(seconds * RATE);
  const up = Math.max(rise * RATE, 1);
  const fall = Math.exp(-6.9 / n);
  let [phase, level] = [turn, size];
  const from = Math.floor(at) + x.length;
  for (let i = 0; i < n; i++) {
    const start = i < up ? 0.5 - 0.5 * Math.cos((Math.PI * i) / up) : 1;
    x[(from + i) % x.length]! += Math.sin(phase) * level * start;
    phase += (2 * Math.PI * hz * (1 + (bend * i) / n)) / RATE;
    level *= fall;
  }
}

/** White noise, -1 to 1. */
export const noise = (length: number, random: Random): Float32Array => Float32Array.from({ length }, () => random() * 2 - 1);

/** Multiplies by a smooth line through points of [seconds, size]. */
export function shaped(x: Float32Array, ...points: [number, number][]): Float32Array {
  let i = 1;
  for (let k = 0; k < x.length; k++) {
    const t = k / RATE;
    while (i < points.length - 1 && points[i]![0] < t) i++;
    const [a, b] = [points[i - 1]!, points[i]!];
    const s = Math.min(Math.max((t - a[0]) / (b[0] - a[0]), 0), 1);
    x[k]! *= a[1] + (b[1] - a[1]) * s * s * (3 - 2 * s);
  }
  return x;
}

export function add(into: Float32Array, from: Float32Array, size = 1, at = 0): Float32Array {
  for (let i = 0, k = Math.round(at); i < from.length && k < into.length; i++, k++) into[k]! += from[i]! * size;
  return into;
}

export const silence = (seconds: number): Float32Array => new Float32Array(Math.round(seconds * RATE));
/** A bell curve: 1 at the middle. */
export const hump = (t: number, middle: number, width: number): number => Math.exp(-(((t - middle) / width) ** 2));
/** Mostly small numbers and now and then a big one, like the sizes of drops, twigs and grains. At most 6. */
export const uneven = (random: Random): number => Math.min((1 - random() * 0.995) ** -0.6 - 0.9, 6);
/** Even chance on a logarithmic scale. */
export const between = (low: number, high: number, random: Random): number => low * (high / low) ** random();

/** Mean square after the loudness weighting of ITU-R BS.1770, in steps of `step` samples. */
export function weighted(x: Float32Array, rate = RATE, step = Math.round(rate / 40)): Float64Array {
  const out = new Float64Array(Math.max(1, Math.floor(x.length / step)));
  // The two filters of the standard, worked out for any sample rate.
  const [k1, k2] = [Math.tan((Math.PI * 1681.974450955533) / rate), Math.tan((Math.PI * 38.13547087602444) / rate)];
  const [q1, q2, vh] = [0.7071752369554196, 0.5003270373238773, 10 ** (3.999843853973347 / 20)];
  const vb = vh ** 0.4996667741545416;
  const [d1, d2] = [1 + k1 / q1 + k1 * k1, 1 + k2 / q2 + k2 * k2];
  const b = [(vh + (vb * k1) / q1 + k1 * k1) / d1, (2 * (k1 * k1 - vh)) / d1, (vh - (vb * k1) / q1 + k1 * k1) / d1];
  const a = [(2 * (k1 * k1 - 1)) / d1, (1 - k1 / q1 + k1 * k1) / d1, (2 * (k2 * k2 - 1)) / d2, (1 - k2 / q2 + k2 * k2) / d2];
  let [x1, x2, y1, y2, z1, z2] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < out.length * step; i++) {
    const now = x[i]!;
    const y = b[0]! * now + b[1]! * x1 + b[2]! * x2 - a[0]! * y1 - a[1]! * y2;
    const z = y - 2 * y1 + y2 - a[2]! * z1 - a[3]! * z2;
    x2 = x1, x1 = now, y2 = y1, y1 = y, z2 = z1, z1 = z;
    out[Math.floor(i / step)]! += (z * z) / step;
  }
  return out;
}

const loud = (power: number) => -0.691 + 10 * Math.log10(power + 1e-12);
/** LUFS of the whole sound. */
export function loudness(x: Float32Array, rate = RATE): number {
  const power = weighted(x, rate);
  return loud(power.reduce((sum, p) => sum + p, 0) / power.length);
}
/** LUFS of the loudest eighth of a second, which is how loud a short sound seems. */
export function loudest(x: Float32Array, rate = RATE): number {
  const power = weighted(x, rate);
  let most = 0;
  for (let i = 0; i < power.length; i++) {
    let sum = 0;
    for (let k = i; k < Math.min(i + 5, power.length); k++) sum += power[k]! / 5;
    most = Math.max(most, sum);
  }
  return loud(most);
}

/** Brings a loop, or the loudest moment of a short sound, to LEVEL. */
export function levelled(x: Float32Array, loop: boolean): Float32Array {
  const size = 10 ** ((LEVEL - (loop ? loudness(x) : loudest(x))) / 20);
  for (let i = 0; i < x.length; i++) x[i]! *= size;
  return x;
}
