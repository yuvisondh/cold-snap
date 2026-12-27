import { add, between, filter, hump, noise, ping, RATE, shaped, silence, uneven, type Random } from "./dsp";

/*
 * One foot on the ground. A walking foot lands on the heel, rolls, and leaves from the toe a sixth to a quarter of a
 * second later; a running foot lands once. What is under it decides the rest.
 */
export const GROUNDS = ["concrete", "asphalt", "grass", "drygrass", "gravel", "deck", "tile", "ice", "wet", "slush"] as const;
export type Ground = (typeof GROUNDS)[number];

interface Feel {
  /** Pitch, length and size of the dull part. */
  thud: [number, number, number];
  /** Rubber against the ground: pitch and size. */
  click: [number, number];
  /** Sand under the sole: how many grains, their pitches, and size. */
  grit: [number, number, number, number];
}

const FEEL: Record<Exclude<Ground, "grass" | "drygrass" | "gravel" | "slush">, Feel> = {
  concrete: { thud: [150, 0.05, 0.6], click: [1500, 1.5], grit: [60, 2600, 8500, 0.13] },
  asphalt: { thud: [120, 0.045, 0.55], click: [1000, 1.1], grit: [120, 2000, 7000, 0.14] },
  deck: { thud: [185, 0.13, 0.8], click: [900, 1.2], grit: [35, 2500, 7000, 0.09] },
  tile: { thud: [210, 0.055, 0.55], click: [1900, 1.6], grit: [14, 3500, 9000, 0.07] },
  ice: { thud: [170, 0.04, 0.5], click: [2600, 1.1], grit: [40, 3800, 10000, 0.13] },
  wet: { thud: [140, 0.045, 0.55], click: [1300, 0.9], grit: [40, 2400, 7000, 0.08] },
};

/*
 * The dull parts are kept smaller than a microphone on the ground would find them, because phones and laptops play
 * little below 250 Hz and the rest of the step has to carry it.
 */

/** Heel and toe: when they land and how hard. */
const contacts = (run: boolean, random: Random): [number, number][] =>
  run ? [[0.004 + 0.003 * random(), 1], [0.045 + 0.02 * random(), 0.35]] : [[0.004 + 0.003 * random(), 1], [0.13 + 0.05 * random(), 0.42 + 0.2 * random()]];

export function step(ground: Ground, run: boolean, random: Random): Float32Array {
  const x = silence(0.42);
  const parts = contacts(run, random);
  if (ground === "gravel") return gravel(x, parts, random);
  if (ground === "grass" || ground === "drygrass") return grass(x, parts, ground === "drygrass", random);
  if (ground === "slush") return slush(x, parts, random);
  const { thud, click, grit } = FEEL[ground];
  parts.forEach(([t, size], toe) => {
    const at = t * RATE;
    const low = thud[0] * between(0.84, 1.19, random) * (toe ? 1.35 : 1);
    ping(x, at, low, thud[1], thud[2] * size, { rise: 0.004, bend: -0.2 });
    ping(x, at, low * 2.3, thud[1] * 0.6, thud[2] * size * 0.4, { rise: 0.002, bend: -0.2 });
    if (ground === "deck") ping(x, at + 40, low * 3.4, 0.16, 0.22 * size, { rise: 0.002 });
    // The sole itself: a short, soft-edged knock.
    const sole = shaped(noise(RATE * 0.03, random), [0, 0], [0.0012, 1], [0.006, 0.35], [0.026, 0]);
    add(x, filter(filter(sole, "band", click[0] * between(0.85, 1.2, random), 0.9), "low", 6500), click[1] * size * (toe ? 0.6 : 1), at);
  });
  scatter(x, grit, parts, random);
  if (ground === "wet") {
    const splash = shaped(noise(RATE * 0.18, random), [0, 0], [0.006, 1], [0.05, 0.4], [0.17, 0]);
    add(x, filter(filter(splash, "band", between(2200, 3400, random), 0.6), "low", 8000), 0.42, 0.006 * RATE);
    for (let i = 0; i < 9; i++) ping(x, (0.015 + 0.16 * random()) * RATE, between(900, 3600, random), between(0.006, 0.02, random), 0.06 * uneven(random), { bend: 0.35 });
  }
  if (ground === "ice") {
    // The sole slips a finger's width.
    const slip = shaped(noise(RATE * 0.1, random), [0, 0], [0.02, 1], [0.1, 0]);
    add(x, filter(slip, "band", between(1500, 2300, random), 2), 0.25, 0.02 * RATE);
  }
  return ended(filter(x, "high", 60));
}

