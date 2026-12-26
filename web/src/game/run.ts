import type { Weather } from "../contracts";
import type { Challenge } from "./challenge";
import { hasReached } from "./places";
import { MAX_SAMPLES, Recorder, SAMPLES_PER_SECOND, type Sample } from "./recording";
import type { Save } from "./save";
import { speedFactor, warmthChange } from "./warmth";

/** Steps the player module makes in one simulated second. */
export const TICKS_PER_SECOND = 60;
const TICKS_PER_SAMPLE = TICKS_PER_SECOND / SAMPLES_PER_SECOND;
/** Metres you may stand from the exact start. */
export const START_SLACK = 4;

/**
 * The race itself: warmth, time and finish, worked out from samples alone.
 * The live run and the server both feed it the same rounded samples, so they always agree.
 */
export class Progress {
  warmth = 1;
  /** Milliseconds from start to touching the finish, or null while running. */
  finishMs: number | null = null;
  /** For each fifth of a second: was it indoors? */
  readonly indoors: boolean[] = [];

  constructor(private readonly challenge: Challenge, private readonly weather: Weather, private last: Sample) {}

  next(sample: Sample): void {
    const from = this.last;
    const speed = Math.sqrt((sample.x - from.x) ** 2 + (sample.z - from.z) ** 2) * SAMPLES_PER_SECOND;
    this.warmth = Math.max(0, Math.min(1, this.warmth + warmthChange(this.weather, speed, sample.indoors) / SAMPLES_PER_SECOND));
    this.indoors.push(sample.indoors);
    this.last = sample;
    if (!hasReached(this.challenge.to.id, sample.x, sample.z)) return;
    // The finish was crossed somewhere in this fifth of a second: close in on the moment.
    let before = 0, after = 1;
    for (let i = 0; i < 10; i++) {
      const middle = (before + after) / 2;
      const there = hasReached(this.challenge.to.id, from.x + (sample.x - from.x) * middle, from.z + (sample.z - from.z) * middle);
      if (there) after = middle; else before = middle;
    }
    this.finishMs = Math.round(((this.indoors.length - 1 + after) * 1000) / SAMPLES_PER_SECOND);
  }

  get indoorShare(): number {
    return this.indoors.length ? this.indoors.filter(Boolean).length / this.indoors.length : 0;
  }
}

/** One attempt, live. Call `tick` from the player's fixed step; read the rest whenever you draw. */
export class Run {
  state: "running" | "finished" | "stopped" = "running";
  /** Why a run stopped: not at the start line, moved faster than anyone can, or ten minutes passed. */
  stoppedBy: "start" | "jump" | "time" | null = null;
  private ticks = 0;
  private readonly recorder = new Recorder();
  private current: Progress | null = null;
  private before = { x: 0, z: 0 };

  constructor(readonly challenge: Challenge, readonly weather: Weather, readonly mode: "ranked" | "practice") {}

  tick(at: Sample & { teleported?: boolean }): void {
    if (this.state !== "running") return;
    // A lift puts people on another floor, at most a step away. Any other teleport ends the run.
    const lift = at.indoors && (at.x - this.before.x) ** 2 + (at.z - this.before.z) ** 2 < 1.6 ** 2;
    if (at.teleported && this.ticks && !lift) return this.stop("jump");
    this.before = { x: at.x, z: at.z };
    if (this.ticks++ % TICKS_PER_SAMPLE) return;
    const sample = this.recorder.add(at);
    if (!sample) return this.stop("jump");
    if (!this.current) {
      const { from } = this.challenge;
      if ((sample.x - from.x) ** 2 + (sample.z - from.z) ** 2 > START_SLACK ** 2) return this.stop("start");
      this.current = new Progress(this.challenge, this.weather, sample);
      return;
    }
    this.current.next(sample);
    if (this.current.finishMs !== null) this.state = "finished";
    else if (this.current.indoors.length >= MAX_SAMPLES) this.stop("time");
  }

  private stop(why: Run["stoppedBy"]): void {
    this.state = "stopped";
    this.stoppedBy = why;
  }

  get progress(): Progress {
    if (!this.current) throw new Error("The run has not started");
    return this.current;
  }
  get elapsedMs(): number { return this.current?.finishMs ?? Math.max(0, ((this.ticks - 1) * 1000) / TICKS_PER_SECOND); }
  /** 0 to 1. */
  get warmth(): number { return this.current?.warmth ?? 1; }
  /** Multiply the player's pace by this. */
  get speedFactor(): number { return speedFactor(this.warmth); }
  get indoorShare(): number { return this.current?.indoorShare ?? 0; }
  get recording(): string { return this.recorder.text; }
}

/** Starts an attempt. Asking for a second ranked run on the same day, or ranking a chosen race, gives practice. */
export function startRun(challenge: Challenge, weather: Weather, mode: "ranked" | "practice", save: Save): Run {
  const ranked = mode === "ranked" && challenge.number > 0 && save.useRankedRun(challenge.date);
  return new Run(challenge, weather, ranked ? "ranked" : "practice");
}
