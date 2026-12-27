import { add, between, curve, filter, hiss, nearby, noise, ping, RATE, shaped, silence, tuned, type Random } from "./dsp";
import { faster, type Cuts } from "./recorded";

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

/** Doors about to close: two calm tones, once, under a platform roof. A stand-in, not Calgary Transit's own signal. */
export function chime(random: Random): Float32Array {
  const x = silence(1.35);
  for (const [t, hz] of [[0.005, 784], [0.34, 622]] as const) for (const [k, size] of [[1, 1], [2, 0.1], [3, 0.03]] as const) ping(x, t * RATE, hz * k, 0.8 / k, size, { rise: 0.045 });
  return shaped(nearby(x, 0.22, 0.24, random), [0, 1], [1, 1], [1.34, 0]);
}

/** Metal on metal, short: a latch or a lock. */
function clack(x: Float32Array, t: number, size: number, heavy: boolean, random: Random): void {
  const base = (heavy ? 640 : 1050) * between(0.92, 1.09, random);
  for (const [ratio, share, long] of [[1, 1, 0.035], [1.72, 0.7, 0.026], [2.63, 0.5, 0.018], [4.2, 0.3, 0.01]] as const) ping(x, t * RATE, base * ratio, long, size * share, { rise: 0.0008, turn: random() * 6 });
  ping(x, t * RATE, heavy ? 170 : 240, 0.045, size * 0.7, { rise: 0.002 });
  add(x, filter(shaped(noise(RATE * 0.012, random), [0, 0], [0.0008, 1], [0.0119, 0]), "band", 2300, 0.8), size * 0.9, t * RATE);
}

/**
 * A pair of sliding leaves, step by step: the latch lets go, a motor and rollers run up and down again, and the leaves
 * meet a soft stop or each other. When they shut, the lock falls and the panel shakes a little.
 * Shutting train doors were measured at 50 to 3000 Hz with peaks near 500, 1000 and 1400 Hz: three quick knocks, then
 * a smaller one as the parts spring back (door-closing study in IFEESM 2015). With the recordings, latch and lock are
 * those of a real train; motor, rollers and knocks are always made here.
 */
