import { add, between, curve, distant, filter, hiss, noise, RATE, shaped, silence, tuned, type Curve, type Random } from "./dsp";
import { laid, scattered, type Cuts } from "./recorded";

/* Birds and voices. */

/** Adds a whistled note: pitch and size are lines through points of [seconds, value]. `partials` are the sizes of its overtones. */
function whistle(x: Float32Array, start: number, pitch: [number, number][], size: [number, number][], partials: number[] = [1, 0.02]): void {
  const long = pitch.at(-1)![0];
  const line = (points: [number, number][], t: number) => {
    let i = 1;
    while (i < points.length - 1 && points[i]![0] < t) i++;
    const [a, b] = [points[i - 1]!, points[i]!];
    return a[1] + (b[1] - a[1]) * Math.min(Math.max((t - a[0]) / (b[0] - a[0]), 0), 1);
  };
  let phase = 0;
  const from = Math.round(start * RATE);
  for (let i = 0; i < long * RATE && from + i < x.length; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * line(pitch, t)) / RATE;
    // Notes start and stop softly, whatever the line says.
    const edge = Math.min(t / 0.008, (long - t) / 0.012, 1);
    let sum = 0;
    for (let k = 0; k < partials.length; k++) if (partials[k]) sum += partials[k]! * Math.sin(phase * (k + 1));
    x[from + i]! += sum * line(size, t) * edge * edge * (3 - 2 * edge);
  }
}

/** Black-capped chickadee, "fee-bee": the first note falls 200 Hz, the second starts 1.13 times lower and holds (Weisman and others). */
export function feebee(random: Random): Float32Array {
  const x = silence(1.15);
  const high = between(3780, 4080, random);
  whistle(x, 0.02, [[0, high], [0.4, high - 200]], [[0, 0.6], [0.08, 1], [0.36, 0.85], [0.4, 0.5]]);
  const low = (high - 200) / 1.13;
  // A short dip in the middle of "bee" is what makes it sound like two syllables.
  whistle(x, 0.55, [[0, low], [0.42, low - 15]], [[0, 0.6], [0.05, 1], [0.17, 0.9], [0.2, 0.25], [0.235, 0.9], [0.38, 0.8], [0.42, 0.4]]);
  return x;
}

/** Its everyday call, heard all winter: two quick chips, then buzzy "dee" notes. */
export function dee(random: Random): Float32Array {
  const count = 2 + Math.floor(random() * 3);
  const x = silence(0.35 + count * 0.2);
  whistle(x, 0.01, [[0, 6200], [0.02, 7600], [0.05, 6400]], [[0, 0.5], [0.05, 0.5]]);
  whistle(x, 0.085, [[0, 5200], [0.02, 6800], [0.055, 4300]], [[0, 0.6], [0.055, 0.5]]);
  const base = between(390, 440, random);
  // A row of overtones, loudest around 3.5 kHz.
  const partials = Array.from({ length: 14 }, (_, i) => Math.exp(-(((base * (i + 1) - 3500) / 1300) ** 2)) * 0.4);
  for (let i = 0; i < count; i++) whistle(x, 0.18 + i * 0.185, [[0, base], [0.14, base * 0.97]], [[0, 0.5], [0.03, 1], [0.12, 0.8], [0.14, 0.2]], partials);
  return x;
}

/** House sparrows: plain chirps, never twice the same. */
export function sparrow(random: Random): Float32Array {
  const count = 2 + Math.floor(random() * 5);
  const x = silence(0.2 + count * 0.42);
  let t = 0.01;
  for (let i = 0; i < count; i++) {
    const [top, long] = [between(3900, 5400, random), between(0.05, 0.1, random)];
    whistle(x, t, [[0, top * 0.72], [long * 0.3, top], [long * 0.6, top * 0.7], [long, top * 0.86]], [[0, 0.4], [long * 0.3, 1], [long, 0.3]], [1, 0.16, 0.04]);
    t += between(0.2, 0.42, random);
  }
  return x;
}

/** American robin: a run of clear, rolling phrases with short rests. */
export function robin(random: Random): Float32Array {
  const count = 4 + Math.floor(random() * 4);
  const x = silence(0.3 + count * 0.8);
  let t = 0.02;
  for (let i = 0; i < count; i++) {
    const notes = 2 + Math.floor(random() * 2);
    for (let k = 0; k < notes; k++) {
      const [a, b, c] = [between(1900, 3100, random), between(2000, 3300, random), between(1800, 2700, random)];
      const long = between(0.08, 0.15, random);
      whistle(x, t, [[0, a], [long * 0.5, b], [long, c]], [[0, 0.5], [long * 0.4, 1], [long, 0.4]], [1, 0.05]);
      t += long + 0.01;
    }
    t += between(0.18, 0.36, random);
  }
  return x;
}

