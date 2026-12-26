import { expect, test } from "vitest";
import type { Weather } from "../contracts";
import { seeded } from "../world/random";
import { typicalWeather } from "./climate";
import { approach, evolve, gust, snowCover, type Ground } from "./state";

const base = typicalWeather(Date.parse("2026-12-25T12:00-06:00"));
const make = (change: Partial<Weather>): Weather => ({ ...base, ...change });
const run = (ground: Ground, weather: Weather, hours: number, step = 0.25) => {
  for (let h = 0; h < hours; h += step) ground = evolve(ground, weather, step);
  return ground;
};

test("a day of steady snow piles up and stays", () => {
  const after = run({ snowDepth: 0, wetness: 0 }, make({ temperature: -10, precipitation: "snow", intensity: 0.3 }), 24);
  expect(after.snowDepth).toBeGreaterThan(0.15), expect(after.snowDepth).toBeLessThan(0.19);
  expect(run(after, make({ temperature: -10 }), 24).snowDepth).toBeGreaterThan(0.14);
});

test("a chinook melts snow, leaves puddles, then the ground dries", () => {
  const chinook = make({ temperature: 8, windSpeed: 12, windFrom: 250 });
  const soon = run({ snowDepth: 0.1, wetness: 0 }, chinook, 4);
  expect(soon.snowDepth).toBeLessThan(0.06), expect(soon.snowDepth).toBeGreaterThan(0), expect(soon.wetness).toBeGreaterThan(0.5);
  const later = run(soon, chinook, 12);
  expect(later.snowDepth).toBe(0), expect(later.wetness).toBeLessThan(0.1);
});

test("rain soaks the ground within the hour and it dries in a summer afternoon", () => {
  const wet = run({ snowDepth: 0, wetness: 0 }, make({ temperature: 14, precipitation: "rain", intensity: 0.6 }), 1);
  expect(wet.wetness).toBeGreaterThan(0.8);
  expect(run(wet, make({ temperature: 20, windSpeed: 4 }), 5).wetness).toBeLessThan(0.05);
});

test("the ground ends the same whether the clock steps slowly or fast", () => {
  const snow = make({ temperature: -6, precipitation: "snow", intensity: 0.5 });
  const [slow, fast] = [run({ snowDepth: 0, wetness: 0.4 }, snow, 6, 1 / 60), run({ snowDepth: 0, wetness: 0.4 }, snow, 6, 1)];
  expect(slow.snowDepth).toBeCloseTo(fast.snowDepth, 3), expect(slow.wetness).toBeCloseTo(fast.wetness, 3);
});

test("a simulated year of rough weather stays bounded and moves smoothly", () => {
  const random = seeded(7);
  let ground: Ground = { snowDepth: 0, wetness: 0 };
  let shown = base;
  let target = base;
  for (let minute = 0; minute < 365 * 24 * 60; minute += 5) {
    if (minute % 180 === 0) {
      const usual = typicalWeather(Date.parse("2026-01-01T00:00-06:00") + minute * 60_000);
      const temperature = usual.temperature + (random() - 0.5) * 30;
      const falls = random() < 0.2;
      target = {
        ...usual, temperature, windSpeed: random() * 20, windFrom: random() * 360, cloudCover: random(),
        precipitation: falls ? (temperature > 1 ? "rain" : "snow") : "none", intensity: falls ? random() : 0,
      };
    }
    ground = evolve(ground, target, 1 / 12);
    const next = approach(shown, { ...target, ...ground }, 0.02);
    const problems = [
      next.snowDepth < 0 || next.snowDepth > 1.5, next.wetness < 0 || next.wetness > 1, next.intensity < 0 || next.intensity > 1,
      next.windSpeed < 0 || next.windSpeed > 20, next.windFrom < 0 || next.windFrom >= 360, next.cloudCover < 0 || next.cloudCover > 1,
      Math.abs(next.temperature - shown.temperature) > 1.5, Math.abs(next.snowDepth - shown.snowDepth) > 0.02,
      Math.abs(next.wetness - shown.wetness) > 0.03, Math.abs(next.intensity - shown.intensity) > 0.09,
      next.precipitation !== shown.precipitation && shown.intensity > 0.02,
      !Object.values(next).every((v) => typeof v === "string" || Number.isFinite(v)),
    ];
    if (problems.includes(true)) throw new Error(`minute ${minute}, rule ${problems.indexOf(true)}: ${JSON.stringify([shown, next])}`);
    shown = next;
  }
});

test("a wish is reached in about 4 seconds, also from rain to snow", () => {
  const wish = make({ temperature: -15, precipitation: "snow", intensity: 1, snowDepth: 0.2, windFrom: 10 });
  let shown = make({ temperature: 10, precipitation: "rain", intensity: 0.8, wetness: 1, windFrom: 350 });
  for (let t = 0; t < 4.5; t += 1 / 60) shown = approach(shown, wish, 1 - Math.exp(-1.3 / 60));
  expect(shown.precipitation).toBe("snow"), expect(shown.intensity).toBeGreaterThan(0.95);
  expect(shown.temperature).toBeLessThan(-14.8), expect(shown.snowDepth).toBeGreaterThan(0.19), expect(shown.wetness).toBeLessThan(0.01);
  expect(Math.abs(shown.windFrom - 10)).toBeLessThan(1);
});

test("a full step arrives exactly, for repeatable pictures", () => {
  const wish = make({ temperature: 9, feelsLike: 7, precipitation: "rain", intensity: 0.6, wetness: 1 });
  const once = approach(approach(make({ precipitation: "snow", intensity: 1 }), wish, 1), wish, 1);
  for (const [key, value] of Object.entries(wish)) {
    const got = once[key as keyof Weather];
    if (typeof value === "number") expect(got).toBeCloseTo(value, 9);
    else expect(got).toBe(value);
  }
});

test("snow cover is patchy in a thaw and full in the cold", () => {
  expect(snowCover(0, -5)).toBe(0);
  expect(snowCover(0.05, -10)).toBeGreaterThan(0.95);
  expect(snowCover(0.06, 5)).toBeGreaterThan(0.5), expect(snowCover(0.06, 5)).toBeLessThan(0.75);
});

test("gusts stay near the forecast and average out to the mean wind", () => {
  let sum = 0;
  for (let i = 0; i < 20000; i++) {
    const { factor, turn } = gust(i / 10, 1.6);
    if (factor < 0.6 || factor > 1.65 || Math.abs(turn) > 0.3) throw new Error(`${i}: ${factor} ${turn}`);
    sum += factor;
  }
  expect(sum / 20000).toBeGreaterThan(0.95), expect(sum / 20000).toBeLessThan(1.1);
});