/** Many small hard grains around the moments of contact. */
function scatter(x: Float32Array, [count, low, high, size]: [number, number, number, number], parts: [number, number][], random: Random): void {
  for (let i = 0; i < count; i++) {
    const [t, strength] = parts[random() < 0.6 ? 0 : 1]!;
    ping(x, (t + 0.002 - Math.log(1 - random() * 0.98) * 0.022) * RATE, between(low, high, random), between(0.001, 0.004, random), size * uneven(random) * strength);
  }
}

function gravel(x: Float32Array, parts: [number, number][], random: Random): Float32Array {
  ping(x, parts[0]![0] * RATE, 110, 0.05, 0.5, { rise: 0.004 });
  for (let i = 0; i < 230; i++) {
    const [t, strength] = parts[random() < 0.55 ? 0 : 1]!;
    const at = (t + Math.abs(random() + random() - 1) * 0.11) * RATE;
    ping(x, at, between(1300, 6500, random), between(0.002, 0.007, random), 0.11 * uneven(random) * strength);
  }
  return ended(filter(x, "high", 80));
}

/** Blades that bend and slide along the shoe, over a soft thud. Straw is louder and crisper. */
function grass(x: Float32Array, parts: [number, number][], dry: boolean, random: Random): Float32Array {
  ping(x, parts[0]![0] * RATE, between(66, 94, random), 0.06, (dry ? 0.35 : 0.42) * between(0.7, 1.2, random), { rise: 0.008, bend: -0.2 });
  ping(x, parts[1]![0] * RATE, between(90, 122, random), 0.05, 0.25, { rise: 0.008 });
  for (let i = 0; i < 420; i++) {
    const t = parts[random() < 0.5 ? 0 : 1]![0] + 0.035 + (random() + random() + random() - 1.5) * 0.075;
    if (t > 0) ping(x, t * RATE, dry ? between(2200, 9000, random) : between(1300, 6000, random), between(0.001, dry ? 0.004 : 0.006, random), (dry ? 0.05 : 0.026) * uneven(random));
  }
  return ended(filter(x, "high", 50));
}

/** Half-melted snow: a wet squelch with small bubbles. */
function slush(x: Float32Array, parts: [number, number][], random: Random): Float32Array {
  for (const [t, size] of parts) {
    ping(x, t * RATE, 105, 0.05, 0.6 * size, { rise: 0.006 });
    const press = shaped(noise(RATE * 0.16, random), [0, 0], [0.025, 1], [0.07, 0.5], [0.16, 0]);
    add(x, filter(filter(press, "low", 1500), "band", between(420, 800, random), 0.7), 1.1 * size, t * RATE);
    for (let i = 0; i < 26; i++) ping(x, (t + 0.01 + 0.13 * random()) * RATE, between(500, 2600, random), between(0.006, 0.02, random), 0.1 * size * uneven(random), { bend: 0.4 });
  }
  return ended(filter(x, "high", 60));
}

/**
 * Snow. Arabadzhi and Rudik ("The squeak of snow", Priroda 1963, as reported by pogoda.mail.ru) measured two peaks,
 * 250-400 Hz and 1000-1600 Hz; the upper one fades above -5 °C and is gone near 0 °C.
 * Every step is a few hundred small breaks. Below about -10 °C they come in even, quick rows, which is the squeak.
 */
