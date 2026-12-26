import { expect, test } from "vitest";
import type { Weather } from "../contracts";
import { JOG, speedFactor, SPRINT, warmthChange } from "./warmth";

/** Environment Canada's wind chill, as in the weather module; other days feel like the air temperature. */
const chill = (t: number, wind: number) => {
  const v = (wind * 3.6) ** 0.16;
  return t <= 10 && wind * 3.6 > 4.8 ? 13.12 + 0.6215 * t - 11.37 * v + 0.3965 * t * v : t;
};
const weather = (temperature: number, windSpeed = 0, precipitation: Weather["precipitation"] = "none", intensity = 0): Weather => ({
  temperature, feelsLike: chill(temperature, windSpeed), windSpeed, windFrom: 300, cloudCover: 0.5,
  precipitation, intensity, snowDepth: 0, wetness: 0,
});
/** Warmth left after `seconds` outside, from full. */
const left = (w: Weather, speed = JOG, seconds = 150) => {
  let warmth = 1;
  for (let i = 0; i < seconds * 5; i++) warmth = Math.max(0, Math.min(1, warmth + warmthChange(w, speed, false) / 5));
  return warmth;
};

test("cold with wind nearly freezes an all-outdoor run, mild cold does not", () => {
  const bitter = left(weather(-20, 5));
  expect(bitter).toBeGreaterThan(0.02);
  expect(bitter).toBeLessThan(0.2);
  expect(left(weather(-5, 2))).toBeGreaterThan(0.7);
  expect(left(weather(-30, 5))).toBe(0);
});

test("perfect weather costs nothing at a jog; heat and rain do", () => {
  expect(left(weather(10))).toBe(1);
  const hot = left(weather(30));
  expect(hot).toBeGreaterThan(0.2);
  expect(hot).toBeLessThan(0.6);
  expect(left(weather(11, 6, "rain", 0.6))).toBeLessThan(0.75);
});

test("colder, windier, wetter and hotter are each worse, never better", () => {
  const lefts = (list: Weather[]) => list.map((w) => left(w, JOG, 60));
  const falls = (values: number[]) => values.every((v, i) => i === 0 || v <= values[i - 1]! + 1e-9);
  expect(falls(lefts([5, 0, -10, -20, -30, -40].map((t) => weather(t, 3))))).toBe(true);
  expect(falls(lefts([0, 2, 5, 10, 15].map((v) => weather(-10, v))))).toBe(true);
  expect(falls(lefts([12, 18, 24, 30, 36].map((t) => weather(t))))).toBe(true);
  expect(falls(lefts([0, 0.3, 0.6, 1].map((i) => weather(8, 5, "rain", i))))).toBe(true);
});

test("sprinting always costs, going inside always helps, standing in the cold does not", () => {
  for (const w of [weather(-20, 5), weather(10), weather(32)]) {
    expect(warmthChange(w, SPRINT, false)).toBeLessThan(warmthChange(w, JOG, false) - 0.004);
    expect(warmthChange(w, SPRINT, true)).toBeGreaterThan(0);
  }
  expect(warmthChange(weather(-20, 5), 0, false)).toBeLessThan(warmthChange(weather(-20, 5), JOG, false));
  expect(warmthChange(weather(32), 0, false)).toBeGreaterThan(warmthChange(weather(32), JOG, false));
});

test("running out slows to a shuffle, never to a stop", () => {
  expect(speedFactor(1)).toBe(1);
  expect(speedFactor(0.25)).toBe(1);
  expect(speedFactor(0)).toBe(0.35);
  expect(speedFactor(0.1)).toBeGreaterThan(0.35);
  expect(speedFactor(0.1)).toBeLessThan(1);
});

/** Best time over `metres` when sprinting as much as the warmth allows. */
function bestTime(w: Weather, metres: number, indoorShare: number): number {
  let best = Infinity;
  for (let sprintUntil = 0; sprintUntil <= 1; sprintUntil += 0.05) {
    let warmth = 1, gone = 0, seconds = 0;
    while (gone < metres && seconds < 900) {
      // Outside first, then the corridors: the usual shape of a run from the station.
      const indoors = gone > metres * (1 - indoorShare);
      const speed = (indoors || warmth > sprintUntil ? SPRINT : JOG) * speedFactor(warmth);
      warmth = Math.max(0, Math.min(1, warmth + warmthChange(w, speed, indoors) / 5));
      gone += speed / 5;
      seconds += 0.2;
    }
    best = Math.min(best, seconds);
  }
  return best;
}

test("the weather decides the best route: outside when mild, inside when harsh, hot or cold", () => {
  const outside = (w: Weather) => bestTime(w, 750, 0);
  const inside = (w: Weather) => bestTime(w, 900, 0.8);
  expect(outside(weather(8))).toBeLessThan(inside(weather(8)));
  expect(inside(weather(-20, 5))).toBeLessThan(outside(weather(-20, 5)));
  expect(inside(weather(34))).toBeLessThan(outside(weather(34)));
});
