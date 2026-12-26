import { expect, test } from "vitest";
import type { Weather } from "../contracts";
import { thickness } from "./haze";

test("falling snow and rain hide things at the distances agreed with weather", () => {
  const calm = { cloudCover: 0, snowDepth: 0, windSpeed: 0, temperature: -5 };
  const sight = (precipitation: string, intensity: number) => 3.9 / (thickness({ ...calm, precipitation, intensity } as Weather).air - 0.00009);
  expect(sight("snow", 0.3) / 2500).toBeCloseTo(1, 1);
  expect(sight("snow", 0.6) / 700).toBeCloseTo(1, 0);
  expect(sight("snow", 1) / 250).toBeCloseTo(1, 1);
  expect(sight("rain", 1) / 3000).toBeCloseTo(1, 1);
  // The first flake must not make the air jump.
  expect(sight("snow", 0.01)).toBeGreaterThan(100_000);
});
