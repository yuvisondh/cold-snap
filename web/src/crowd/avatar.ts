import type { body } from "../player";
import type { Clip, ClipName, Pose } from "./motion";
import type { Sex } from "./library";

/** The visitor's own body: the same people system, driven by the player module instead of the simulation. */

type Body = Pick<typeof body, "x" | "y" | "z" | "heading" | "speed" | "stride" | "leanSide" | "leanForward" | "air" | "stumble" | "sink">;

interface Moves {
  clip(sex: Sex, name: ClipName): Clip;
  landingOf(clip: Clip): number;
}

/** From standing about to a sprint. Two neighbours are mixed so that a stride is exactly as long as the player's. */
const GAITS: ClipName[] = ["slow", "walk", "brisk", "jog", "run"];

/** Poses the visitor for this frame. `stride` is the metres two steps cover at the current speed. */
export function follow(pose: Pose, body: Body, stride: number, moves: Moves, dt: number): void {
  const { sex, height } = pose;
  pose.x = body.x;
  pose.y = body.y - body.sink;
  pose.z = body.z;
  pose.snow = body.sink;
  pose.heading = body.heading;
  pose.leanSide = body.leanSide;
  pose.leanForward = body.leanForward + body.stumble * 0.12;
  pose.drop = body.stumble * 0.05;

  const still = moves.clip(sex, "breathe");
  if (body.speed < 0.25 && body.air < 0.1) {
    if (pose.clip !== still) Object.assign(pose, { before: pose.clip, beforePhase: pose.phase, fade: 1, clip: still, phase: 0 });
    pose.phase += dt / still.seconds;
    pose.fade = Math.max(pose.fade - dt / 0.25, 0);
    if (!pose.fade) pose.before = null;
    return;
  }
  const gaits = GAITS.map((name) => moves.clip(sex, name)).sort((a, b) => a.stride - b.stride);
  let i = gaits.findIndex((g) => g.stride * height > stride);
  if (i < 0) i = gaits.length - 1;
  const [short, long] = [gaits[Math.max(i - 1, 0)]!, gaits[i]!];
  const gap = (long.stride - short.stride) * height;
  const share = gap > 0 ? Math.min(Math.max((stride - short.stride * height) / gap, 0), 1) : 0;
  // Both clips put the same foot down at the same moment.
  pose.clip = long;
  pose.phase = body.stride + moves.landingOf(long);
  pose.before = short;
  pose.beforePhase = body.stride + moves.landingOf(short);
  pose.fade = 1 - share;
}
