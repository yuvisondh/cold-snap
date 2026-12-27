import type { Route, RouteOptions } from "../contracts";
import type { Settings, World } from "../world/world";
import { STATION, type Spot } from "./search";

export interface Saved extends Settings {
  /** "auto" follows daylight on campus: light glass by day, dark glass at night. */
  theme: "auto" | "day" | "night";
  options: RouteOptions;
  /** Has walked before, so the four keys need no showing. */
  hinted: boolean;
}

const KEY = "cold-snap-ui";
const FIRST: Saved = {
  quality: "auto", camera: "third", sound: 0.6, lookSpeed: 1, theme: "auto",
  reducedMotion: typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  options: { preferIndoor: false, stepFree: false },
  hinted: false,
};

/** Anything unreadable or out of range falls back to the default. */
export function readSaved(text: string | null): Saved {
  let from: Partial<Saved> = {};
  try { from = JSON.parse(text ?? "{}") ?? {}; } catch { /* damaged: use the defaults */ }
  const pick = <T,>(value: unknown, allowed: T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  const number = (value: unknown, low: number, high: number, fallback: number) =>
    (typeof value === "number" && value >= low && value <= high ? value : fallback);
  return {
    quality: pick(from.quality, ["auto", "high", "low"], FIRST.quality),
    camera: pick(from.camera, ["third", "first"], FIRST.camera),
    theme: pick(from.theme, ["auto", "day", "night"], FIRST.theme),
    sound: number(from.sound, 0, 1, FIRST.sound),
    lookSpeed: number(from.lookSpeed, 0.2, 3, FIRST.lookSpeed),
    reducedMotion: pick(from.reducedMotion, [true, false], FIRST.reducedMotion),
    options: { preferIndoor: from.options?.preferIndoor === true, stepFree: from.options?.stepFree === true },
    hinted: from.hinted === true,
  };
}

const read = (): string | null => { try { return localStorage.getItem(KEY); } catch { return null; } };

export const saved: Saved = readSaved(typeof localStorage === "undefined" ? null : read());

export const state = {
  /** Null until the 3D campus has started. */
  world: null as World | null,
  /** "here" is where the person stands in 3D, or the station before 3D has started. */
  from: "here" as Spot | "here",
  to: null as Spot | null,
  /** Room number typed with the building code. */
  room: null as string | null,
  route: null as Route | null,
  /** Why there is no route, and the one thing that helps. */
  problem: null as { text: string; fix: string; run: () => void } | null,
  /** The step being walked. */
  step: 0,
  following: false,
};

export function save(change: Partial<Saved>): void {
  Object.assign(saved, change);
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private browsing: keep it for this visit */ }
  applySettings();
}

export function applySettings(): void {
  if (!state.world) return;
  const { quality, camera, sound, reducedMotion, lookSpeed } = saved;
  Object.assign(state.world.settings, { quality, camera, sound, reducedMotion, lookSpeed });
}

/** Whether the page is held in the hand, without keys to walk with. */
const coarse = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : null;
export const touch = (): boolean => coarse?.matches ?? false;
export const now = (): number => state.world?.time ?? Date.now();
/** Rough walking time: the straight line and a third more. Good enough until a real way is asked for. */
export function awaySeconds(to: { x: number; z: number }): number {
  const from = startPoint();
  return (Math.hypot(to.x - from.x, to.z - from.z) * 1.33) / 1.35;
}
/** Where the person is, or null before 3D has started. */
export const here = () => state.world?.player ?? null;
export const startPoint = (): { x: number; z: number } => (state.from === "here" ? here() ?? STATION : state.from);
export const startName = (): string => (state.from === "here" ? (here() ? "Where you are" : STATION.name) : state.from.name);
