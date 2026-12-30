import { curve, hiss, noise, ping, RATE, silence, shaped, tuned, uneven, between, add, filter, type Curve, type Random } from "./dsp";

/*
 * Weather, plants and far traffic: loops of 8 or 16 s.
 * Loops in which single events stand out are the long ones, so that nobody notices them coming round again.
 * A loop is steady noise with a known spectrum, or thousands of small events brought to that spectrum.
 */
const LONG = 2 ** 18;
const LONGER = 2 ** 19;

/**
 * Leaves in the wind, from K. Bolin, "Masking of Wind Turbine Sound by Ambient Noise" (KTH 2006), after Fégeant:
 * f^-1 ("pink noise") from the whole crown plus a bell around 3.2 kHz (aspen) from leaves that touch. The formula is
 * per hertz, so a third-octave band gets it times its frequency.
 */
const LEAVES: Curve = (hz) => 10 * Math.log10(120 / hz + Math.exp(-(((hz - 3200) / 3200) ** 2))) + 10 * Math.log10(hz / 3200);
/** Wind speed the loop of bare twigs and needles is made for, m/s. Playing it faster is what more wind does (Strouhal). */
export const BREEZE = 5;
/** The same source: needles 1 mm thick sing around 0.2 U / d = 1000 Hz, bare twigs of 7.5, 3.7 and 5 mm around 133, 270 and 200 Hz. */
const BOUGHS: Curve = (hz) => {
  const around = (middle: number, narrow: number) => Math.exp(-narrow * Math.log10(hz / middle) ** 2);
  return 10 * Math.log10(0.5 * around(1000, 10) + around(133, 60) + 0.8 * around(270, 40) + around(200, 6) + 0.02 * (100 / hz) ** 3 + 1e-4);
};

/** A few slow swells that fit the loop a whole number of times. */
function swells(length: number, count: number, depth: number, random: Random): Float32Array {
  const out = new Float32Array(length);
  for (let i = 1; i <= count; i++) {
    const [turns, turn] = [i + Math.floor(random() * 2), random() * 7];
    for (let k = 0; k < length; k++) out[k]! += Math.sin((2 * Math.PI * turns * k) / length + turn) / count;
  }
  for (let k = 0; k < length; k++) out[k] = 1 + depth * out[k]!;
  return out;
}

/** Air moving past walls and ears. */
export function wind(random: Random): Float32Array {
  const x = hiss(LONG, curve([20, -6], [80, 0], [160, -2], [400, -9], [1000, -19], [4000, -44], [12000, -70]), random);
  const slow = swells(LONG, 6, 0.5, random);
  return x.map((v, i) => v * slow[i]!);
}

/** Wind that catches on an edge high up: a soft, unsteady note, breathy rather than whistled. */
export function eaves(random: Random): Float32Array {
  const x = hiss(LONG, (hz) => -30 * Math.abs(Math.log2(hz / 420)) ** 1.4 + 0.1 * Math.max(0, 6 - 60 * Math.abs(Math.log2(hz / 640))), random);
  const slow = swells(LONG, 9, 0.8, random);
  return x.map((v, i) => v * slow[i]! ** 2);
}

/** Broad leaves. Half steady, half single leaves that tap each other. */
export function leaves(random: Random): Float32Array {
  const taps = silence(LONG / RATE);
  const gusts = swells(LONG, 14, 0.7, random);
  for (let i = 0; i < 9000; i++) {
    const at = random() * LONG;
    ping(taps, at, between(1500, 7000, random), between(0.002, 0.007, random), uneven(random) * gusts[Math.floor(at)]!);
  }
  return add(tuned(taps, LEAVES), hiss(LONG, LEAVES, random), 0.012 * level(taps));
}

const level = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length) || 1;

/** Bare twigs and needles at BREEZE. */
export function boughs(random: Random): Float32Array {
  const x = hiss(LONG, BOUGHS, random);
  const slow = swells(LONG, 5, 0.45, random);
  return x.map((v, i) => v * slow[i]!);
}

