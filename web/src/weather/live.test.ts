import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { typicalWeather } from "./climate";
import { combine, fromAirport, fromDayForecast, fromOpenMeteo, readNow, weatherOfTheDay } from "./live";

const NOW = Date.parse("2026-12-25T18:10:00Z");
const hours = Array.from({ length: 49 }, (_, i) => Math.floor(NOW / 3600_000) * 3600 + (i - 48) * 3600);
const all = (value: number) => hours.map(() => value);
const model = (current: object = {}, hourly: object = {}) => ({
  current: {
    time: NOW / 1000 - 600, interval: 900, temperature_2m: -3.5, relative_humidity_2m: 47, rain: 0, showers: 0, snowfall: 0, weather_code: 1,
    cloud_cover: 38, wind_speed_10m: 6.4, wind_direction_10m: 282, wind_gusts_10m: 9.6, snow_depth: 0.13, ...current,
  },
  hourly: {
    time: hours, temperature_2m: all(-5), relative_humidity_2m: all(50), rain: all(0), showers: all(0), snowfall: all(0),
    cloud_cover: all(40), wind_speed_10m: all(4), wind_direction_10m: all(290), snow_depth: all(0.13), ...hourly,
  },
});
const airport = (condition: string, temperature: unknown = -2.2, timestamp = "2026-12-25T18:00:00Z") => ({
  properties: { currentConditions: {
    timestamp: { en: timestamp }, temperature: { value: { en: temperature } }, relativeHumidity: { value: { en: 48 } },
    wind: { speed: { value: { en: 18 } }, bearing: { value: { en: 270 } } }, condition: { en: condition },
  } },
});
const bothSay = (a: unknown, b: unknown) => async (url: string) => (url.includes("open-meteo") ? a : b);

function fakeStorage(): Map<string, string> {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  return data;
}
beforeEach(() => void fakeStorage());
afterEach(() => vi.unstubAllGlobals());

test("reads a real Open-Meteo reply", () => {
  const report = fromOpenMeteo(model())!;
  expect(report.weather).toMatchObject({ temperature: -3.5, windSpeed: 6.4, windFrom: 282, cloudCover: 0.38, precipitation: "none", snowDepth: 0.13 });
  expect(report.weather.feelsLike).toBeLessThan(-8), expect(report.gustiness).toBeCloseTo(1.5);
});

test("turns 15 minute totals into intensity", () => {
  expect(fromOpenMeteo(model({ snowfall: 0.3125 }))!.weather).toMatchObject({ precipitation: "snow", intensity: 0.5 });
  expect(fromOpenMeteo(model({ rain: 1, showers: 1 }))!.weather).toMatchObject({ precipitation: "rain", intensity: 1 });
  expect(fromOpenMeteo(model({ weather_code: 71 }))!.weather).toMatchObject({ precipitation: "snow", intensity: 0.05 });
});

test("a warm night leaves puddles today", () => {
  expect(fromOpenMeteo(model({}, { temperature_2m: all(6), wind_speed_10m: all(8) }))!.weather.wetness).toBeGreaterThan(0.15);
  expect(fromOpenMeteo(model())!.weather.wetness).toBe(0);
});

test("the airport corrects a model that is far off or misses snow", async () => {
  const cold = await readNow(bothSay(model(), airport("Light Snow", -14)), NOW);
  expect(cold.weather).toMatchObject({ temperature: -14, windSpeed: 5, precipitation: "snow", intensity: 0.12, snowDepth: 0.13 });
  const close = await readNow(bothSay(model(), airport("Partly Cloudy")), NOW);
  expect(close.weather.temperature).toBe(-3.5), expect(close.source).toContain("Environment Canada");
  expect(combine(fromOpenMeteo(model()), fromAirport(airport("Snow", -14, "2026-12-24T18:00:00Z")), NOW)!.weather.temperature).toBe(-3.5);
});

test("each service alone is enough", async () => {
  expect((await readNow(bothSay({}, airport("Overcast"))  , NOW)).weather).toMatchObject({ temperature: -2.2, cloudCover: 1 });
  expect((await readNow(bothSay(model(), null), NOW)).source).toBe("Open-Meteo");
});

