import type { Weather } from "../contracts";
import { CALGARY_OFFSET, smooth } from "./climate";

/* When warm, damp air shows: steam from vents in the cold, and mist over lawns on still mornings. Plain logic, no 3D. */

const DAY = 86400_000;
const RADIANS = Math.PI / 180;
const [LATITUDE, LONGITUDE] = [51.078, -114.13];

/** How much steam vents and stacks give off: none from -7 °C up, a little at -10, all of it at -30. */
export const steaminess = (temperature: number): number => Math.min(Math.max((-7 - temperature) / 23, 0), 1);

/** Sun over the campus: sine of its height (0 on the horizon), and solar time in hours (12 when it stands highest). Good to a quarter of an hour. */
export function sunOver(time: number): { height: number; hour: number } {
  const day = (time - Date.UTC(new Date(time).getUTCFullYear(), 0, 1)) / DAY;
  const year = ((day - 81) / 365) * 360 * RADIANS;
  const late = 9.87 * Math.sin(2 * year) - 7.53 * Math.cos(year) - 1.5 * Math.sin(year);
  const hour = (((day % 1) * 24 + LONGITUDE / 15 + late / 60) % 24 + 24) % 24;
  const tilt = 23.44 * RADIANS * Math.sin(year);
  const turn = (hour - 12) * 15 * RADIANS;
  return { height: Math.sin(LATITUDE * RADIANS) * Math.sin(tilt) + Math.cos(LATITUDE * RADIANS) * Math.cos(tilt) * Math.cos(turn), hour };
}

/** 0 to 1: how much mist lies over low lawns. `humidity` (0 to 1) is the measured one, when there is a real report. */
export function mistiness(weather: Weather, time: number, humidity?: number): number {
  const { temperature, windSpeed, cloudCover, precipitation, wetness } = weather;
  if (precipitation !== "none") return 0;
  // It forms before sunrise and is gone about three hours later, or by noon in winter, when the sun stays low.
  const { height, hour } = sunOver(time);
  const morning = hour < 12 ? smooth(-0.16, -0.03, height) * (1 - smooth(0.17, 0.36, height)) * (1 - smooth(10, 12, hour)) : 0;
  const still = 1 - smooth(1.5, 4.5, windSpeed);
  const mild = smooth(-8, -2, temperature) * (1 - smooth(12, 17, temperature));
  // Without a measurement: air is near its dew point on autumn mornings and over wet ground.
  const day = (time + CALGARY_OFFSET - Date.UTC(new Date(time).getUTCFullYear(), 0, 1)) / DAY;
  const season = smooth(238, 262, day) * (1 - smooth(322, 340, day));
  const damp = humidity === undefined ? Math.min(0.15 + 0.5 * season + 0.45 * wetness, 1) : smooth(0.84, 0.97, humidity);
  const amount = morning * still * mild * damp * (1 - 0.4 * cloudCover);
  // A trace nobody could see is none, so that nothing has to be drawn for it.
  return Math.max(amount - 0.08, 0) / 0.92;
}
