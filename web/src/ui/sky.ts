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
export const chosenWeather = (): string => chosen;

/** Both are kept for the 3D campus while it is still on its way. Null means the real thing. */
function set(wish: Weather | null, time: number | null): void {
  Object.assign(state, { wish, time });
  if (state.world) Object.assign(state.world, { weatherWish: wish, time: time ?? Date.now() });
}

/** "now" brings back Calgary's own weather and hour. Any other day keeps the hour that shows, or at least night or day. */
export function pickWeather(id: string): void {
  chosen = id;
  const day = DAYS[id];
  if (!day) return set(null, null);
  const d = calgary(now()), dark = isDark(now()), time = calgaryAt(now(), d.getUTCHours() + d.getUTCMinutes() / 60, day.month);
  // Eight in the evening is night in January and day in July.
  set(day.weather, isDark(time) === dark ? time : hourOf(dark, day.month));
}

/** 0 at midwinter, 1 at midsummer. */
const summer = (month: number): number => 1 - Math.abs(month - 5.5) / 5.5;
/** Rough hours of darkness in Calgary: long in winter, short in summer. */
export function isDark(ms: number): boolean {
  const d = calgary(ms), hour = d.getUTCHours(), s = summer(d.getUTCMonth());
  return hour < 8 - s * 3 || hour >= 17 + s * 5;
}

/** An hour that is surely dark, or light, in a month. */
const hourOf = (dark: boolean, month: number): number => calgaryAt(now(), dark ? 20 + 3 * summer(month) : 13, month);

/** Day to night and back. The real hour comes back when it is the one asked for. */
export function turnLight(): void {
  const dark = !isDark(now()), wish = state.world?.weatherWish ?? state.wish;
  if (chosen === "now" && isDark(Date.now()) === dark) return set(wish, null);
  set(wish, hourOf(dark, calgary(now()).getUTCMonth()));
}
