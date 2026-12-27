import { expect, test } from "vitest";
import { foliage, typicalWeather } from "./climate";
import { feelsLike } from "./feels";

const noon = (date: string) => Date.parse(`${date}T12:00-06:00`);

test("wind chill matches Environment Canada's published table", () => {
  for (const [t, kmh, expected] of [[-10, 20, -18], [-20, 30, -33], [-5, 10, -9], [0, 40, -7], [-30, 50, -49], [5, 25, 1]] as const) {
    expect(Math.round(feelsLike(t, kmh / 3.6))).toBe(expected);
  }
});

test("humidex is in the published range and calm mild air feels as it is", () => {
  expect(Math.round(feelsLike(30, 2, 0.5))).toBeGreaterThanOrEqual(35);
  expect(Math.round(feelsLike(30, 2, 0.5))).toBeLessThanOrEqual(37);
  expect(feelsLike(15, 8)).toBe(15);
  expect(feelsLike(-5, 0.5)).toBe(-5);
});

test("a typical year stays in Calgary's range and never jumps", () => {
  let last = typicalWeather(noon("2026-01-01"));
  for (let t = noon("2026-01-01"); t < noon("2028-01-02"); t += 3600_000) {
    const w = typicalWeather(t);
    if (w.temperature < -16 || w.temperature > 25 || Math.abs(w.temperature - last.temperature) > 3) throw new Error(`${new Date(t).toISOString()} ${w.temperature}`);
    last = w;
  }
});

test("the middle of each month has the published mean temperature", () => {
  // Another row of the same normals, so a slip in either table shows.
  [-7.09, -5.35, -1.57, 4.57, 9.72, 13.68, 16.51, 15.8, 10.97, 5.15, -2.41, -6.81].forEach((mean, month) => {
    const day = Date.parse("2026-01-01T00:00-06:00") + Math.floor(((month + 0.5) / 12) * 365) * 86400_000;
    expect(Math.abs((typicalWeather(day + 6 * 3600_000).temperature + typicalWeather(day + 16 * 3600_000).temperature) / 2 - mean)).toBeLessThan(0.15);
  });
});

test("coldest before dawn, warmest in the afternoon", () => {
  const at = (hour: string) => typicalWeather(Date.parse(`2026-07-15T${hour}:00-06:00`)).temperature;
  expect(at("06")).toBeLessThan(at("00")), expect(at("06")).toBeLessThan(at("09")), expect(at("16")).toBeGreaterThan(at("12"));
  expect(at("16")).toBeCloseTo(23, 0), expect(at("06")).toBeCloseTo(10, 0);
});

test("leaves follow Calgary's year", () => {
  for (const date of ["2026-11-02", "2026-12-25", "2027-02-10", "2027-04-28"]) expect(foliage(noon(date)).leaves).toBeLessThan(0.02);
  for (const date of ["2026-05-30", "2026-07-15", "2026-08-20"]) {
    expect(foliage(noon(date)).leaves).toBeGreaterThan(0.98), expect(foliage(noon(date)).autumn).toBeLessThan(0.02);
  }
  const gold = foliage(noon("2026-09-27"));
  expect(gold.autumn).toBeGreaterThan(0.95), expect(gold.leaves).toBeGreaterThan(0.9);
  expect(foliage(noon("2026-10-12")).leaves).toBeLessThan(0.6);
});

test("leaves never jump, also over New Year", () => {
  let last = foliage(noon("2026-01-01"));
  for (let t = noon("2026-01-01"); t < noon("2028-01-02"); t += 86400_000) {
    const now = foliage(t);
    expect(Math.abs(now.leaves - last.leaves)).toBeLessThan(0.08), expect(Math.abs(now.autumn - last.autumn)).toBeLessThan(0.08);
    last = now;
  }
});