/** Fallen leaves that scrape over paving, a few at a time. */
export function litter(random: Random): Float32Array {
  const x = silence(LONGER / RATE);
  for (let i = 0; i < 68; i++) {
    const [start, long, pitch] = [random() * LONGER, between(0.15, 0.9, random) * RATE, between(2200, 5200, random)];
    // One leaf touches the ground with each edge in turn as it tumbles.
    const beat = between(0.012, 0.05, random) * RATE;
    for (let t = 0; t < long; t += beat * (0.5 + random())) {
      const size = Math.min(uneven(random), 3) * Math.sin((Math.PI * t) / long);
      for (let k = 0; k < 3; k++) ping(x, start + t + random() * 90, pitch * between(0.7, 1.5, random), 0.003 + random() * 0.004, size);
    }
  }
  return x;
}

/** Tyres on dry asphalt a few metres away: strongest around 1 kHz, falling on both sides. */
export const TYRES = curve([31, -22], [63, -14], [125, -13], [250, -11], [500, -5], [1000, 0], [1600, -3], [2500, -8], [5000, -16], [10000, -25]);
/** Loss over 400 m of cool air and lawn, third-octave dB: air absorption after ISO 9613-1 at 10 °C, plus the dip that soft ground makes. */
const AWAY = curve([31, 3], [63, 3], [125, 0], [250, -7], [500, -6], [1000, -2.5], [2000, -5], [4000, -14], [8000, -45]);
/** Crowchild Trail from the middle of campus: a stream of passing cars that never quite stands out. */
export function traffic(random: Random): Float32Array {
  const [low, high] = [hiss(LONGER, (hz) => TYRES(hz) + AWAY(hz) - (hz > 350 ? 30 : 0), random), hiss(LONGER, (hz) => TYRES(hz) + AWAY(hz) - (hz > 350 ? 0 : 30), random)];
  // Every car is a hill in loudness. The high part has steeper hills than the low part.
  const cars = Array.from({ length: 22 }, () => ({ at: random() * LONGER, long: between(1.2, 3.2, random) * RATE, size: between(0.4, 1.6, random) }));
  const hills = (sharp: number) => {
    const out = new Float32Array(LONGER);
    for (const { at, long, size } of cars) {
      for (let i = 0; i < LONGER; i++) {
        const away = Math.abs(((i - at + LONGER * 1.5) % LONGER) - LONGER / 2) / long;
        out[i]! += size / (1 + away ** sharp);
      }
    }
    return out;
  };
  const [slow, quick] = [hills(2), hills(3)];
  return low.map((v, i) => v * (3 + slow[i]!) + high[i]! * (1.5 + quick[i]!));
}

/** One car close by, on a dry or a wet road. Water adds a hiss from 1.6 kHz up, about 8 to 10 dB. */
export function tyres(wet: boolean, random: Random): Float32Array {
  const shape: Curve = (hz) => TYRES(hz) + (wet ? 11 / (1 + (1600 / hz) ** 2) : 0);
  const x = hiss(LONG / 2, shape, random);
  if (!wet) return x;
  const spray = silence(LONG / 2 / RATE);
  for (let i = 0; i < 6000; i++) ping(spray, random() * spray.length, between(2500, 9000, random), 0.002 + random() * 0.004, uneven(random));
  return add(x, tuned(spray, curve([100, -60], [1000, -14], [3000, 0], [8000, -4], [12000, -10])), 0.9 * level(x) / level(spray) * 3);
}

/** Rain on paving: a dense patter. Few drops are big enough to be heard one by one. */
export function rain(random: Random): Float32Array {
  const drops = silence(LONG / RATE);
  for (let i = 0; i < 16000; i++) {
    const at = random() * LONG;
    const size = uneven(random);
    ping(drops, at, between(2500, 11000, random), between(0.001, 0.004, random), size);
    // A bubble caught under a drop rings lower, on wet ground only now and then.
    if (random() < 0.12) ping(drops, at + 40, between(1100, 3800, random), between(0.004, 0.012, random), size * 0.5, { bend: 0.15 });
  }
  return tuned(drops, curve([60, -34], [250, -20], [500, -13], [1000, -7], [2000, -2], [4000, 0], [8000, -2], [12000, -7]));
}

