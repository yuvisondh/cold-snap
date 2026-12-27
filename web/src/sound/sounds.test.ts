import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { BREEZE } from "./air";
import { BANDS, fft, filter, hiss, LEVEL, loudest, loudness, RATE } from "./dsp";
import { SPEECH } from "./life";
import { seeded } from "../world/random";
import { bands, centre, click, events, peak, rests, tones, truePeak, unrest } from "./measure.testkit";
import { cook, loops as endless, RECIPES, recorded } from "./recipes";
import { open } from "./recorded";

const file = readFileSync(new URL("./recorded.bin", import.meta.url));
const cuts = open(new Int8Array(file));
const cooked = new Map<string, Float32Array[]>();
/** "breathin*" is a breath with the recordings in it, "breathin" one without. */
const make = (name: string) => cooked.get(name) ?? (cooked.set(name, name.endsWith("*") ? cook(name.slice(0, -1), cuts) : cook(name)), cooked.get(name)!);
const recipe = (name: string) => RECIPES[name.split(/[@+*]/)[0]!]!;
const loops = (name: string) => endless(name.replace("*", ""));
/** Average third-octave levels over all variants, 0 dB at the strongest band. */
const shape = (name: string) => {
  const all = make(name).map((x) => bands(x, RATE));
  const mean = BANDS.map((_, i) => 10 * Math.log10(all.reduce((sum, b) => sum + 10 ** (b[i]! / 10), 0) / all.length));
  const most = Math.max(...mean);
  return (low: number, high = low * 1.01) => Math.max(...mean.filter((_, i) => BANDS[i]! > low * 0.88 && BANDS[i]! < high * 1.13)) - most;
};
/** Pitch of a whistle, from its zero crossings. */
const pitch = (x: Float32Array, from: number, to: number) => {
  let count = 0;
  for (let i = Math.round(from * RATE); i < to * RATE; i++) if (x[i]! <= 0 && x[i + 1]! > 0) count++;
  return count / (to - from);
};

const names = Object.keys(RECIPES).flatMap((name) => (name === "snow" ? ["snow@-1", "snow@-13", "snow@-28", "snow@-13+"] : name === "concrete" ? [name, `${name}+`] : recorded(name) ? [name, `${name}*`] : [name]));

test.each(names)("%s: sound numbers, equal loudness, room for its peaks", (name) => {
  for (const x of make(name)) {
    expect(x.every(Number.isFinite)).toBe(true);
    expect((loops(name) ? loudness : loudest)(x)).toBeCloseTo(LEVEL, 1);
    // Rain on a hood and drips are made of peaks. The scene plays them softly.
    expect(20 * Math.log10(peak(x))).toBeLessThan(6);
    expect(Math.abs(x.reduce((sum, v) => sum + v, 0) / x.length)).toBeLessThan(0.002);
  }
});

test.each(names.filter(loops))("%s: the end of the loop runs into its start", (name) => {
  for (const x of make(name)) expect(click(x)).toBeLessThan(5);
});

test("a cut in a loop would be found", () => {
  const x = make("wind")[0]!.slice(0, 100_001);
  expect(click(x)).toBeGreaterThan(10);
});

test.each(names.filter((n) => !loops(n)))("%s: starts and stops without a click", (name) => {
  for (const x of make(name)) {
    const most = peak(x);
    expect(Math.abs(x[0]!)).toBeLessThan(0.02 * most);
    expect(peak(x.slice(-160))).toBeLessThan(0.01 * most);
  }
});

test.each(names.filter((n) => (recipe(n).variants ?? 1) > 1))("%s: no two are alike", (name) => {
  const [a, b] = make(name) as [Float32Array, Float32Array];
  let [dot, one, two] = [0, 0, 0];
  for (let i = 0; i < Math.min(a.length, b.length); i++) dot += a[i]! * b[i]!, one += a[i]! ** 2, two += b[i]! ** 2;
  expect(Math.abs(dot) / Math.sqrt(one * two)).toBeLessThan(0.75);
});

