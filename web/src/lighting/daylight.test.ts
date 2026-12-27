import { expect, test } from "vitest";
import type { Weather } from "../contracts";
import { Sky } from "./daylight";

const seasons = ["2026-12-21", "2026-03-20", "2026-06-21", "2026-09-22"];
const weathers = [
  { cloudCover: 0.1, snowDepth: 0 },
  { cloudCover: 0.6, snowDepth: 0.2 },
  { cloudCover: 1, snowDepth: 0 },
  { cloudCover: 1, snowDepth: 0.3 },
] as Weather[];

test("light is finite and never black at any hour, season or weather", () => {
  const sky = new Sky();
  for (const day of seasons) {
    for (let hour = 0; hour < 24; hour += 1.5) {
      for (const weather of weathers) {
        const light = sky.at(Date.parse(`${day}T00:00:00-07:00`) + hour * 3_600_000, weather);
        const colours = [light.sunColour, light.skyLight, light.groundLight, light.haze, light.cloudShade, light.lowCloudSun, light.highCloudSun, [light.exposure, light.opening]];
        for (const value of colours.flat()) expect(Number.isFinite(value) && value >= 0).toBe(true);
        for (const table of [sky.air, sky.dust]) expect(table.every((value) => Number.isFinite(value) && value >= 0)).toBe(true);
        // Open ground of middle brightness must show as more than black and less than white on screen.
        const ground = ((light.skyLight[1] + light.sunColour[1] * Math.max(light.source.direction[1], 0)) / Math.PI) * 0.2 * light.exposure;
        expect(ground).toBeGreaterThan(0.004);
        expect(ground).toBeLessThan(0.6);
      }
    }
  }
}, 60_000);

test("closed cloud takes the colour out of a sunset", () => {
  const sky = new Sky();
  const time = Date.parse("2026-12-21T16:40:00-07:00");
  const redness = (cloudCover: number) => {
    sky.at(time, { cloudCover, snowDepth: 0.1 } as Weather);
    const west = 45 * 4;
    return sky.air[west]! / sky.air[west + 2]!;
  };
  expect(redness(0)).toBeGreaterThan(2);
  expect(redness(1)).toBeLessThan(1.35);
});

test("shade is opened up in strong summer sun and left alone otherwise", () => {
  const sky = new Sky();
  const at = (time: string, cloudCover: number, snowDepth: number) => {
    const { skyLight, sunColour, source, fill } = sky.at(Date.parse(time), { cloudCover, snowDepth } as Weather);
    return { fill, contrast: 1 + (sunColour[1] * source.direction[1]) / (skyLight[1] * fill) };
  };
  for (const cover of [0, 0.15, 0.4]) expect(at("2026-07-15T15:00:00-06:00", cover, 0).contrast).toBeLessThan(4.5);
  expect(at("2026-07-15T15:00:00-06:00", 1, 0).fill).toBe(1);
  expect(at("2026-07-15T23:30:00-06:00", 0, 0).fill).toBe(1);
  for (const cover of [0.1, 0.5, 1]) expect(at("2026-01-14T10:52:00-07:00", cover, 0.2).fill).toBeLessThan(1.05);
});
