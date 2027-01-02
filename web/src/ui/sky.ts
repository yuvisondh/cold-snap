import type { Weather } from "../contracts";
import { calgary, calgaryAt } from "./format";
import { now, state } from "./state";

const CALM: Weather = { temperature: 0, feelsLike: 0, windSpeed: 2, windFrom: 290, cloudCover: 0.2, precipitation: "none", intensity: 0, snowDepth: 0, wetness: 0 };
/** Days Calgary really has, each in the month where it looks right. */
export const DAYS: Record<string, { label: string; month: number; weather: Weather }> = {
  cold: { label: "Deep cold", month: 0, weather: { ...CALM, temperature: -28, feelsLike: -37, windSpeed: 4, cloudCover: 0.05, snowDepth: 0.22 } },
  snow: { label: "Snow", month: 11, weather: { ...CALM, temperature: -9, feelsLike: -14, windSpeed: 3, cloudCover: 1, precipitation: "snow", intensity: 0.5, snowDepth: 0.16 } },
  blizzard: { label: "Blizzard", month: 1, weather: { ...CALM, temperature: -17, feelsLike: -31, windSpeed: 15, windFrom: 350, cloudCover: 1, precipitation: "snow", intensity: 1, snowDepth: 0.28 } },
  chinook: { label: "Chinook", month: 1, weather: { ...CALM, temperature: 9, feelsLike: 4, windSpeed: 14, windFrom: 250, cloudCover: 0.45, snowDepth: 0.05, wetness: 0.8 } },
  rain: { label: "Rain", month: 5, weather: { ...CALM, temperature: 11, feelsLike: 9, windSpeed: 4, cloudCover: 1, precipitation: "rain", intensity: 0.6, wetness: 1 } },
  summer: { label: "Summer", month: 6, weather: { ...CALM, temperature: 26, feelsLike: 26, cloudCover: 0.15 } },
};

let chosen = "now";
/** What the light was turned away from: an hour that somebody had chosen, or null for the real one. */
let before: number | null | undefined;
export const chosenWeather = (): string => chosen;

/** Both are kept for the 3D campus while it is still on its way. Null means the real thing. */
function set(wish: Weather | null, time: number | null): void {
  Object.assign(state, { wish, time });
  if (state.world) Object.assign(state.world, { weatherWish: wish, time: time ?? Date.now() });
}

/** "now" brings back Calgary's own weather and hour. Any other day keeps the hour that shows, or at least night or day. */
export function pickWeather(id: string): void {
  chosen = id;
  before = undefined;
  const day = DAYS[id];
  if (!day) return set(null, null);
  const d = calgary(now()), dark = isDark(now()), time = calgaryAt(now(), d.getUTCHours() + d.getUTCMinutes() / 60, day.month);
  // Eight in the evening is night in January and day in July.
  set(day.weather, isDark(time) === dark ? time : hourOf(dark, day.month));
}

const sin = (degrees: number): number => Math.sin((degrees * Math.PI) / 180), cos = (degrees: number): number => sin(degrees + 90);
/**
 * Degrees the sun stands above the campus, to half a degree. The campus itself asks an almanac (lighting/sun.ts), which is too
 * much to load for the first page. The low-precision formulas of the Astronomical Almanac, from noon on 1 January 2000.
 */
function sunHeight(ms: number): number {
  const days = ms / 86_400_000 - 10_957.5, anomaly = 357.528 + 0.9856003 * days;
  const along = 280.46 + 0.9856474 * days + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly), tilt = 23.439;
  const east = cos(tilt) * sin(along), north = sin(tilt) * sin(along);
  const turned = 280.461 + 360.9856474 * days - 114.13;
  return (Math.asin(sin(51.078) * north + cos(51.078) * (cos(turned) * cos(along) + sin(turned) * east)) * 180) / Math.PI;
}
/** Dark is when the sun has gone down. The campus is halfway from day to night then. */
export const isDark = (ms: number): boolean => sunHeight(ms) < -2;

/** 0 at midwinter, 1 at midsummer. */
const summer = (month: number): number => 1 - Math.abs(month - 5.5) / 5.5;
/** An hour that is surely dark, or light, in a month. */
const hourOf = (dark: boolean, month: number): number => calgaryAt(now(), dark ? 20 + 3.5 * summer(month) : 13, month);

/** Day to night and back. What was there before comes back, or the real hour when it is the one asked for. */
export function turnLight(): void {
  const dark = !isDark(now()), wish = state.world?.weatherWish ?? state.wish, back = before;
  before = Math.abs(now() - Date.now()) < 120_000 ? null : now();
  if (back !== undefined && isDark(back ?? Date.now()) === dark) return set(wish, back);
  if (chosen === "now" && isDark(Date.now()) === dark) return set(wish, null);
  set(wish, hourOf(dark, calgary(now()).getUTCMonth()));
}