test("snow gets higher and drier with cold", () => {
  const middle = [-1, -4, -12, -16, -24].map((t) => make(`snow@${t}`).reduce((sum, x) => sum + centre(x, RATE), 0) / 7) as [number, number, number, number, number];
  expect(Math.max(middle[0], middle[1])).toBeLessThan(middle[3]);
  expect(middle[3]).toBeGreaterThan(middle[2] * 1.03);
  expect(middle[4]).toBeGreaterThan(middle[3] * 1.03);
});

test("cold snow has the two measured peaks, and the upper one goes near 0 °C", () => {
  const cold = shape("snow@-16");
  // 250 to 400 Hz and 1000 to 1600 Hz stand above what lies between and beyond them.
  expect(cold(250, 400)).toBeGreaterThan(cold(630) + 4);
  expect(cold(1000, 1600)).toBeGreaterThan(cold(630) + 4);
  expect(cold(1000, 1600)).toBeGreaterThan(cold(4000) + 4);
  // What is left there is an even crunch, not a peak.
  const mild = shape("snow@-1");
  expect(mild(1000, 1600) - Math.max(mild(630), mild(2500))).toBeLessThan(3);
});

test.each(["snow@0", "snow@-4"])("%s: a soft crunch that gets lower while the foot presses, not a thud", (name) => {
  const mean = (of: (x: Float32Array) => number) => make(name).reduce((sum, x) => sum + of(x), 0) / make(name).length;
  const share = (from: number) => mean((x) => {
    const power = bands(x, RATE).map((db) => 10 ** (db / 10));
    return power.reduce((sum, p, i) => sum + (BANDS[i]! >= from ? p : 0), 0) / power.reduce((sum, p) => sum + p, 0);
  });
  expect(share(1000)).toBeGreaterThan(0.3);
  expect(share(5000)).toBeLessThan(0.1);
  const part = (from: number, to: number) => mean((x) => centre(x.slice(from * RATE, to * RATE), RATE));
  expect(part(0, 0.07)).toBeGreaterThan(1.25 * part(0.13, 0.21));
});

test.each([["dooropen", 3], ["doorshut", 4], ["glideshut", 4]])("%s: a row of separate events, not one band of noise", (name, count) => {
  for (const x of make(name)) expect(events(x, RATE).length).toBeGreaterThanOrEqual(count);
});

test("a door that shuts is loudest when its leaves meet, and locks after that", () => {
  for (const x of make("doorshut")) {
    const all = events(x, RATE);
    const parts = [0, 0.4, 0.8, 1.2].map((t) => loudest(x.slice(t * RATE, (t + 0.4) * RATE)));
    expect(loudest(x.slice(1.5 * RATE, 1.75 * RATE))).toBeGreaterThan(Math.max(...parts.slice(0, 3)) + 4);
    expect(all.some((t) => t > 1.7 && t < 1.95)).toBe(true);
  }
});

test("a murmur: nobody in it can be followed", () => {
  const [x] = make("voices") as [Float32Array];
  const plain = hiss(2 ** 18, SPEECH, seeded(3));
  expect(tones(x, RATE)).toBeLessThan(tones(plain, RATE) + 1.5);
  expect(unrest(x, RATE)).toBeLessThan(1.5);
});

test("a breath is one breath: short in, longer out, with a rest after it", () => {
  const long = (name: string) => make(name).reduce((sum, x) => sum + x.length / RATE, 0) / make(name).length;
  expect(long("breathout")).toBeGreaterThan(1.4 * long("breathin"));
  for (const name of ["breathin", "breathout"]) for (const x of make(name)) expect(events(x, RATE).length).toBeLessThanOrEqual(2);
});

test("a shiver is two or three uneven catches, never a steady beat", () => {
  const gaps: number[] = [];
  for (const x of make("shiver")) {
    const all = events(x, RATE);
    expect(all.length).toBeGreaterThanOrEqual(2);
    expect(all.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < all.length; i++) gaps.push(all[i]! - all[i - 1]!);
    expect(rests(x, RATE)).toBeGreaterThan(0.25);
  }
  const mean = gaps.reduce((sum, v) => sum + v, 0) / gaps.length;
  expect(Math.sqrt(gaps.reduce((sum, v) => sum + (v - mean) ** 2, 0) / gaps.length) / mean).toBeGreaterThan(0.2);
});

