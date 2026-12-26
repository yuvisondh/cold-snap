import type { Weather } from "../contracts";
import { smooth } from "./climate";
import { feelsLike } from "./feels";

/** What the ground remembers of past weather. */
export interface Ground {
  snowDepth: number;
  wetness: number;
}

/** Intensity 1 means this much per hour. */
export const FULL_RAIN_MM = 8;
export const FULL_SNOW_CM = 2.5;

/** The ground after `hours` of this weather. Exact for any step length, so slow and fast clocks agree. */
export function evolve(ground: Ground, weather: Weather, hours: number): Ground {
  const { temperature: t, windSpeed, precipitation, intensity } = weather;
  const falling = precipitation === "snow" ? (FULL_SNOW_CM / 100) * intensity : 0;
  const rain = precipitation === "rain" ? intensity : 0;
  // A chinook at 8 °C and 12 m/s takes about 1.5 cm an hour. Rain on snow melts it too.
  const thaw = Math.max(t, 0) * (0.0006 + 0.0001 * windSpeed) + rain * 0.004;
  const settled = ground.snowDepth * Math.exp(-0.003 * hours);
  const melted = Math.min(settled + falling * hours, thaw * hours);
  const snowDepth = Math.min(settled + falling * hours - melted, 1.5);

  // Water arrives and leaves at once; the ground moves towards the balance of the two.
  const arriving = rain * 6 + (hours > 0 ? (melted / hours) * 110 : 0);
  const drying = t > 0 ? 0.12 + 0.03 * windSpeed + 0.03 * t : 0.3;
  const balance = arriving / (arriving + drying);
  const wetness = balance + (ground.wetness - balance) * Math.exp(-(arriving + drying) * hours);
  return { snowDepth, wetness: Math.min(Math.max(wetness, 0), 1) };
}

/** Share of open ground hidden by snow. A thaw opens bare patches while the snow is still fairly deep. */
export function snowCover(depth: number, temperature: number): number {
  return depth <= 0 ? 0 : 1 - Math.exp(-depth / (0.014 + 0.05 * smooth(-1, 4, temperature)));
}

const NUMBERS = ["temperature", "windSpeed", "cloudCover", "snowDepth", "wetness"] as const;

/**
 * One step from the weather shown now towards another. `share` is how much of the way, 0 to 1.
 * Rain never turns straight into snow: one fades out, then the other fades in.
 */
export function approach(now: Weather, target: Weather, share: number): Weather {
  const next = { ...now };
  for (const key of NUMBERS) next[key] += (target[key] - now[key]) * share;
  const turn = ((target.windFrom - now.windFrom + 540) % 360) - 180;
  next.windFrom = (now.windFrom + turn * share + 360) % 360;
  // Follows the temperature shown, with the target's own humidity hidden in the difference.
  const plain = feelsLike(target.temperature, target.windSpeed);
  next.feelsLike = feelsLike(next.temperature, next.windSpeed) + (target.feelsLike - plain);

  const same = now.precipitation === target.precipitation || now.precipitation === "none";
  if (same) {
    next.precipitation = target.precipitation;
    next.intensity += (target.intensity - now.intensity) * share;
    if (target.precipitation === "none") next.intensity = 0;
  } else {
    next.intensity *= Math.max(1 - 4 * share, 0);
    if (next.intensity < 0.01) next.precipitation = "none", (next.intensity = 0);
  }
  return next;
}

/** Slow, uneven swell of the wind: a speed factor and a turn in radians. `peak` is gust speed over mean speed. */
export function gust(seconds: number, peak: number): { factor: number; turn: number } {
  const wave = (rate: number, shift: number) => Math.sin(seconds * rate + shift);
  const swell = 0.45 * wave(0.21, 0) + 0.3 * wave(0.53, 1.7) + 0.25 * wave(1.13, 4.1);
  // Gusts are short and strong, lulls are long and gentle.
  const factor = swell > 0 ? 1 + (peak - 1) * swell ** 1.5 : 1 + 0.35 * swell;
  return { factor, turn: 0.16 * wave(0.13, 2.3) + 0.1 * wave(0.41, 0.6) };
}
