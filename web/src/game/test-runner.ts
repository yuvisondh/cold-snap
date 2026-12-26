/** A pretend player for tests: walks straight lines at 60 steps a second and slows down when cold. */
import type { Weather } from "../contracts";
import type { Challenge } from "./challenge";
import { startRun, type Run } from "./run";
import { openSave, type Save } from "./save";
import { SPRINT } from "./warmth";

export const COLD: Weather = {
  temperature: -18, feelsLike: -26, windSpeed: 4, windFrom: 300, cloudCover: 0.3,
  precipitation: "none", intensity: 0, snowDepth: 0.1, wetness: 0,
};
export const MILD: Weather = { ...COLD, temperature: 9, feelsLike: 9 };

export interface Habits {
  speed?: number;
  /** Ignore the warmth slow-down, as a cheat would. */
  fearless?: boolean;
  /** Which part of the way is indoors, 0 to 1. */
  indoors?: (progress: number) => boolean;
  to?: { x: number; z: number };
  save?: Save;
  mode?: "ranked" | "practice";
  /** Called before every step; may move the runner. */
  meddle?: (step: number, at: { x: number; z: number }) => void;
}

export function runRace(challenge: Challenge, weather: Weather, habits: Habits = {}): Run {
  const { speed = SPRINT, fearless, indoors = () => false, meddle } = habits;
  const goal = habits.to ?? challenge.to;
  const run = startRun(challenge, weather, habits.mode ?? "practice", habits.save ?? openSave(null));
  const at = { x: challenge.from.x, z: challenge.from.z };
  const whole = Math.hypot(goal.x - at.x, goal.z - at.z);
  for (let step = 0; step < 60 * 700 && run.state === "running"; step++) {
    meddle?.(step, at);
    const left = Math.hypot(goal.x - at.x, goal.z - at.z);
    run.tick({ x: at.x, y: 2 + Math.sin(step / 300), z: at.z, indoors: indoors(1 - left / whole) });
    const move = Math.min(left, (speed * (fearless ? 1 : run.speedFactor)) / 60);
    if (left > 0) {
      at.x += ((goal.x - at.x) / left) * move;
      at.z += ((goal.z - at.z) / left) * move;
    } else if (habits.to) break;
  }
  return run;
}
