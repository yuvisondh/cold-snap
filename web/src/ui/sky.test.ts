import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sunAt } from "../lighting/sun";
import type { World } from "../world/world";
import { calgary } from "./format";
import { chosenWeather, isDark, pickWeather, turnLight } from "./sky";
import { now, outside, state } from "./state";

const at = (text: string) => Date.parse(`${text}-06:00`);
const world = (time: number) => ({ time, weather: { snowDepth: 0 }, weatherWish: null }) as unknown as World;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(at("2026-12-29T14:00")); });
afterEach(() => { pickWeather("now"); state.world = null; vi.useRealTimers(); });

test("it is dark when the sun is down, in winter far into the morning and in summer hardly at all", () => {
  const dark = (day: string, hours: string[]) => hours.map((hour) => isDark(at(`${day}T${hour}`)));
  // The sun comes up at 9:40 and goes down at 17:40.
  expect(dark("2027-01-05", ["07:30", "08:30", "10:00", "17:15", "18:30"])).toEqual([true, true, false, false, true]);
  // 5:40 and 21:45.
  expect(dark("2026-07-15", ["04:30", "06:00", "21:00", "23:00"])).toEqual([true, false, false, true]);
});

test("the campus and the button go by the same sun, all year round", () => {
  for (let day = 0; day < 365; day += 5) for (let hour = 0; hour < 24; hour += 0.5) {
    const time = at("2027-01-01T00:00") + (day * 24 + hour) * 3_600_000, { elevation } = sunAt(time);
    // At the edge itself half a degree is a matter of how the air bends the light.
    if (Math.abs(elevation + 2) > 0.7) expect(isDark(time), new Date(time).toISOString()).toBe(elevation < -2);
  }
});

test("whatever the hour and the season, one press changes the light and the second brings back what was there", () => {
  for (let month = 0; month < 12; month++) for (let hour = 0; hour < 24; hour++) {
    const time = at(`2027-${String(month + 1).padStart(2, "0")}-15T${String(hour).padStart(2, "0")}:10`), dark = isDark(time);
    // The real hour, and one that somebody has chosen themselves.
    for (const real of [time, at("2027-03-03T12:00")]) {
      vi.setSystemTime(real);
      pickWeather("now");
      state.world = world(time);
      turnLight();
      expect(isDark(now()), `${month} ${hour}`).toBe(!dark);
      // Surely dark or light, not at the edge, so that it stays so while somebody looks round.
      expect(Math.abs(sunAt(now()).elevation + 2), `${month} ${hour}`).toBeGreaterThan(5);
      turnLight();
      expect(now(), `${month} ${hour}`).toBe(time);
    }
  }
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
