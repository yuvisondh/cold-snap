import { add, between, curve, filter, hiss, noise, ping, RATE, shaped, silence, tuned, type Random } from "./dsp";

/* Trains, buses and doors. */

/** Speeds the running loops are made for: trains in m/s, engines in turns a minute. */
export const TRAIN_SPEED = 12;
export const IDLE = 703;

/**
 * Steel wheels on ballasted track: strongest around 1 to 1.6 kHz. The shape follows wayside measurements of BART trains
 * and of the Porto light rail; none is published for Calgary's.
 */
export function rail(random: Random): Float32Array {
  const x = hiss(2 ** 17, curve([31, -20], [63, -15], [125, -13], [250, -8], [500, -5], [1000, -1], [1600, 0], [2500, -4], [5000, -13], [10000, -25]), random);
  // Wheels that are not quite round: a flutter of 17 beats per loop, with others close to it.
  for (let i = 0; i < x.length; i++) {
    const t = (2 * Math.PI * i) / x.length;
    x[i]! *= 1 + 0.16 * Math.sin(17 * t) + 0.12 * Math.sin(23 * t + 1) + 0.2 * Math.sin(3 * t + 2);
  }
  return x;
}

/**
 * Motors and gears at TRAIN_SPEED. The strongest band, 250 Hz, is the traction peak of BART trains. The real pitch of
 * Calgary's Siemens cars is not published, so this stays a soft, dark hum and not a melody.
 */
export function drive(random: Random): Float32Array {
  const x = hiss(2 ** 16, curve([31, -30], [125, -14], [250, 0], [400, -6], [800, -16], [2000, -30], [8000, -60]), random);
  const n = x.length;
  const size = 1.1 * Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / n);
  // Whole turns per loop keep it seamless: 512 turns are 250 Hz.
  for (const [turns, share] of [[512, 1], [517, 0.45], [1024, 0.35], [1536, 0.12], [256, 0.5]] as const) {
    const turn = random() * 7;
    for (let i = 0; i < n; i++) x[i]! += size * share * Math.sin((2 * Math.PI * turns * i) / n + turn + 0.25 * Math.sin((2 * Math.PI * 7 * i) / n));
  }
  return x;
}

/** A train that waits: fans on the roof and a little transformer hum. */
export function fans(random: Random): Float32Array {
  const x = hiss(2 ** 17, curve([31, -14], [63, -6], [125, 0], [250, -2], [500, -5], [1000, -9], [2000, -15], [4000, -23], [8000, -34]), random);
  const size = 0.5 * Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
  // 492 turns in 4.096 s are 120 Hz.
  for (const [turns, share] of [[492, 1], [984, 0.5], [1476, 0.25]] as const) for (let i = 0; i < x.length; i++) x[i]! += size * share * Math.sin((2 * Math.PI * turns * i) / x.length);
  return x;
}

/** A six-cylinder diesel at the back of a bus, turning at IDLE: 12 rounds of six firings in 2 s. */
export function engine(random: Random): Float32Array {
  const x = silence(2 ** 16 / RATE);
  const cylinders = Array.from({ length: 6 }, () => between(0.75, 1.25, random));
  for (let i = 0; i < 72; i++) {
    const at = (i * x.length) / 72 + random() * 30;
    const size = cylinders[i % 6]! * between(0.9, 1.1, random);
    ping(x, at, between(66, 84, random), 0.07, size, { rise: 0.003 });
    ping(x, at + 30, between(150, 210, random), 0.03, size * 0.5, { rise: 0.002 });
    for (let k = 0; k < 5; k++) ping(x, at + 40 + random() * 160, between(700, 2600, random), 0.006, size * 0.16);
  }
  return tuned(x, curve([31, -6], [63, 0], [125, -2], [250, -6], [500, -8], [1000, -10], [2000, -15], [4000, -26], [10000, -48]));
}

/** A brass gong struck twice, softly. How the bell of Calgary's trains sounds is a guess. */
export function gong(random: Random): Float32Array {
  const x = silence(1.7);
  for (const t of [0.005, 0.42]) {
    const base = 705 * between(0.997, 1.003, random);
    for (const [ratio, size, long] of [[1, 1, 1.1], [2.03, 0.42, 0.7], [2.94, 0.22, 0.4], [4.1, 0.12, 0.22], [0.5, 0.18, 0.9]] as const) ping(x, t * RATE, base * ratio, long, size, { rise: 0.0025 });
    add(x, filter(shaped(noise(RATE * 0.01, random), [0, 0], [0.001, 1], [0.0099, 0]), "band", 2600, 1), 0.2, t * RATE);
  }
  return shaped(x, [0, 1], [1.45, 1], [1.69, 0]);
}

/** Doors about to close: two calm tones, once. A stand-in, not Calgary Transit's own signal. */
export function chime(): Float32Array {
  const x = silence(1.1);
  for (const [t, hz] of [[0.005, 784], [0.3, 622]] as const) for (const [k, size] of [[1, 1], [2, 0.12], [3, 0.05]] as const) ping(x, t * RATE, hz * k, 0.75 / k, size, { rise: 0.012 });
  return shaped(x, [0, 1], [0.8, 1], [1.09, 0]);
}

/** A leaf that slides along a rail and meets rubber. */
function slide(seconds: number, pitch: number, motor: number, knock: number, random: Random): Float32Array {
  const x = silence(seconds + 0.25);
  const roll = shaped(noise(seconds * RATE, random), [0, 0], [0.12, 0.7], [seconds * 0.6, 1], [seconds, 0]);
  for (let i = 0; i < roll.length; i++) roll[i]! *= 1 + 0.35 * Math.sin((2 * Math.PI * 31 * i) / RATE);
  add(x, filter(filter(Float32Array.from(roll), "band", pitch, 0.7), "low", 3500), 0.8);
  add(x, filter(roll, "band", pitch * 0.35, 1.2), 0.7);
  let phase = 0;
  for (let i = 0; i < seconds * RATE; i++) {
    const s = i / (seconds * RATE);
    phase += (2 * Math.PI * motor * (0.7 + 0.5 * Math.sin(Math.PI * s))) / RATE;
    x[i]! += 0.05 * Math.sin(Math.PI * s) * (Math.sin(phase) + 0.5 * Math.sin(2 * phase));
  }
  ping(x, seconds * 0.97 * RATE, 88, 0.09, knock, { rise: 0.004, bend: -0.2 });
  ping(x, seconds * 0.97 * RATE, 210, 0.05, knock * 0.4, { rise: 0.003 });
  return shaped(x, [0, 1], [seconds + 0.12, 1], [seconds + 0.24, 0]);
}

/** Glass doors at a building entrance. */
export const glide = (random: Random): Float32Array => slide(0.85, between(780, 980, random), 165, 0.28, random);
/** Train doors: heavier, all along the platform at once. */
export function doors(random: Random): Float32Array {
  const x = silence(1.75);
  for (let i = 0; i < 4; i++) add(x, slide(1.2, between(560, 800, random), 120, 0.6, random), 1 / (1 + i), (0.01 + i * 0.045 + random() * 0.03) * RATE);
  return x;
}

/** Air let out of a brake or a bus door. */
export function air(random: Random): Float32Array {
  const x = shaped(noise(RATE * 0.85, random), [0, 0], [0.012, 1], [0.12, 0.6], [0.35, 0.18], [0.84, 0]);
  return add(filter(Float32Array.from(x), "high", 1800), filter(x, "band", 700, 0.8), 0.25);
}
