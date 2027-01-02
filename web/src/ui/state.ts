import type { Route, Weather } from "../contracts";
import type { Wishes } from "../nav";
import type { Settings, World } from "../world/world";
import { STATION, type Spot } from "./search";
import { isCold, isSnowy } from "./words";

export interface Saved extends Settings {
  /** `indoors` is null until somebody wants it other than the weather has it. */
  options: { indoors: boolean | null; stepFree: boolean };
  /** Plays the daily round without its clock. */
  noClock: boolean;
  /** The daily round was opened in this browser before, so the first page may ask how far today's is. */
  played: boolean;
}

const KEY = "cold-snap-ui";
const FIRST: Saved = {
  quality: "auto", camera: "third", sound: 0.6, lookSpeed: 1,
  reducedMotion: typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  options: { indoors: null, stepFree: false }, noClock: false, played: false,
};

/** Anything unreadable or out of range falls back to the default. */
export function readSaved(text: string | null): Saved {
  let from: Partial<Omit<Saved, "options">> & { options?: Partial<Saved["options"]> & { preferIndoor?: boolean } } = {};
  try { from = JSON.parse(text ?? "{}") ?? {}; } catch { /* damaged: use the defaults */ }
  const pick = <T,>(value: unknown, allowed: T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  const number = (value: unknown, low: number, high: number, fallback: number) =>
    (typeof value === "number" && value >= low && value <= high ? value : fallback);
  return {
    quality: pick(from.quality, ["auto", "high", "low"], FIRST.quality),
    camera: pick(from.camera, ["third", "first"], FIRST.camera),
    sound: number(from.sound, 0, 1, FIRST.sound),
    lookSpeed: number(from.lookSpeed, 0.2, 3, FIRST.lookSpeed),
    reducedMotion: pick(from.reducedMotion, [true, false], FIRST.reducedMotion),
    // Before the weather had a say, "on" was the only thing anybody could have chosen.
    options: { indoors: pick(from.options?.indoors, [true, false], from.options?.preferIndoor === true || null), stepFree: from.options?.stepFree === true },
    noClock: from.noClock === true,
    played: from.played === true,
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
  /** A room that was asked for and that nobody here knows. The way leads to its building. */
  missing: null as string | null,
  /** Whether the way ends before a door of the building, and not inside it. */
  atDoor: false,
  /** The door of a room somebody has just come to. Its sign stays while a card says so. */
  reached: null as { spot: Spot; room: string; end: { x: number; y: number; z: number } } | null,
  route: null as Route | null,
  /** Minutes that this way takes longer than the fastest, because it is cold out and nobody asked for either. */
  longer: 0,
  /** Calgary's weather, for as long as there is no 3D campus that shows one. */
  weather: null as Weather | null,
  /** Weather and hour that somebody chose. Null for the real ones. */
  wish: null as Weather | null,
  time: null as number | null,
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
export const now = (): number => state.world?.time ?? state.time ?? Date.now();
/** Where the person is, or null before 3D has started. */
export const here = () => state.world?.player ?? null;
/** The weather that shows, or that somebody has just picked. */
export const outside = (): Weather | null => (state.world ? state.world.weatherWish ?? state.world.weather : state.wish ?? state.weather);
/** Whether it sends people indoors. */
export function coldOut(): boolean {
  const weather = outside();
  return !!weather && isCold(weather);
}
/** What ways are looked for by, and whether snow slows people down outside. */
export function wishes(): Wishes {
  const weather = outside();
  return { preferIndoor: saved.options.indoors ?? coldOut(), stepFree: saved.options.stepFree, snow: !!weather && isSnowy(weather) };
}
/** Somebody turned the switch. Back where the weather has it, the weather decides again. */
export const wantIndoors = (on: boolean): void => save({ options: { ...saved.options, indoors: on === coldOut() ? null : on } });
export const startPoint = (): { x: number; z: number } => (state.from === "here" ? here() ?? STATION : state.from);
