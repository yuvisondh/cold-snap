import { expect, test } from "vitest";
import { Atmosphere, SKY_COLS, SKY_ROWS } from "./atmosphere";
import { moonAt, sunAt } from "./sun";

/** Highest sun of a local day, checked every minute. */
function noon(day: string) {
  const start = Date.parse(`${day}T17:00Z`);
  return Array.from({ length: 240 }, (_, i) => sunAt(start + i * 60000)).reduce((a, b) => (b.elevation > a.elevation ? b : a));
}

test("solar noon stands at the right height over Calgary", () => {
  expect(noon("2026-12-21").elevation).toBeCloseTo(15.5, 0);
  expect(Math.abs(noon("2026-12-21").elevation - 15.5)).toBeLessThan(0.15);
  expect(Math.abs(noon("2026-03-20").elevation - 38.9)).toBeLessThan(0.3);
  expect(Math.abs(noon("2026-06-21").elevation - 62.4)).toBeLessThan(0.15);
});

test("the sun is due south at noon and world directions match the compass", () => {
  const { azimuth, direction } = noon("2026-03-20");
  expect(Math.abs(azimuth - 180)).toBeLessThan(0.5);
  expect(direction[2]).toBeGreaterThan(0.7);
  expect(sunAt(Date.parse("2026-06-21T14:00Z")).direction[0]).toBeGreaterThan(0.5);
});

test("the moon phase follows the calendar", () => {
  expect(moonAt(Date.parse("2026-12-24T01:28Z")).lit).toBeGreaterThan(0.99);
  expect(moonAt(Date.parse("2026-12-09T00:52Z")).lit).toBeLessThan(0.02);
});

test("low sun turns warm and the zenith stays blue", () => {
  const air = new Atmosphere();
  const [high, low] = [air.sunlight(60), air.sunlight(2)];
  expect(high[2] / high[0]).toBeGreaterThan(0.6);
  expect(low[2] / low[0]).toBeLessThan(0.15);
  expect(air.sunlight(-3)).toEqual([0, 0, 0]);
  const table = new Float32Array(SKY_COLS * SKY_ROWS * 4);
  air.addRow(SKY_ROWS - 1, sunAt(Date.parse("2026-12-21T19:30Z")).direction, 1, table, new Float32Array(table.length));
  const zenith = table.slice((SKY_ROWS - 1) * SKY_COLS * 4);
  expect(zenith[2]! / zenith[0]!).toBeGreaterThan(2);
});
