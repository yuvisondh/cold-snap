import { add, between, filter, hump, noise, ping, RATE, shaped, silence, type Random } from "./dsp";
import { laid, longer } from "./recorded";

/* The runner's own body, and the two sounds of the interface. */

/**
 * One breath of somebody who runs. In: short and thin, through the teeth. Out: longer, falling, with a trace of voice at
 * the start. Breath noise falls with pitch and has weak peaks at about 500, 1700 and below 3000 Hz (Werner and others 2023).
 * A shiver stops the air two or three times, at uneven distances. `real` is one recorded breath, stretched to this length.
 */
export function breath(out: boolean, shiver: boolean, random: Random, real?: Float32Array): Float32Array {
  const long = out ? between(0.78, 0.98, random) : between(0.42, 0.52, random);
  const x = noise(long * RATE, random);
  const size = between(0.94, 1.07, random);
  if (out) {
    // The voice lets go of the air before it falls silent.
    let phase = 0;
    for (let i = 0; i < 0.36 * RATE; i++) {
      const s = i / (0.36 * RATE);
      phase = (phase + ((118 - 26 * s) * size * (1 + 0.05 * (random() - 0.5))) / RATE) % 1;
      x[i]! += 3.2 * (1 - s) ** 2 * (phase < 0.4 ? Math.sin((Math.PI * phase) / 0.4) - 0.25 : -0.25);
    }
  }
  // Air never flows evenly.
  let [flow, aim] = [1, 1];
  for (let i = 0; i < x.length; i++) {
    if (i % 1500 === 0) aim = between(0.72, 1.35, random);
    flow += (aim - flow) * 0.0012;
    x[i]! *= flow;
  }
  if (out) shaped(x, [0, 0], [between(0.05, 0.09, random), 1], [0.3, 0.42], [0.55, 0.14], [long - 0.01, 0]);
  else shaped(x, [0, 0], [0.16, 0.55], [long - 0.11, 1], [long - 0.01, 0]);
  const grain = real && longer(real, long, random);
  // A runner lets the air go; the person in the recording pants.
  if (grain && out) shaped(grain, [0, 1], [0.3, 0.6], [0.6, 0.22], [long - 0.01, 0]);
  if (shiver) {
    let t = between(0.1, 0.16, random);
    for (let i = random() < 0.5 ? 2 : 3; i > 0; i--) {
      const wide = between(0.028, 0.045, random);
      for (let k = Math.floor((t - 0.1) * RATE); k < (t + 0.1) * RATE && k < x.length; k++) if (k >= 0) {
        const size = 1 - 0.94 * hump(k / RATE, t, wide);
        x[k]! *= size;
        if (grain) grain[k]! *= size;
      }
      t += between(0.11, 0.26, random);
    }
  }
  const part = (hz: number, q: number, share: number) => [filter(Float32Array.from(x), "band", hz * size, q), share] as const;
  const y = silence(long);
  for (const [sound, share] of out ? [part(520, 1.2, 1), part(1450, 1.6, 0.55), part(2700, 1.6, 0.2)] : [part(540, 1.6, 0.25), part(1750, 1.5, 0.8), part(3100, 1.3, 0.5)]) add(y, sound, share);
  if (grain) laid(y, grain, 1.5);
  return shaped(filter(filter(y, "high", 180), "low", out ? 4200 : 6000), [0, 1], [long - 0.03, 1], [long - 0.004, 0]);
}

/** One heartbeat, felt in the ears: a low double knock. The upper part lets small speakers carry it. */
export function heart(): Float32Array {
  const x = silence(0.5);
  for (const [t, base, size] of [[0.005, 58, 1], [0.29, 72, 0.62]] as const) {
    ping(x, t * RATE, base, 0.17, size, { rise: 0.014, bend: -0.15 });
    ping(x, t * RATE, base * 2.1, 0.1, size * 0.55, { rise: 0.01, bend: -0.15 });
    ping(x, t * RATE, base * 3.4, 0.06, size * 0.28, { rise: 0.007 });
    ping(x, t * RATE, base * 5.7, 0.045, size * 0.16, { rise: 0.006 });
  }
  return shaped(x, [0, 1], [0.44, 1], [0.49, 0]);
}

/** A fingertip on wood, for each second of the countdown. */
export function tick(): Float32Array {
  const x = silence(0.14);
  ping(x, 20, 620, 0.075, 1, { rise: 0.0025 });
  ping(x, 20, 1490, 0.04, 0.22, { rise: 0.002 });
  return x;
}

/** Four soft, warm notes that open into one chord. */
export function finish(): Float32Array {
  const x = silence(2.6);
  [174.6, 261.6, 349.2, 440].forEach((hz, i) => {
    const at = (0.01 + i * 0.085) * RATE;
    for (const [k, size, long] of [[1, 1, 2.2], [2, 0.24, 1.3], [3, 0.08, 0.7], [4, 0.03, 0.4]] as const) ping(x, at, hz * k, long, (size * 0.8) / (1 + i * 0.12), { rise: 0.016 });
  });
  return shaped(x, [0, 1], [2.1, 1], [2.58, 0]);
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
