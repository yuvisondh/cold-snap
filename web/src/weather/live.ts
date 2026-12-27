import type { Weather } from "../contracts";
import { CALGARY_OFFSET, typicalWeather } from "./climate";
import { feelsLike } from "./feels";
import { evolve, FULL_RAIN_MM, FULL_SNOW_CM, type Ground } from "./state";

/*
 * Calgary's weather from two free public services that need no key:
 * Open-Meteo (CC BY 4.0) for everything, checked against the airport's own instruments
 * from Environment Canada (Open Government Licence). Plain logic: also runs in Node.
 */

export interface Report {
  weather: Weather;
  /** Who measured it, in words for people. */
  source: string;
  /** When it was true, Unix milliseconds. */
  at: number;
  state: "live" | "saved" | "typical";
  /** Gust speed over mean speed, 1 or more. */
  gustiness?: number;
  /** Relative humidity, 0 to 1. Decides whether mist forms. */
  humidity?: number;
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const CAMPUS = "latitude=51.078&longitude=-114.13&wind_speed_unit=ms&timeformat=unixtime";
const NOW_URL = `https://api.open-meteo.com/v1/forecast?${CAMPUS}&past_hours=48&forecast_hours=1` +
  "&current=temperature_2m,relative_humidity_2m,rain,showers,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,snow_depth" +
  "&hourly=temperature_2m,relative_humidity_2m,rain,showers,snowfall,cloud_cover,wind_speed_10m,wind_direction_10m,snow_depth";
const AIRPORT_URL = "https://api.weather.gc.ca/collections/citypageweather-realtime/items/ab-52?f=json";
const DAY_FIELDS = ["temperature_2m", "relative_humidity_2m", "rain", "showers", "snowfall", "cloud_cover", "wind_speed_10m", "wind_direction_10m"];
const REFRESH = 15 * 60_000;
const SAVED_FOR = 12 * HOUR;

type Fetch = (url: string) => Promise<unknown>;

const getJson: Fetch = async (url) => {
  const reply = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!reply.ok) throw new Error(`${reply.status} from ${new URL(url).host}`);
  return reply.json();
};

