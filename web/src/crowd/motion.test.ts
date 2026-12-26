import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BONE, Motion, POSE, type Clip, type Pose } from "./motion";

const folder = new URL("../../public/people/", import.meta.url);
const raw = readFileSync(new URL("motion.bin", folder));
const motion = new Motion(JSON.parse(readFileSync(new URL("motion.json", folder), "utf8")), new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2));

const pose = (clip: Clip, more: Partial<Pose> = {}): Pose => ({
  sex: clip.sex, x: 0, y: 0, z: 0, heading: 180, height: 1, girth: 1, clip, phase: 0, before: null, beforePhase: 0, fade: 0,
  upper: null, upperPhase: 0, upperShare: 0, look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, ...more,
});

/** Longest slide of a planted foot, metres, over three rounds of a clip. */
function slide(clip: Clip, height: number): number {
  const out = new Float32Array(POSE);
  let worst = 0;
  for (const foot of [BONE.leftFoot + 1, BONE.rightFoot + 1]) {
    const path: [number, number, number][] = [];
    const steps = 240;
    for (let i = 0; i <= steps; i++) {
      const gone = (i / steps) * 3 * clip.stride * height;
      motion.write(pose(clip, { height, z: gone, phase: gone / (clip.stride * height) }), out, 0);
      path.push(motion.jointAt(clip.sex, foot, out, 0));
    }
    const lowest = Math.min(...path.map((p) => p[1]));
    let from: [number, number, number] | null = null;
    for (const p of path) {
      // Planted: the ball of the foot within 6 mm of its lowest.
      if (p[1] > lowest + 0.006) from = null;
      else if (!from) from = p;
      else worst = Math.max(worst, Math.hypot(p[0] - from[0], p[2] - from[2]));
    }
  }
  return worst;
}

describe("movement", () => {
  const gaits = motion.clips.filter((c) => c.stride);

  it.each(gaits.map((c) => [`${c.sex} ${c.name}`, c] as const))("%s keeps planted feet within 3 cm", (_, clip) => {
    expect(slide(clip, 1)).toBeLessThan(0.03);
    expect(slide(clip, 0.93)).toBeLessThan(0.03);
  });

  it("stands on the ground, facing its heading", () => {
    const out = new Float32Array(POSE);
    for (const clip of motion.clips) {
      motion.write(pose(clip, { heading: 90, x: 5, y: 2, z: 7 }), out, 0);
      const [head, left, right, hips] = [BONE.head, BONE.leftFoot, BONE.rightFoot, BONE.pelvis].map((b) => motion.jointAt(clip.sex, b, out, 0));
      if (clip.name !== "sit") expect(head![1] - 2).toBeGreaterThan(1.35);
      expect(Math.min(left![1], right![1]) - 2).toBeGreaterThan(0.02);
      expect(Math.min(left![1], right![1]) - 2).toBeLessThan(0.18);
      // Facing east, the left hip is to the north (-z).
      const [l, r] = [BONE.leftThigh, BONE.rightThigh].map((b) => motion.jointAt(clip.sex, b, out, 0));
      expect(l![2]).toBeLessThan(r![2]);
      expect(Math.hypot(hips![0] - 5, hips![2] - 7)).toBeLessThan(0.35);
    }
  });

  it("keeps the body in one piece when clips are mixed", () => {
    const out = new Float32Array(POSE);
    const walk = motion.clip("f", "walk");
    motion.write(pose(walk, { upper: motion.clip("f", "phone"), upperShare: 1, before: motion.clip("f", "idle"), fade: 0.5, girth: 1.2, look: 0.6 }), out, 0);
    const at = (b: number) => motion.jointAt("f", b, out, 0);
    const gap = (a: number, b: number) => Math.hypot(...at(a).map((v, k) => v - at(b)[k]!));
    expect(gap(BONE.neck, BONE.head)).toBeCloseTo(0.07, 1);
    expect(gap(7, 8)).toBeGreaterThan(0.2);
    expect(gap(7, 8)).toBeLessThan(0.3);
  });
});
