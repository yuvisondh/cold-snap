import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { typicalWeather } from "./climate";
import { combine, fromAirport, fromOpenMeteo, readNow } from "./live";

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
