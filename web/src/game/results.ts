import type { Challenge } from "./challenge";
import { SAMPLES_PER_SECOND } from "./recording";
import type { Progress, Run } from "./run";
import type { Save } from "./save";

const OUTSIDE = "🟦";
const INSIDE = "🟧";
const SAMPLES_PER_BLOCK = 30 * SAMPLES_PER_SECOND;

export interface Outcome {
  ms: number;
  /** 0 to 1. */
  indoorShare: number;
  /** One per started half minute: where most of it was spent. Says when you were inside, never where. */
  blocks: string[];
}

export interface Result extends Outcome {
  shareText: string;
  /** A new personal best for this start and finish. */
  best: boolean;
  recording: string;
}

export function resultOf(challenge: Challenge, progress: Progress): Outcome & { shareText: string } {
  if (progress.finishMs === null) throw new Error("The run has not finished");
  const blocks: string[] = [];
  for (let i = 0; i < progress.finishMs / 30_000; i++) {
    const part = progress.indoors.slice(i * SAMPLES_PER_BLOCK, (i + 1) * SAMPLES_PER_BLOCK);
    blocks.push(part.filter(Boolean).length * 2 > part.length ? INSIDE : OUTSIDE);
  }
  const outcome = { ms: progress.finishMs, indoorShare: progress.indoorShare, blocks };
  return { ...outcome, shareText: shareText(challenge, outcome) };
}

/** Records a finished run in the save and returns what to show, or null when the run never reached the finish. */
export function finishRun(run: Run, save: Save): Result | null {
  if (run.state !== "finished") return null;
  const recording = run.recording;
  const outcome = resultOf(run.challenge, run.progress);
  const best = save.addRun(run.challenge, outcome.ms, recording, run.mode === "ranked");
  return { ...outcome, best, recording };
}

export function shareText(challenge: Challenge, { ms, indoorShare, blocks }: Outcome): string {
  const short = (id: string) => (id === "STATION" ? "Station" : id);
  return [
    challenge.number ? `Cold Snap #${challenge.number}` : "Cold Snap practice",
    `${short(challenge.from.id)} → ${short(challenge.to.id)} ${clock(ms)}`,
    `${Math.round(indoorShare * 100)}% indoors ${blocks.join("")}`,
  ].join("\n");
}

/** 108900 becomes "1:48", like a stopwatch: a second counts once it has passed. */
export function clock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