/** Black-billed magpie: a dry, scolding row of "shack" notes. Pitch and speed are guessed, not measured. */
export function magpie(random: Random): Float32Array {
  const count = 3 + Math.floor(random() * 5);
  const beat = between(0.115, 0.15, random);
  const x = silence(0.14 + count * beat);
  const rasp = between(120, 170, random);
  for (let i = 0; i < count; i++) {
    const note = noise(RATE * 0.085, random);
    for (let k = 0; k < note.length; k++) note[k]! *= 0.35 + Math.max(Math.sin((2 * Math.PI * rasp * k) / RATE), 0);
    shaped(note, [0, 0], [0.008, 1], [0.05, 0.7], [0.085, 0]);
    const throat = filter(Float32Array.from(note), "band", between(1900, 2300, random), 2.2);
    add(throat, filter(note, "band", between(3300, 4000, random), 2.5), 0.7);
    add(x, throat, between(0.75, 1.1, random), (0.01 + i * beat) * RATE);
  }
  return x;
}

/** A hoarse tone: many overtones, a little unsteady, shaped by a throat with two openings. */
function caw(long: number, base: [number, number][], throat: [number, number], rough: number, random: Random): Float32Array {
  const x = silence(long);
  whistle(x, 0, base, [[0, 0.5], [long * 0.25, 1], [long * 0.7, 0.8], [long, 0.2]], Array.from({ length: 12 }, (_, i) => 1 / (1 + i * 0.35)));
  add(x, shaped(noise(x.length, random), [0, 0], [long * 0.2, 1], [long * 0.97, 0]), rough);
  const out = filter(Float32Array.from(x), "band", throat[0], 1.6);
  return add(out, filter(x, "band", throat[1], 2.2), 0.6);
}

/** American crow: two to four caws. */
export function crow(random: Random): Float32Array {
  const count = 2 + Math.floor(random() * 3);
  const x = silence(0.15 + count * 0.52);
  const base = between(480, 580, random);
  for (let i = 0; i < count; i++) add(x, caw(0.27, [[0, base * 0.9], [0.07, base * 1.12], [0.27, base * 0.86]], [1350, 2500], 0.9, random), 1, (0.01 + i * 0.5) * RATE);
  return x;
}

/** Canada geese overhead: several birds, each with its own broken honk. */
export function geese(random: Random): Float32Array {
  const x = silence(4.2);
  const birds = Array.from({ length: 5 }, () => between(330, 460, random));
  let t = 0.05;
  while (t < 3.8) {
    const base = birds[Math.floor(random() * birds.length)]!;
    const long = between(0.14, 0.24, random);
    add(x, caw(long, [[0, base * 0.8], [long * 0.25, base * 0.95], [long * 0.32, base * 1.45], [long, base * 1.25]], [950, 1900], 0.12, random), between(0.4, 1, random), t * RATE);
    t += between(0.09, 0.45, random);
  }
  return x;
}

/** Average speech, third-octave dB: Byrne and others 1994, men and women together. Written down from memory, not checked against the paper. */
export const SPEECH: Curve = curve([80, 43.5], [100, 54.4], [125, 57.7], [160, 56.8], [200, 60.2], [250, 60.3], [315, 59], [400, 62.1], [500, 62.1], [630, 60.5], [800, 56.8], [1000, 53.7], [1250, 53], [1600, 52], [2000, 48.7], [2500, 48.1], [3150, 46.8], [4000, 45.6], [5000, 44.5], [6300, 44.3], [8000, 43.7], [10000, 43.4], [12500, 41.3]);
const VOWELS = [[300, 2250, 3000], [480, 1950, 2600], [660, 1700, 2450], [730, 1120, 2450], [520, 900, 2400], [330, 950, 2250], [500, 1500, 2500], [420, 1300, 2300]] as const;

