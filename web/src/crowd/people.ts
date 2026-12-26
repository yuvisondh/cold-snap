import type { Clip, Pose } from "./motion";

/** A body of its own size, standing at the origin. */
export function makePose(clip: Clip, random: () => number): Pose {
  // Heights and weights spread like real adults: most near the middle.
  const middle = () => (random() + random() + random()) / 1.5 - 1;
  return {
    sex: clip.sex, x: 0, y: 0, z: 0, heading: 0,
    height: 0.985 + middle() * 0.065, girth: 1.05 + middle() * 0.13 + Math.max(0, random() - 0.8) * 0.5,
    clip, phase: random(), before: null, beforePhase: 0, fade: 0, upper: null, upperPhase: 0, upperShare: 0,
    look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, seat: 0, short: 0, snow: 0,
  };
}

/** A place for one: the middle of its surface and the compass direction a sitter faces. */
export interface Seat {
  x: number;
  y: number;
  z: number;
  heading: number;
  table: boolean;
}

/** Height of an ordinary bench. */
const BENCH = 0.46;

/** Puts a body on a seat, with its feet on the ground in front of it. */
export function sitDown(pose: Pose, { x, y, z, heading }: Seat, floorAt: (x: number, z: number) => number): void {
  const a = (heading * Math.PI) / 180;
  const floor = floorAt(x + Math.sin(a) * 0.45, z - Math.cos(a) * 0.45);
  // A bench on something raised is far above the ground of the map: feet go where they would be in front of any bench.
  const seat = y - floor > 0.85 ? BENCH : Math.min(Math.max(y - floor, 0.28), 0.64);
  Object.assign(pose, { x, y: y - seat, z, heading, seat });
}
