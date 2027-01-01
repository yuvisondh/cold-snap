import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Weather } from "../contracts";
import { sunAt } from "../lighting/sun";
import { shownLight } from "../world/world";
import { EVENINGS, lightOf, seasonOf } from "./evening";
import { OPENING } from "./greet";

const JAN = Date.parse("2027-01-15T19:00Z"), JULY = Date.parse("2026-07-15T19:00Z"), OCTOBER = Date.parse("2026-10-10T19:00Z"), HOUR = 3_600_000;
const sky = (snowDepth: number, precipitation: Weather["precipitation"] = "none"): Weather =>
  ({ snowDepth, precipitation, intensity: 0.8, temperature: -5, feelsLike: -9, windSpeed: 12, windFrom: 250, cloudCover: 1, wetness: 0.4 });
const TIERS = ["laptop", "phone"] as const, SEASONS = ["july", "october", "snow"] as const;

test("the season is the real one", () => {
  expect(seasonOf(null, JAN)).toBe("snow");
  expect(seasonOf(null, JULY)).toBe("july");
  expect(seasonOf(sky(0.2), OCTOBER)).toBe("snow");
  expect(seasonOf(sky(0), JAN)).toBe("october");
  expect(seasonOf(sky(0, "rain"), JULY)).toBe("july");
});

test("behind the first page the sun is low in the evening, where it really stands on that day", () => {
  for (const tier of TIERS) for (const season of SEASONS) {
    const { time } = EVENINGS[tier][season], sun = sunAt(time);
    expect(sun.elevation, `${tier} ${season}`).toBeGreaterThan(1);
    expect(sun.elevation, `${tier} ${season}`).toBeLessThan(11);
    expect(sun.azimuth, `${tier} ${season}`).toBeGreaterThan(180);
    // An hour later it is lower, so it is an evening and no morning.
    expect(sunAt(time + HOUR).elevation, `${tier} ${season}`).toBeLessThan(sun.elevation);
    expect(OPENING[tier].at).toHaveLength(3);
  }
});

test("the first page never takes the real hour or weather for its light, and the campus never keeps the evening", () => {
  for (const tier of TIERS) for (const season of SEASONS) {
    const evening = lightOf("start", tier, season)!, seen = new Set<string>();
    for (let hour = 0; hour < 24; hour++) for (const weather of [sky(0), sky(0.2, "snow"), sky(0, "rain")]) {
      const time = JAN + hour * HOUR, shown = shownLight({ time, weather, evening });
      seen.add(`${shown.time} ${shown.weather.cloudCover} ${shown.weather.precipitation} ${shown.weather.intensity}`);
      // What lies on the ground stays the real thing.
      expect(shown.weather.snowDepth).toBe(weather.snowDepth);
      expect(shownLight({ time, weather, evening: lightOf("world", tier, season) })).toEqual({ time, weather });
    }
    expect([...seen]).toEqual([`${evening.time} ${evening.cloudCover} none 0`]);
  }
});

test("sun, sky and clouds ask for the light that is shown, not for the real hour", () => {
  const text = readFileSync(new URL("../lighting/index.ts", import.meta.url), "utf8");
  expect(text).toContain("shownLight(world)");
  expect(text).not.toMatch(/world\.(time|weather)\b|\} = world;[^\n]*\n[^\n]*madeFor/);
});