test.each(["concrete", "asphalt", "grass", "drygrass", "gravel", "deck", "tile", "ice", "wet", "slush", "snow@-1", "snow@-13", "gong", "chime", "dooropen", "doorshut", "glide", "glideshut", "tick"])("%s: a phone or laptop without bass still plays it", (name) => {
  const loss = make(name).map((x) => LEVEL - loudest(filter(filter(Float32Array.from(x), "high", 300), "high", 300)));
  expect(loss.reduce((sum, v) => sum + v, 0) / loss.length).toBeLessThan(6);
});

test("grounds differ: grass is soft and high, concrete knocks, gravel is bright", () => {
  const share = (name: string) => shape(name)(100, 250) - shape(name)(2000, 6000);
  expect(share("concrete")).toBeGreaterThan(share("gravel") + 6);
  expect(centre(make("gravel")[0]!, RATE)).toBeGreaterThan(1.5 * centre(make("concrete")[0]!, RATE));
  expect(centre(make("drygrass")[0]!, RATE)).toBeGreaterThan(centre(make("grass")[0]!, RATE));
});

test("leaves are strongest around 3.2 kHz, twigs and needles around 0.2 U / d", () => {
  const leaves = shape("leaves");
  expect(leaves(2500, 4000)).toBe(0);
  expect(leaves(500)).toBeLessThan(-3);
  const boughs = shape("boughs");
  expect(BREEZE).toBe(5);
  expect(boughs(250, 315)).toBeGreaterThan(-3);
  expect(boughs(1000)).toBeGreaterThan(boughs(3150) + 1.5);
});

test("far traffic is a dull roar, a near tyre peaks at 1 kHz, water adds 8 dB of hiss", () => {
  const [far, near, wet] = [shape("traffic"), shape("tyres"), shape("wettyres")];
  expect(near(1000)).toBeGreaterThan(-1);
  expect(near(4000) - far(4000)).toBeGreaterThan(8);
  expect(wet(3150, 5000) - wet(500) - (near(3150, 5000) - near(500))).toBeGreaterThan(7);
});

test("voices have the average spectrum of speech", () => {
  const said = shape("voices");
  const most = SPEECH(450);
  for (const hz of [160, 250, 500, 1000, 2000, 4000]) expect(Math.abs(said(hz) - (SPEECH(hz) - most))).toBeLessThan(3);
});

test("fee-bee: the first note ends 1.13 times above the second", () => {
  for (const x of make("feebee")) expect(pitch(x, 0.36, 0.41) / pitch(x, 0.6, 0.7)).toBeCloseTo(1.13, 1);
});

test("a first walk is ready soon after the first tap", () => {
  // Measured in transforms of half a million samples, 50 ms each on an M2, so that a busy computer does not matter.
  const time = (work: () => void) => {
    const start = performance.now();
    work();
    return performance.now() - start;
  };
  const one = () => time(() => fft(new Float64Array(2 ** 19).fill(1), new Float64Array(2 ** 19)));
  const before = one();
  const all = time(() => { for (const name of ["wind", "traffic", "leaves", "concrete", "grass", "robin", "voices"]) cook(name); });
  expect(all / ((before + one()) / 2)).toBeLessThan(60);
  expect(truePeak(make("tick")[0]!)).toBeLessThan(0);
});

test("the recordings: small, whole, and a real one under each breath, door and murmur", () => {
  expect(file.length).toBeLessThanOrEqual(150_000);
  expect(Object.values(cuts).flat().every((x) => x.length > 0.1 * RATE && peak(x) > 0.5)).toBe(true);
  for (const name of names.filter((n) => n.endsWith("*"))) {
    const [x, plain] = [make(name)[0]!, make(name.slice(0, -1))[0]!];
    expect(x.length).toBe(plain.length);
    expect(x.some((v, i) => Math.abs(v - plain[i]!) > 0.01)).toBe(true);
  }
});