/** One thing somebody says, without words: vowels that glide into each other, with small consonants between them. */
function phrase(pitch: number, size: number, random: Random): Float32Array {
  const count = 4 + Math.floor(random() * 11);
  const syllables = Array.from({ length: count }, (_, i) => ({ long: between(0.1, 0.24, random) * (i === count - 1 ? 1.5 : 1), vowel: VOWELS[Math.floor(random() * VOWELS.length)]!, tone: between(0.92, 1.13, random), stress: between(0.45, 1, random) }));
  const x = silence(syllables.reduce((sum, s) => sum + s.long, 0.05));
  const state = new Float64Array(6);
  const [form, now] = [[500, 1500, 2500], new Float64Array(9)];
  let [phase, before, at, tone] = [0, 0, 0, 1];
  const end = count * 0.17;
  for (const { long, vowel, tone: aim, stress } of syllables) {
    const n = Math.floor(long * RATE);
    const breathy = 0.08 + 0.12 * random();
    for (let i = 0; i < n && at < x.length; i++, at++) {
      if (at % 64 === 0) {
        for (let k = 0; k < 3; k++) {
          form[k]! += (vowel[k]! * size - form[k]!) * 0.045;
          const r = Math.exp((-Math.PI * [70, 100, 150][k]!) / RATE);
          const w = (2 * Math.PI * form[k]!) / RATE;
          now[k * 3] = 2 * r * Math.cos(w), now[k * 3 + 1] = -r * r, now[k * 3 + 2] = 1 - 2 * r * Math.cos(w) + r * r;
        }
        tone += (aim * (1.12 - (0.24 * at) / RATE / end) - tone) * 0.03 + (random() - 0.5) * 0.006;
      }
      phase = (phase + (pitch * tone) / RATE) % 1;
      // Air through the vocal folds opens slowly and shuts at once.
      const flow = phase < 0.45 ? 0.5 - 0.5 * Math.cos((Math.PI * phase) / 0.45) : phase < 0.62 ? Math.cos((Math.PI * (phase - 0.45)) / 0.34) : 0;
      let v = flow - before + breathy * (random() - 0.5) * (0.3 + flow);
      before = flow;
      for (let k = 0; k < 3; k++) {
        const y = now[k * 3 + 2]! * v + now[k * 3]! * state[k * 2]! + now[k * 3 + 1]! * state[k * 2 + 1]!;
        state[k * 2 + 1] = state[k * 2]!, state[k * 2] = y, v = y;
      }
      const s = i / n;
      x[at]! += v * stress * Math.min(s / 0.22, (1 - s) / 0.3, 1);
    }
    if (random() < 0.7) {
      // "s" and "sh" are long and high, "t" and "k" short.
      const long = random() < 0.5 ? between(0.05, 0.09, random) : 0.014;
      const air = shaped(noise(RATE * long, random), [0, 0], [long * 0.3, 1], [long, 0]);
      add(x, filter(air, "band", between(2600, 5600, random), 1.2), 0.06 * stress, Math.max(at - (long * RATE) / 2, 0));
    }
  }
  return x;
}

const strength = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);

/**
 * A room or a square full of people, from a distance: a murmur in which nobody can be followed. Thirty
 * people talk at once, and only what the walls give back of it is heard. The recorded hall, in which many already talk
 * over each other, is laid over them.
 */
export function voices(random: Random, cuts?: Cuts): Float32Array {
  const x = new Float32Array(2 ** 19);
  for (let who = 0; who < 5; who++) {
    const woman = who % 2 === 0;
    const pitch = woman ? between(170, 240, random) : between(90, 145, random);
    const size = woman ? between(1.1, 1.2, random) : between(0.95, 1.04, random);
    for (let t = random() * 2; t < 15.5; ) {
      const said = phrase(pitch, size, random);
      for (let k = 0; k < 6; k++) {
        const from = Math.round((t + k * 2.73 + random() * 2) * RATE);
        // Each time at another pitch and speed, so it is another person.
        const [loud, rate] = [between(0.6, 1, random), between(0.86, 1.16, random)];
        for (let i = 0; i * rate < said.length - 1; i++) {
          const at = Math.floor(i * rate);
          x[(from + i) % x.length]! += (said[at]! + (said[at + 1]! - said[at]!) * (i * rate - at)) * loud;
        }
      }
      t += said.length / RATE + between(0.2, 1.4, random);
    }
  }
  if (cuts) laid(x, scattered(cuts.hall[0]!, x.length, 14, random), 1.5);
  const far = tuned(distant(x, 1.1, random), SPEECH);
  // Steps, bags, cloth and whispering between the words.
  const rest = hiss(x.length, SPEECH, random);
  return add(far, rest, (0.6 * strength(far)) / strength(rest));
}