export function snow(temperature: number, run: boolean, random: Random): Float32Array {
  const x = silence(run ? 0.29 : 0.46);
  /** 0 at the melting point, 1 in a deep freeze. */
  const cold = Math.min(Math.max((-temperature - 1) / 17, 0), 1);
  const [press, push, wide] = run ? [0.036, 0.098, 0.6] : [0.075, 0.235, 1];
  const when = () => Math.max(random() < 0.58 ? press + (random() + random() - 1) * 0.07 * wide : push + (random() + random() - 1) * 0.065 * wide, 0.004 + 0.02 * random());
  ping(x, 0.006 * RATE, 92, 0.05, 0.5 - 0.2 * cold, { rise: 0.007 });
  const upper = (0.05 + 1.15 * cold) * (temperature > -5 ? 0.35 + (0.65 * -Math.min(temperature, 0)) / 5 : 1);
  const dull = temperature > -10 ? 1 - 0.045 * (10 + temperature) : 1;
  // Grains pressed together, felt as much as heard.
  for (let i = 0; i < 150; i++) ping(x, when() * RATE, between(235, 420, random), between(0.012, 0.022, random), 0.09 * dull * uneven(random), { rise: 0.001, turn: random() * 6 });
  // Bonds that break.
  for (let i = 0; i < 260; i++) ping(x, when() * RATE, between(950, 1700, random), between(0.004, 0.009, random), 0.1 * upper * uneven(random), { turn: random() * 6 });
  // Loose crystals: hardly any near the melting point, a dry rustle in the cold.
  for (let i = 0; i < 120 + 260 * cold; i++) ping(x, when() * RATE, between(2200, 5000 + 5500 * cold, random), between(0.001, 0.004, random), (0.02 + 0.035 * cold) * uneven(random));
  if (cold > 0.4) {
    for (const [middle, long] of [[press, 0.07 * wide], [push, 0.075 * wide]] as const) {
      if (random() < 0.25) continue;
      let t = middle - long / 2;
      let beat = between(150, 230, random) * (1 + 0.5 * cold);
      while (t < middle + long / 2) {
        const size = hump(t, middle, long / 3) * (cold - 0.4) * 0.8;
        ping(x, t * RATE, between(1120, 1330, random), 0.007, size, { turn: 0 });
        ping(x, t * RATE, between(2300, 2700, random), 0.004, size * 0.35);
        t += (1 + (random() - 0.5) * 0.14) / beat;
        beat *= 1.012;
      }
    }
  }
  if (temperature > -10) crunch(x, temperature, run, random);
  return ended(filter(x, "high", 70));
}

/**
 * Damp snow does not squeak. It packs: a dense, soft crunch that starts at once and gets lower while the foot presses,
 * then a small wet sound as the sole comes off. No measurement of it was found; the numbers are a guess.
 */
function crunch(x: Float32Array, temperature: number, run: boolean, random: Random): void {
  const size = Math.min((10 + temperature) / 6, 1);
  // The closer to melting, the duller.
  const top = 2900 + 320 * Math.min(-temperature, 4);
  const parts = run ? [[0.008, 0.12, 1], [0.1, 0.08, 0.5]] as const : [[0.01, 0.21, 1], [0.225, 0.14, between(0.4, 0.7, random)]] as const;
  for (const [start, long, share] of parts) {
    // Layer after layer gives way, most of them early. The deeper ones are damped by the snow above.
    for (let layer = 0; layer < 18; layer++) {
      const s = layer === 0 ? 0 : random() ** 1.4;
      const strong = 0.15 * size * share * (1 - s) ** 0.35 * (layer === 0 ? 0.7 : between(0.5, 1.5, random));
      for (let i = 0; i < 26; i++) {
        const at = start + long * s - Math.log(1 - random() * 0.98) * 0.009;
        ping(x, at * RATE, between(420, top * (850 / top) ** s, random), between(0.002, 0.008, random), strong * uneven(random), { turn: random() * 6 });
      }
    }
  }
  const off = run ? 0.2 : 0.395;
  for (let i = 0; i < 14; i++) ping(x, (off + 0.035 * random()) * RATE, between(700, 2400, random), between(0.006, 0.014, random), 0.05 * size * uneven(random), { bend: 0.4 });
}

/** No sound may stop with a jump. */
function ended(x: Float32Array): Float32Array {
  const last = Math.round(0.03 * RATE);
  for (let i = 0; i < last; i++) x[x.length - 1 - i]! *= i / last;
  return x;
}