test("bad, empty and failing replies give a complete, believable report", async () => {
  const bad = [
    null, undefined, "", "<html>", 42, [], {}, { current: null }, { current: { time: "x" } }, { hourly: { time: 5 } },
    model({ temperature_2m: null }), model({ temperature_2m: "warm" }), model({ temperature_2m: 900 }), model({ time: 12 }),
    model({ wind_speed_10m: -4, cloud_cover: NaN, snow_depth: 1e9, wind_direction_10m: null, rain: "3" }),
    { properties: {} }, airport("", null), airport("Snow", -5, "yesterday"), model({}, { temperature_2m: null, time: [null, "a", {}] }),
  ];
  for (const a of bad) for (const b of bad) {
    const report = await readNow(bothSay(a, b), NOW);
    for (const [key, usual] of Object.entries(typicalWeather(NOW))) {
      const value = report.weather[key as keyof typeof report.weather];
      if (typeof value !== typeof usual || (typeof value === "number" && !Number.isFinite(value))) throw new Error(`${key}: ${value}`);
    }
    expect(report.weather.snowDepth).toBeLessThanOrEqual(3);
  }
  fakeStorage();
  const failed = await readNow(() => Promise.reject(new Error("offline")), NOW);
  expect(failed.state).toBe("typical");
});

test("offline shows the last good answer with its own time, until it is too old", async () => {
  const good = await readNow(bothSay(model(), null), NOW);
  const offline = () => Promise.reject(new Error("offline"));
  expect(await readNow(offline, NOW + 3600_000)).toEqual({ ...good, state: "saved" });
  expect((await readNow(offline, NOW + 24 * 3600_000)).state).toBe("typical");
});

test("broken or full storage never matters", async () => {
  fakeStorage().set("cold-snap:weather", '{"at":1,"weather":{"temperature":"x"}}');
  expect((await readNow(() => Promise.reject(new Error()), NOW)).state).toBe("typical");
  vi.stubGlobal("localStorage", { getItem() { throw new Error("denied"); }, setItem() { throw new Error("full"); } });
  expect((await readNow(bothSay(model(), null), NOW)).state).toBe("live");
  vi.stubGlobal("localStorage", undefined);
  expect((await readNow(bothSay(model(), null), NOW)).state).toBe("live");
});

/** Eleven days of hourly forecasts ending on the Calgary date of 25 December. */
const dayReply = (change: Record<string, (hour: number) => unknown> = {}) => {
  const first = Date.parse("2026-12-15T00:00Z") / 1000;
  const fields: Record<string, (hour: number) => unknown> = {
    temperature_2m: () => -6.2, relative_humidity_2m: () => 60, rain: () => 0, showers: () => 0, snowfall: () => 0,
    cloud_cover: () => 34, wind_speed_10m: () => 5.3, wind_direction_10m: () => 296, ...change,
  };
  const list = Array.from({ length: 264 }, (_, i) => i);
  return { hourly: { time: list.map((i) => first + i * 3600), ...Object.fromEntries(Object.entries(fields).map(([k, f]) => [`${k}_previous_day1`, list.map(f)])) } };
};
const NOON = Date.parse("2026-12-25T12:00-06:00");

test("the day's race weather is rounded midday weather with the week's snow", () => {
  const report = fromDayForecast(dayReply({ snowfall: (i) => (i < 48 ? 0.25 : 0) }), NOON)!;
  expect(report.weather).toMatchObject({ temperature: -6, windSpeed: 5.5, windFrom: 300, cloudCover: 0.3, precipitation: "none" });
  expect(report.weather.snowDepth).toBeGreaterThan(0.06), expect(report.at).toBe(NOON);
  expect(fromDayForecast(dayReply({ snowfall: (i) => (i > 250 ? 0.5 : 0) }), NOON)!.weather).toMatchObject({ precipitation: "snow", intensity: 0.2 });
});

test("the whole Calgary day asks once and gets one answer; a failure is asked again", async () => {
  let asked: string[] = [];
  const get = async (url: string) => (asked.push(url), dayReply());
  const first = await weatherOfTheDay(Date.parse("2026-12-25T00:00:30-06:00"), get);
  expect(await weatherOfTheDay(Date.parse("2026-12-25T23:59:30-06:00"), get)).toEqual(first);
  expect(asked.length).toBe(1), expect(asked[0]).toContain("start_date=2026-12-15&end_date=2026-12-25");
  expect(first.state).toBe("live");

  asked = [];
  const tomorrow = Date.parse("2026-12-26T00:00:30-06:00");
  expect((await weatherOfTheDay(tomorrow, () => Promise.reject(new Error("offline")))).state).toBe("typical");
  await weatherOfTheDay(tomorrow, get);
  expect(asked.length).toBe(1);
});
