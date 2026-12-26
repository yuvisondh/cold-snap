import { add, between, filter, noise, ping, RATE, shaped, silence, type Random } from "./dsp";

/* The runner's own body, and the two sounds of the interface. */

/** Air drawn in through a scarf or let go. In deep cold the breath out shakes. */
export function breath(out: boolean, shiver: boolean, random: Random): Float32Array {
  const long = out ? 0.95 : 0.7;
  const x = noise(long * RATE, random);
  if (out) shaped(x, [0, 0], [0.09, 1], [0.4, 0.6], [long - 0.02, 0]);
  else shaped(x, [0, 0], [0.32, 0.9], [0.5, 1], [long - 0.02, 0]);
  if (shiver) {
    // Jaw and chest tremble about nine times a second.
    let phase = random() * 6;
    for (let i = 0; i < x.length; i++) {
      phase += (2 * Math.PI * (9 + 1.6 * Math.sin(i / 2900))) / RATE;
      x[i]! *= 0.55 + 0.45 * Math.sin(phase);
    }
  }
  const open = between(0.94, 1.07, random);
  const [low, high] = out ? [620, 1750] : [1250, 2900];
  const y = filter(Float32Array.from(x), "band", low * open, 1.1);
  add(y, filter(Float32Array.from(x), "band", high * open, 1.4), 0.7);
  return filter(filter(add(y, filter(x, "band", 4200, 1), 0.15), "high", 200), "low", 6500);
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
