import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BONE, HOLD, Motion, POSE, type Clip, type Pose } from "./motion";

const folder = new URL("../../public/people/", import.meta.url);
const raw = readFileSync(new URL("motion.bin", folder));
const motion = new Motion(JSON.parse(readFileSync(new URL("motion.json", folder), "utf8")), new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2));

const pose = (clip: Clip, more: Partial<Pose> = {}): Pose => ({
  sex: clip.sex, x: 0, y: 0, z: 0, heading: 180, height: 1, girth: 1, clip, phase: 0, before: null, beforePhase: 0, fade: 0,
  upper: null, upperPhase: 0, upperShare: 0, look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, seat: 0, short: 0, snow: 0, ...more,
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
      if (!["sit", "brush"].includes(clip.name)) expect(head![1] - 2).toBeGreaterThan(1.35);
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

it.each(["f", "m"] as const)("%s: hands reach pockets, straps and tables without stretching an arm", (sex) => {
  const out = new Float32Array(POSE);
  const joint = (clip: Clip, bone: number, phase = 0) => (motion.write(pose(clip, { phase }), out, 0), motion.jointAt(sex, bone, out, 0));
  const far = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
  const plain = motion.clip(sex, "breathe");
  for (const name of ["pockets", "strap", "desk", "brush", "umbrella"] as const) for (const phase of [0, 0.3, 0.7]) for (const upper of [7, 11]) {
    const clip = motion.clip(sex, name);
    for (const bone of [upper, upper + 1]) expect(far(joint(clip, bone, phase), joint(clip, bone + 1, phase))).toBeCloseTo(far(joint(plain, bone), joint(plain, bone + 1)), 2);
  }
  const hips = joint(plain, BONE.pelvis);
  for (const hand of [9, 13]) expect(far(joint(motion.clip(sex, "pockets"), hand), hips)).toBeLessThan(0.24);
  // Sweeping a bench 0.46 m high: the fingers, some 0.15 m below the wrist, are on it, the feet are on the ground, and the body
  // bends without folding in two.
  for (const phase of [0, 0.25, 0.5, 0.75]) {
    const at = (bone: number) => joint(motion.clip(sex, "brush"), bone, phase);
    expect(at(13)[1]).toBeGreaterThan(0.46);
    expect(at(13)[1]).toBeLessThan(0.66);
    expect(at(BONE.neck)[1]! - at(BONE.pelvis)[1]!).toBeGreaterThan(0.2);
    for (const foot of [BONE.leftFoot, BONE.rightFoot]) expect(at(foot)[1]).toBeCloseTo(joint(plain, foot)[1]!, 2);
  }
});

it.each(["f", "m"] as const)("%s: the hand stays on the pole of an umbrella while walking", (sex) => {
  const out = new Float32Array(POSE);
  const chest = 3 * 12, hand = 13;
  for (const gait of ["walk", "walk2", "stroll", "brisk", "breathe"] as const) for (let phase = 0; phase < 1; phase += 0.05) {
    motion.write(pose(motion.clip(sex, gait), { phase, upper: motion.clip(sex, "umbrella"), upperShare: 0.96 }), out, 0);
    // Both joints and the hold as the chest carries them; the palm is 8 cm beyond the wrist, straight on from it.
    const joint = motion.jointAt(sex, 3, out, 0), wrist = motion.jointAt(sex, hand, out, 0);
    const hold = joint.map((v, k) => v + out[chest + k * 4]! * HOLD[0] + out[chest + k * 4 + 1]! * HOLD[1] + out[chest + k * 4 + 2]! * HOLD[2]);
    const gap = Math.hypot(...hold.map((v, k) => v - wrist[k]!));
    expect(gap, `${gait} ${phase}`).toBeGreaterThan(0.05);
    expect(gap, `${gait} ${phase}`).toBeLessThan(0.11);
  }
});
