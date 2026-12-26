import type { Weather } from "../contracts";

/** Metres per second on clear, flat ground, agreed with the player module. */
export const WALK = 1.6;
export const JOG = 3.8;
export const SPRINT = 5.8;

/** Below this much warmth your legs start to slow. */
export const NUMB = 0.25;
/** Share of normal speed left when warmth has run out. */
export const SHUFFLE = 0.35;

/**
 * How much warmth (0 to 1) you gain or lose in one second.
 *
 * One rule for the whole year: weather drains you outside, sprinting drains you anywhere, buildings refill you.
 * `feelsLike` carries wind chill and humidity, so cold and heat are the same sum on either side of a comfortable
 * 8 to 12 degrees, and grow with the square of the distance from it. Wind also drives rain and snow into clothes.
 * In summer the same gauge reads as "cool" or "dry" instead of "warm".
 *
 * Only + - x / are used, so every browser and the server get exactly the same number.
 */
export function warmthChange(weather: Weather, speed: number, indoors: boolean): number {
  const sprint = 0.009 * clamp((speed - JOG - 0.3) / (SPRINT - JOG - 0.3));
  if (indoors) return 0.025 - sprint;

  const effort = clamp(speed / JOG);
  const cold = Math.max(0, 8 - weather.feelsLike) / 38;
  const heat = Math.max(0, weather.feelsLike - 12) / 18;
  // Moving keeps you warm in the cold and cooks you in the heat.
  const chill = 0.006 * cold * cold * (1.25 - 0.25 * effort);
  const swelter = 0.004 * heat * heat * (0.5 + 0.5 * effort);
  const soak = weather.precipitation === "none" ? 0
    : (weather.precipitation === "rain" ? 0.003 : 0.001) * weather.intensity * (1 + weather.windSpeed / 10);
  return -(chill + swelter + soak + sprint);
}

/** Multiply the chosen pace by this: full speed while warm, a shuffle when warmth has run out. */
export const speedFactor = (warmth: number): number => SHUFFLE + (1 - SHUFFLE) * clamp(warmth / NUMB);

const clamp = (value: number) => Math.max(0, Math.min(1, value));
