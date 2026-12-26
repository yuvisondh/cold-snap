import type { Clip, Pose } from "./motion";

/** A body of its own size, standing at the origin. */
export function makePose(clip: Clip, random: () => number): Pose {
  // Heights and weights spread like real adults: most near the middle.
  const middle = () => (random() + random() + random()) / 1.5 - 1;
  return {
    sex: clip.sex, x: 0, y: 0, z: 0, heading: 0,
    height: 0.985 + middle() * 0.065, girth: 1.05 + middle() * 0.13 + Math.max(0, random() - 0.8) * 0.5,
    clip, phase: random(), before: null, beforePhase: 0, fade: 0, upper: null, upperPhase: 0, upperShare: 0,
    look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, short: 0, snow: 0,
  };
}
