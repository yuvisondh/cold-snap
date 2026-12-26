import type { Weather } from "../contracts";
import { feelsLike } from "./feels";

/** Alberta keeps UTC-6 all year. */
export const CALGARY_OFFSET = -6 * 3600_000;
const DAY = 86400_000;

/**
 * Rounded monthly normals for Calgary airport, January to December (Environment Canada, 1981 to 2010).
 * Snow depth and cloud are plain estimates of an ordinary day.
 */
const LOW = [-13, -11.5, -7.5, -2, 3, 7.5, 10, 9, 4, -1.5, -8, -13];
const HIGH = [-1, 0.5, 4.5, 11, 16.5, 20, 23, 23, 18, 11.5, 3.5, -1];
const SNOW = [0.05, 0.05, 0.03, 0.005, 0, 0, 0, 0, 0, 0, 0.02, 0.04];
const CLOUD = [0.45, 0.45, 0.5, 0.5, 0.5, 0.45, 0.3, 0.35, 0.4, 0.4, 0.45, 0.45];
const WIND = [4, 4, 4.2, 4.6, 4.6, 4.2, 3.8, 3.6, 4, 4, 4, 4];

/** Position in the year, 0 to 1, and hour of the day in Calgary. */
function calendar(time: number): { year: number; hour: number } {
  const local = new Date(time + CALGARY_OFFSET);
  const start = Date.UTC(local.getUTCFullYear(), 0, 1);
  const end = Date.UTC(local.getUTCFullYear() + 1, 0, 1);
  return { year: (local.getTime() - start) / (end - start), hour: (local.getTime() % DAY) / 3600_000 };
}

/** Value between the middles of two months. */
function monthly(table: number[], year: number): number {
  const at = year * 12 - 0.5 + 12;
  const share = at % 1;
  return table[Math.floor(at) % 12]! * (1 - share) + table[(Math.floor(at) + 1) % 12]! * share;
}

/** An ordinary Calgary moment for this date and hour: what we show when nothing better is known. */
export function typicalWeather(time: number): Weather {
  const { year, hour } = calendar(time);
  // Coldest at 6:00, warmest at 16:00.
  const swing = hour < 6 ? (hour + 8) / 14 : hour < 16 ? 1 - (hour - 6) / 10 : (hour - 16) / 14;
  const warmth = 0.5 + 0.5 * Math.cos(swing * Math.PI);
  const low = monthly(LOW, year);
  const temperature = low + (monthly(HIGH, year) - low) * warmth;
  const windSpeed = monthly(WIND, year) * (0.8 + 0.4 * warmth);
  return {
    temperature, windSpeed, feelsLike: feelsLike(temperature, windSpeed), windFrom: 300,
    cloudCover: monthly(CLOUD, year), precipitation: "none", intensity: 0, snowDepth: monthly(SNOW, year), wetness: 0,
  };
}

export const smooth = (from: number, to: number, value: number): number => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Leaves on Calgary's trees: buds in early May, full by late May, gold in late September, bare by November. */
export function foliage(time: number): { leaves: number; autumn: number } {
  const day = calendar(time).year * 365;
  return {
    leaves: smooth(122, 149, day) * (1 - smooth(266, 303, day)),
    autumn: smooth(238, 270, day) * (1 - smooth(320, 362, day)),
  };
}
