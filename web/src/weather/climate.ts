import type { Weather } from "../contracts";
import { feelsLike } from "./feels";

/** Alberta keeps UTC-6 all year. */
export const CALGARY_OFFSET = -6 * 3600_000;
const DAY = 86400_000;

/**
 * Monthly normals, January to December, 1981 to 2010, of Calgary International Airport (CALGARY INT'L A, 3031093), as published by
 * Environment and Climate Change Canada: https://api.weather.gc.ca/collections/climate-normals/items?CLIMATE_IDENTIFIER=3031093
 * Mean daily lowest and highest temperature in °C, median snow depth in cm, mean wind in km/h.
 */
const LOW = [-13.23, -11.42, -7.54, -2.04, 3.12, 7.49, 9.82, 8.79, 4.1, -1.41, -8.23, -12.75];
const HIGH = [-0.92, 0.73, 4.39, 11.15, 16.27, 19.83, 23.15, 22.76, 17.79, 11.67, 3.41, -0.84];
const SNOW = [3.37, 2.33, 1.62, 0, 0, 0, 0, 0, 0, 0, 1.15, 3.27];
const WIND = [13.85, 13.65, 14.58, 16.07, 16.06, 15, 13.54, 12.72, 13.39, 14.02, 13.37, 13.68];
/** The most frequent wind comes from the north in these months and from the south in all others. */
const NORTHERLY = [3, 4, 5, 6, 7];
/** The share of daylight without bright sunshine: one minus the published hours of sunshine over the hours the sun is up. */
const CLOUD = [0.54, 0.48, 0.51, 0.47, 0.48, 0.45, 0.37, 0.37, 0.45, 0.46, 0.54, 0.54];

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
  const windSpeed = (monthly(WIND, year) / 3.6) * (0.8 + 0.4 * warmth);
  return {
    temperature, windSpeed, feelsLike: feelsLike(temperature, windSpeed), windFrom: NORTHERLY.includes(Math.floor(year * 12)) ? 0 : 180,
    cloudCover: monthly(CLOUD, year), precipitation: "none", intensity: 0, snowDepth: monthly(SNOW, year) / 100, wetness: 0,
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
