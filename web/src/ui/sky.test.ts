import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { World } from "../world/world";
import { calgary } from "./format";
import { chosenWeather, isDark, pickWeather, turnLight } from "./sky";
import { now, outside, state } from "./state";

const at = (text: string) => Date.parse(`${text}-06:00`);
const world = (time: number) => ({ time, weather: { snowDepth: 0 }, weatherWish: null }) as unknown as World;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(at("2026-12-29T14:00")); });
afterEach(() => { pickWeather("now"); state.world = null; vi.useRealTimers(); });

test("dark comes early in winter and late in summer", () => {
  const hours = ["2027-01-15T07:00", "2027-01-15T12:00", "2027-01-15T18:30", "2026-07-15T06:00", "2026-07-15T20:00", "2026-07-15T23:00"];
  expect(hours.map((t) => isDark(at(t)))).toEqual([true, false, true, false, false, true]);
});

test("one press makes it night, the next brings the real hour back", () => {
  state.world = world(Date.now());
  turnLight();
  expect(isDark(now())).toBe(true);
  expect(calgary(now()).getUTCDate()).toBe(29);
  turnLight();
  expect(now()).toBe(Date.now());
});

test("in the evening the first press makes it day, and the second brings the evening back", () => {
  vi.setSystemTime(at("2026-12-29T21:00"));
  state.world = world(Date.now());
  turnLight();
  expect(isDark(now())).toBe(false);
  turnLight();
  expect(now()).toBe(Date.now());
});

test("night stays night when somebody then picks another weather, in its own season", () => {
  state.world = world(Date.now());
  turnLight();
  pickWeather("summer");
  expect(isDark(now())).toBe(true);
  expect(calgary(now()).getUTCMonth()).toBe(6);
  expect(outside()!.snowDepth).toBe(0);
  turnLight();
  expect([isDark(now()), calgary(now()).getUTCMonth()]).toEqual([false, 6]);
  pickWeather("now");
  expect([now(), chosenWeather(), state.world!.weatherWish]).toEqual([Date.now(), "now", null]);
});

test("weather and hour can be chosen before the 3D campus is there", () => {
  state.weather = { snowDepth: 0 } as never;
  pickWeather("blizzard");
  turnLight();
  expect(outside()!.snowDepth).toBeGreaterThan(0.2);
  expect(isDark(now())).toBe(true);
  // What index.ts hands to the campus when it comes.
  expect([state.wish, state.time]).toEqual([outside(), now()]);
  pickWeather("now");
  expect([state.wish, state.time, outside()]).toEqual([null, null, state.weather]);
});
