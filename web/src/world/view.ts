import { Quaternion, Vector3 } from "three";
import type { Weather } from "../contracts";
import type { World } from "./world";

/** A fixed camera and conditions from the address bar, for pictures and checks. */
export interface View {
  at: number[];
  look: number[];
  time: number | null;
  weather: Partial<Weather> | null;
}

const PRESETS: Record<string, Partial<Weather>> = {
  clear: { cloudCover: 0.15, snowDepth: 0, wetness: 0, precipitation: "none" },
  cloudy: { cloudCover: 0.85, snowDepth: 0, wetness: 0, precipitation: "none" },
  rain: { temperature: 9, feelsLike: 7, cloudCover: 1, precipitation: "rain", intensity: 0.6, snowDepth: 0, wetness: 1 },
  wet: { temperature: 9, feelsLike: 7, cloudCover: 0.5, precipitation: "none", snowDepth: 0, wetness: 0.8 },
  snow: { temperature: -12, feelsLike: -19, cloudCover: 1, precipitation: "snow", intensity: 0.6, snowDepth: 0.18 },
  snowy: { temperature: -9, feelsLike: -14, cloudCover: 0.3, precipitation: "none", snowDepth: 0.2 },
  cold: { temperature: -28, feelsLike: -37, cloudCover: 0.05, precipitation: "none", snowDepth: 0.22 },
  melt: { temperature: 4, feelsLike: 1, windSpeed: 11, cloudCover: 0.35, precipitation: "none", snowDepth: 0.06, wetness: 0.7 },
};

/**
 * ?at=x,z or x,z,eyeHeight  &look=x,height,z (height above the ground at that point)
 * &time=2026-06-21T18:00-06:00  &weather=clear|cloudy|rain|wet|snow|snowy|melt
 */
export function viewFromUrl(query: URLSearchParams): View | null {
  const at = query.get("at")?.split(",").map(Number);
  if (!at) return null;
  const look = query.get("look")?.split(",").map(Number) ?? [at[0]!, 1.7, at[1]! - 10];
  return { at, look, ...conditions(query) };
}
/** The hour and the weather in an address. */
export function conditions(query: URLSearchParams): Pick<View, "time" | "weather"> {
  const time = Date.parse(query.get("time") ?? "");
  return { time: Number.isFinite(time) ? time : null, weather: PRESETS[query.get("weather") ?? ""] ?? null };
}

const here = new Vector3(), turn = new Quaternion();
/** Moves the camera from the person to the opening view, as far as `share` says. */
export function applyOpening(world: World, { at, look, share }: NonNullable<World["opening"]>): void {
  const { camera } = world, lens = camera.fov;
  here.copy(camera.position);
  turn.copy(camera.quaternion);
  applyView(world, { at, look, time: null, weather: null });
  camera.position.lerp(here, 1 - share);
  camera.quaternion.slerp(turn, 1 - share);
  camera.fov += (lens - camera.fov) * (1 - share);
  camera.updateProjectionMatrix();
}

export function applyView(world: World, { at, look, time, weather }: View): void {
  const { camera } = world;
  camera.position.set(at[0]!, world.heightAt(at[0]!, at[1]!) + (at[2] ?? 1.7), at[1]!);
  camera.lookAt(look[0]!, world.heightAt(look[0]!, look[2]!) + look[1]!, look[2]!);
  // One lens for every picture, whatever the walking camera asks for, so they can be compared.
  camera.fov = 60;
  camera.updateProjectionMatrix();
  if (time !== null) world.time = time;
  if (weather) world.weatherWish = { ...world.weather, ...weather };
}