function door(seconds: number, shut: boolean, heavy: boolean, random: Random, cuts?: Cuts): Float32Array {
  const x = silence(seconds + 0.55);
  const from = shut ? 0.02 : 0.12;
  const real = (sound: Float32Array, t: number, size: number) => add(x, faster(sound, between(0.92, 1.08, random)), size * between(0.85, 1.1, random), Math.max(t, 0) * RATE);
  if (!shut) {
    clack(x, 0.006, heavy ? (cuts ? 0.12 : 0.26) : 0.12, heavy, random);
    if (cuts) real(cuts.latch[0]!, 0.004, 0.4);
  }
  // Gets going, runs evenly, and slows down before the end, but still moves when it gets there.
  const soft = (s: number) => { const t = Math.min(Math.max(s, 0), 1); return t * t * (3 - 2 * t); };
  const pace = (t: number) => soft((t - from) / 0.4) * (0.4 + 0.6 * soft((seconds - t) / 0.6)) * soft((seconds - t) / 0.02);
  const roll = noise(seconds * RATE, random);
  let [turn, wheel, waver] = [0, 0, 0];
  const [gear, sway] = [between(0.86, 1.16, random), 6 * random()];
  const motor = silence(seconds);
  for (let i = 0; i < roll.length; i++) {
    const v = pace(i / RATE);
    // Worn gears: the pitch is never quite still, and the load sways, so it whirs and does not sing.
    waver += (random() - 0.5) * 0.0016 - waver * 0.0003;
    turn += (2 * Math.PI * (heavy ? 70 + 150 * v : 110 + 170 * v) * gear * (1 + waver + 0.045 * Math.sin((15 * i) / RATE + sway))) / RATE;
    wheel += (2 * Math.PI * (4 + 15 * v)) / RATE;
    roll[i]! *= v * v * (1 + 0.3 * Math.sin(wheel));
    motor[i] = v * (Math.sin(turn) + 0.6 * Math.sin(2 * turn + 1) + 0.35 * Math.sin(3 * turn) + 0.2 * Math.sin(5 * turn + 2));
  }
  const pitch = (heavy ? 520 : 800) * between(0.88, 1.13, random);
  add(x, filter(filter(Float32Array.from(roll), "band", pitch, 0.9), "low", 2600), heavy ? 0.28 : 0.16);
  add(x, filter(motor, "low", 1500), heavy ? 0.032 : 0.02);
  // Joints of the rail.
  for (const share of [0.3, 0.52, 0.74]) {
    const t = from + (seconds - from) * (share + 0.08 * (random() - 0.5));
    const size = (heavy ? 0.24 : 0.09) * between(0.7, 1.4, random);
    for (const hz of [310, 720, 1350]) ping(x, t * RATE, hz * between(0.9, 1.1, random), 0.022, size * (hz < 400 ? 1 : 0.5), { rise: 0.0015 });
  }
  if (shut) {
    const knock = heavy ? 0.7 : 0.3;
    for (const [late, size] of [[0, 1], [0.032, 0.55], [0.066, 0.35]] as const) {
      const at = (seconds + late + 0.006 * random()) * RATE;
      ping(x, at, 92 * between(0.95, 1.05, random), 0.1, knock * size * 0.7, { rise: 0.008, bend: -0.2 });
      for (const [hz, share] of [[235, 0.8], [510, 0.6], [1000, 0.2]] as const) ping(x, at, hz * between(0.93, 1.07, random), 0.075, knock * size * share, { rise: 0.003 });
      add(x, filter(shaped(noise(RATE * 0.05, random), [0, 0], [0.004, 1], [0.049, 0]), "band", 520, 0.8), knock * size * 0.5, at);
    }
    // The recording holds both, the leaves that meet 0.04 s after its start and the lock 0.12 s later.
    if (cuts) real(cuts.shut[0]!, seconds - 0.04, 0.55);
    else clack(x, seconds + between(0.17, 0.21, random), heavy ? 0.4 : 0.1, heavy, random);
  } else {
    ping(x, seconds * RATE, 118, 0.08, heavy ? 0.45 : 0.16, { rise: 0.006, bend: -0.2 });
    ping(x, seconds * RATE, 390, 0.06, heavy ? 0.4 : 0.1, { rise: 0.004 });
  }
  // The panel shakes itself still.
  let t = seconds + (shut ? 0.27 : 0.05);
  for (let i = 0, size = heavy ? 0.12 : 0.03; i < 5; i++, size *= 0.68) {
    for (const hz of [430, 1180, 1900]) ping(x, t * RATE, hz * between(0.9, 1.1, random), 0.02, size * (hz > 1000 ? 0.6 : 1), { rise: 0.001 });
    t += between(0.022, 0.042, random);
  }
  return shaped(heavy ? nearby(x, 0.12, 0.13, random) : x, [0, 1], [seconds + 0.45, 1], [seconds + 0.54, 0]);
}

/** Train doors move as long as the ones one sees, 1.6 s. The doors of buildings are lighter and quicker. */
export const trainDoor = (shut: boolean, random: Random, cuts?: Cuts): Float32Array => door(1.6, shut, true, random, cuts);
export const houseDoor = (shut: boolean, random: Random): Float32Array => door(1.05, shut, false, random);

/** Air let out of a brake or a bus door. */
export function air(random: Random): Float32Array {
  const x = shaped(noise(RATE * 0.85, random), [0, 0], [0.012, 1], [0.12, 0.6], [0.35, 0.18], [0.84, 0]);
  return add(filter(Float32Array.from(x), "high", 1800), filter(x, "band", 700, 0.8), 0.25);
}