/** Reads a nested value without trusting anything on the way. */
const dig = (from: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((at, key) => (at as Record<string, unknown> | null | undefined)?.[key], from);

/** A number inside a believable range, or null. */
const number = (value: unknown, min: number, max: number): number | null =>
  typeof value === "number" && value >= min && value <= max ? value : null;

/** One row of an Open-Meteo reply. `hours` is how long its rain and snow totals cover. Null without a temperature. */
function readRow(get: (field: string) => unknown, time: number, hours: number): (Weather & { humidity: number }) | null {
  const usual = typicalWeather(time);
  const temperature = number(get("temperature_2m"), -60, 50);
  if (temperature === null) return null;
  const windSpeed = number(get("wind_speed_10m"), 0, 60) ?? usual.windSpeed;
  const humidity = (number(get("relative_humidity_2m"), 0, 100) ?? 50) / 100;
  const rain = ((number(get("rain"), 0, 200) ?? 0) + (number(get("showers"), 0, 200) ?? 0)) / hours / FULL_RAIN_MM;
  const snow = (number(get("snowfall"), 0, 100) ?? 0) / hours / FULL_SNOW_CM;
  const code = number(get("weather_code"), 0, 99) ?? 0;
  const says = (code >= 71 && code <= 77) || code === 85 || code === 86 ? "snow" : (code >= 51 && code <= 67) || code >= 80 ? "rain" : "none";
  const precipitation = snow > 0 && snow >= rain ? "snow" : rain > 0 ? "rain" : says;
  return {
    temperature, windSpeed, humidity, feelsLike: feelsLike(temperature, windSpeed, humidity),
    windFrom: (number(get("wind_direction_10m"), 0, 360) ?? usual.windFrom) % 360,
    cloudCover: (number(get("cloud_cover"), 0, 100) ?? usual.cloudCover * 100) / 100,
    precipitation, intensity: precipitation === "none" ? 0 : Math.min(Math.max(rain, snow, 0.05), 1),
    snowDepth: number(get("snow_depth"), 0, 3) ?? usual.snowDepth, wetness: 0,
  };
}

const withoutHumidity = ({ humidity: _, ...weather }: Weather & { humidity: number }): Weather => weather;

/** Runs the ground through the hourly rows, so today's puddles come from yesterday's melt. */
function replay(json: unknown, suffix: string, start: Ground, until: number): Ground {
  const times = dig(json, "hourly", "time");
  let ground = start;
  if (!Array.isArray(times)) return ground;
  times.forEach((seconds: unknown, i) => {
    const time = Number(seconds) * 1000;
    const row = time < until ? readRow((field) => dig(json, "hourly", field + suffix, i), time, 1) : null;
    if (!row) return;
    const measured = number(dig(json, "hourly", `snow_depth${suffix}`, i), 0, 3);
    ground = evolve({ ...ground, snowDepth: measured ?? ground.snowDepth }, row, 1);
  });
  return ground;
}

export function fromOpenMeteo(json: unknown): Report | null {
  const at = (number(dig(json, "current", "time"), 1e9, 1e11) ?? 0) * 1000;
  const minutes = number(dig(json, "current", "interval"), 60, 86400) ?? 900;
  const row = at ? readRow((field) => dig(json, "current", field), at, minutes / 3600) : null;
  if (!row) return null;
  row.wetness = replay(json, "", { snowDepth: row.snowDepth, wetness: 0 }, at).wetness;
  const gusts = number(dig(json, "current", "wind_gusts_10m"), 0, 90);
  return {
    weather: withoutHumidity(row), source: "Open-Meteo", at, state: "live", humidity: row.humidity,
    gustiness: gusts === null ? 1.4 : Math.min(Math.max(gusts / Math.max(row.windSpeed, 1), 1), 2.2),
  };
}

const SKY: [RegExp, number][] = [
  [/mostly cloudy/, 0.8], [/partly|mix of/, 0.5], [/mainly|a few clouds/, 0.2], [/clear|sunny/, 0.05], [/cloud|overcast|fog|snow|rain|drizzle|flurr/, 1],
];

/** The airport's hourly report. Its words say what is falling; it gives no amounts. */
export function fromAirport(json: unknown): Report | null {
  const now = (...path: string[]) => dig(json, "properties", "currentConditions", ...path);
  const at = Date.parse(String(now("timestamp", "en")));
  const temperature = number(now("temperature", "value", "en"), -60, 50);
  if (temperature === null || Number.isNaN(at)) return null;
  const usual = typicalWeather(at);
  const windSpeed = (number(now("wind", "speed", "value", "en"), 0, 200) ?? usual.windSpeed * 3.6) / 3.6;
  const humidity = (number(now("relativeHumidity", "value", "en"), 0, 100) ?? 50) / 100;
  const words = String(now("condition", "en") ?? "").toLowerCase();
  const precipitation = /snow|flurr|pellet|ice crystal/.test(words) ? "snow" : /rain|drizzle|shower|thunder/.test(words) ? "rain" : "none";
  const intensity = /heavy/.test(words) ? 0.7 : /light|drizzle|flurr|ice crystal/.test(words) ? 0.12 : 0.35;
  return {
    source: "Environment Canada", at, state: "live", gustiness: 1.4, humidity,
    weather: {
      temperature, windSpeed, feelsLike: feelsLike(temperature, windSpeed, humidity),
      windFrom: (number(now("wind", "bearing", "value", "en"), 0, 360) ?? usual.windFrom) % 360,
      cloudCover: SKY.find(([pattern]) => pattern.test(words))?.[1] ?? usual.cloudCover,
      precipitation, intensity: precipitation === "none" ? 0 : intensity, snowDepth: usual.snowDepth, wetness: precipitation === "rain" ? 0.6 : 0,
    },
  };
}

/** Open-Meteo is a model and reads the campus itself; the airport is a real thermometer 12 km away. */
export function combine(model: Report | null, airport: Report | null, now: number): Report | null {
  const fresh = (report: Report | null, hours: number) => (report && Math.abs(now - report.at) < hours * HOUR ? report : null);
  const [a, b] = [fresh(model, 3), fresh(airport, 2.5)];
  if (!a || !b) return a ?? b;
  const weather = { ...a.weather };
  if (Math.abs(weather.temperature - b.weather.temperature) > 5) {
    const { temperature, windSpeed, windFrom, feelsLike } = b.weather;
    Object.assign(weather, { temperature, windSpeed, windFrom, feelsLike });
  }
  // The model often misses light snow that people at the airport can see.
  if (weather.precipitation === "none" && b.weather.precipitation !== "none") {
    const { precipitation, intensity } = b.weather;
    Object.assign(weather, { precipitation, intensity, cloudCover: Math.max(weather.cloudCover, 0.8) });
  }
  return { ...a, weather, source: "Open-Meteo and Environment Canada" };
}

/** Browser storage when there is one. Private windows and Node have none, full ones refuse. */
const store = {
  read(key: string): Report | null {
    try {
      const saved = JSON.parse(localStorage.getItem(key)!) as Report;
      return isReport(saved) ? saved : null;
    } catch {
      return null;
    }
  },
  write(key: string, report: Report): void {
    try {
      localStorage.setItem(key, JSON.stringify(report));
    } catch { /* Nothing to do: the next visit simply asks again. */ }
  },
};

function isReport(value: unknown): value is Report {
  const usual = typicalWeather(0) as unknown as Record<string, unknown>;
  return typeof dig(value, "at") === "number" && typeof dig(value, "source") === "string" &&
    ["none", "rain", "snow"].includes(dig(value, "weather", "precipitation") as string) &&
    Object.keys(usual).every((key) => typeof usual[key] === "string" || number(dig(value, "weather", key), -80, 360) !== null);
}

const typical = (at: number): Report => ({ weather: typicalWeather(at), source: "A typical day for this date", at, state: "typical", gustiness: 1.4 });

export async function readNow(get: Fetch, now: number): Promise<Report> {
  const [model, airport] = await Promise.all([
    get(NOW_URL).then(fromOpenMeteo).catch(() => null),
    get(AIRPORT_URL).then(fromAirport).catch(() => null),
  ]);
  const report = combine(model, airport, now);
  if (report) return store.write("cold-snap:weather", report), report;
  const saved = store.read("cold-snap:weather");
  return saved && now - saved.at < SAVED_FOR && now >= saved.at - HOUR ? { ...saved, state: "saved" } : typical(now);
}

let current: { until: number; report: Promise<Report> } | null = null;

/** The weather in Calgary now, asked for at most every 15 minutes. Never rejects. */
export function liveWeather(now = Date.now()): Promise<Report> {
  if (!current || now >= current.until) {
    const mine = { until: now + REFRESH, report: readNow(getJson, now) };
    current = mine;
    // After a failure, ask again in a minute.
    void mine.report.then((r) => r.state !== "live" && (mine.until = now + 60_000));
  }
  return current.report;
}

/**
 * Midday on one Calgary date, from forecasts made at least a day before each hour.
 * Those never change afterwards, so everybody gets the same answer from midnight to midnight.
 */
export function fromDayForecast(json: unknown, noon: number): Report | null {
  const suffix = "_previous_day1";
  const times = dig(json, "hourly", "time");
  if (!Array.isArray(times)) return null;
  const row = (time: number) => readRow((field) => dig(json, "hourly", field + suffix, times.indexOf(time / 1000)), time, 1);
  const midday = row(noon);
  const around = [-2, -1, 0, 1, 2, 3].map((h) => row(noon + h * HOUR));
  if (!midday || !around.every((r) => r !== null)) return null;

  const share = (kind: Weather["precipitation"]) => around.reduce((sum, r) => sum + (r.precipitation === kind ? r.intensity : 0), 0) / around.length;
  const [snow, rain] = [share("snow"), share("rain")];
  const precipitation = Math.max(snow, rain) < 0.02 ? "none" : snow >= rain ? "snow" : "rain";
  const first = Number(times[0]) * 1000;
  const ground = replay(json, suffix, { snowDepth: typicalWeather(first).snowDepth, wetness: 0 }, noon);
  const half = (value: number) => Math.round(value * 2) / 2;
  const [temperature, windSpeed] = [half(midday.temperature), half(midday.windSpeed)];
  return {
    source: "Open-Meteo, forecast fixed the day before", at: noon, state: "live", gustiness: 1.4,
    weather: {
      temperature, windSpeed, feelsLike: half(feelsLike(temperature, windSpeed, midday.humidity)),
      windFrom: Math.round(midday.windFrom / 10) * 10 % 360,
      cloudCover: Math.round((around.reduce((sum, r) => sum + r.cloudCover, 0) / around.length) * 10) / 10,
      precipitation, intensity: precipitation === "none" ? 0 : Math.round(Math.max(snow, rain, 0.05) * 20) / 20,
      snowDepth: Math.round(ground.snowDepth * 100) / 100, wetness: Math.round(ground.wetness * 10) / 10,
    },
  };
}

const days = new Map<number, Promise<Report>>();

/** The weather everyone races in on the Calgary date (UTC-6) that `now` falls in. Never rejects. */
export function weatherOfTheDay(now = Date.now(), get: Fetch = getJson): Promise<Report> {
  const day = Math.floor((now + CALGARY_OFFSET) / DAY);
  const known = days.get(day);
  if (known) return known;
  const noon = day * DAY + DAY / 2 - CALGARY_OFFSET;
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const key = `cold-snap:day:${date(noon)}`;
  const url = `https://previous-runs-api.open-meteo.com/v1/forecast?${CAMPUS}&start_date=${date(noon - 10 * DAY)}&end_date=${date(noon)}&hourly=${DAY_FIELDS.map((f) => `${f}_previous_day1`).join()}`;
  const saved = store.read(key);
  const answer = saved ? Promise.resolve(saved) : get(url).then((json) => fromDayForecast(json, noon)).catch(() => null)
    .then((report) => {
      if (report) return store.write(key, report), report;
      // Ask again next time rather than keep a guess all day.
      days.delete(day);
      return typical(noon);
    });
  days.set(day, answer);
  return answer;
}