/** Rain on a crown of leaves: rounder, lower and less even than on stone. */
export function canopy(random: Random): Float32Array {
  const drops = silence(LONG / RATE);
  for (let i = 0; i < 7000; i++) {
    const [at, size] = [random() * LONG, uneven(random)];
    ping(drops, at, between(700, 3200, random), between(0.003, 0.01, random), size, { bend: -0.2 });
    ping(drops, at, between(2500, 7000, random), 0.002, size * 0.4);
  }
  return tuned(drops, curve([60, -36], [250, -16], [500, -8], [1000, -2], [1600, 0], [3000, -2], [6000, -8], [12000, -20]));
}

/** Drops on one's own hood and shoulders: near, dull and one by one. */
export function hood(random: Random): Float32Array {
  const x = silence(LONGER / RATE);
  for (let i = 0; i < 300; i++) {
    const [at, size, near] = [random() * LONGER, Math.min(uneven(random), 2.2), random()];
    ping(x, at, between(260, 700, random), between(0.012, 0.03, random), size * 0.7, { rise: 0.0008, bend: -0.25 });
    ping(x, at, between(1500, 4200, random), 0.004, size * 0.35 * near);
  }
  return filter(filter(x, "low", 5000, 0.7, { loop: true }), "high", 90, 0.7, { loop: true });
}

/** Dry flakes that land on sleeves and collar. Hardly there. */
export function flakes(random: Random): Float32Array {
  const x = silence(LONG / RATE);
  for (let i = 0; i < 2600; i++) ping(x, random() * LONG, between(4000, 11000, random), between(0.0008, 0.003, random), uneven(random));
  return x;
}

/** One drop from a roof edge into a shallow puddle or onto wet stone. */
export function drip(random: Random): Float32Array {
  const x = silence(0.16);
  ping(x, 20, between(3000, 7000, random), 0.003, 0.4);
  if (random() < 0.7) ping(x, 20 + between(60, 260, random), between(900, 2300, random), between(0.02, 0.06, random), 0.5, { rise: 0.0012, bend: between(0.1, 0.5, random) });
  else add(x, filter(shaped(noise(RATE * 0.03, random), [0, 0], [0.001, 1], [0.012, 0]), "band", between(1200, 3000, random), 0.8), 0.7, 20);
  return x;
}

/** Air through ceiling grilles, with a trace of 120 Hz from motors on 60 Hz mains. */
export function vent(random: Random): Float32Array {
  // Like a quiet corridor: the shape of an NC-35 curve.
  const x = hiss(LONG, curve([31, 0], [63, -4], [125, -12], [250, -19], [500, -24], [1000, -28], [2000, -31], [4000, -33], [8000, -36], [12000, -44]), random);
  const size = level(x) * 0.12;
  for (let i = 0; i < x.length; i++) x[i]! += size * (Math.sin((2 * Math.PI * 120 * i) / RATE) + 0.35 * Math.sin((2 * Math.PI * 240 * i) / RATE + 1));
  return x;
}

/** What a corridor gives back: many small echoes that die within a second, the high ones first. One for each ear. */
export function echo(random: Random): Float32Array {
  const x = noise(RATE * 0.95, random);
  let dull = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE;
    dull += (x[i]! - dull) * (0.1 + 0.7 * Math.exp(-t * 5.5));
    // The first echoes come from walls 2 m away.
    x[i] = dull * Math.exp(-t * 7.6) * Math.min(t / 0.012, 1);
  }
  return shaped(filter(x, "high", 160), [0, 1], [0.8, 1], [0.94, 0]);
}
