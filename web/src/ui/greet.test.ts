import { existsSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { Weather } from "../contracts";
import { greeting, still } from "./greet";
import { entrance } from "./pictures";
import { fakePage, look } from "./page.testkit";

beforeAll(fakePage);

const JAN = Date.parse("2027-01-15T19:00Z"), JULY = Date.parse("2026-07-15T19:00Z"), OCTOBER = Date.parse("2026-10-10T19:00Z");
const sky = (snowDepth: number, precipitation: Weather["precipitation"] = "none") => ({ snowDepth, precipitation, temperature: 5, feelsLike: 5 }) as Weather;

test("the first picture has the snow, the season and the light that are outside", () => {
  expect(still(null, false, JAN, false)).toBe("/start/snow-day-laptop.webp");
  expect(still(null, true, JULY, true)).toBe("/start/july-night-phone.webp");
  expect(still(sky(0.2), false, OCTOBER, false)).toContain("snow-day");
  expect(still(sky(0), false, JAN, false)).toContain("october-day");
  expect(still(sky(0, "rain"), false, JULY, false)).toContain("october");
});

test("every picture it may ask for is there", () => {
  for (const weather of [sky(0.2), sky(0), sky(0, "rain")]) for (const dark of [true, false]) for (const time of [JAN, JULY, OCTOBER]) for (const upright of [true, false]) {
    const url = still(weather, dark, time, upright);
    expect(existsSync(new URL(`../../public${url}`, import.meta.url)), url).toBe(true);
  }
});

test("both ways in have a picture for summer and for snow", () => {
  for (const way of ["explore", "ranked"] as const) for (const when of ["july", "snow"] as const) expect(existsSync(new URL(`../../public${entrance(way, when)}`, import.meta.url)), `${way} ${when}`).toBe(true);
});

test("the first page says what it is and offers two ways in", () => {
  const { name, choices } = greeting({ explore: () => {}, ranked: () => {} });
  expect(look(name).words.join(" ")).toBe("Unofficial student project Cold Snap");
  expect(look(choices).controls).toBe(2);
  expect(look(choices).words.length).toBeLessThanOrEqual(12);
});
