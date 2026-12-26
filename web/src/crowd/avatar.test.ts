import { describe, expect, it } from "vitest";
import { strideLength } from "../player/walker";
import { follow } from "./avatar";
import { BONE, POSE, type Pose } from "./motion";
import { motion } from "./stage.testkit";

describe("the visitor's own body", () => {
  it.each([["f", 1.6], ["m", 1.6], ["f", 3.8], ["m", 3.8], ["f", 5.8], ["m", 5.8]] as const)("%s at %s m/s: planted feet stay put", (sex, speed) => {
    const out = new Float32Array(POSE);
    const clip = motion.clip(sex, "breathe");
    const pose: Pose = { sex, x: 0, y: 0, z: 0, heading: 180, height: 1, girth: 1, clip, phase: 0, before: null, beforePhase: 0, fade: 0, upper: null, upperPhase: 0, upperShare: 0, look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, seat: 0, short: 0, snow: 0 };
    let worst = 0;
    for (const foot of [BONE.leftFoot + 1, BONE.rightFoot + 1]) {
      const path: [number, number, number][] = [];
      for (let i = 0; i < 300; i++) {
        const z = (i / 300) * 3 * strideLength(speed);
        follow(pose, { x: 0, y: 0, z, heading: 180, speed, stride: z / strideLength(speed), leanSide: 0, leanForward: 0, air: 0, stumble: 0, sink: 0 }, strideLength(speed), motion, 0.01);
        motion.write(pose, out, 0);
        path.push(motion.jointAt(sex, foot, out, 0));
      }
      const lowest = Math.min(...path.map((p) => p[1]));
      let from: [number, number, number] | null = null;
      for (const p of path) {
        if (p[1] > lowest + 0.006) from = null;
        else if (!from) from = p;
        else worst = Math.max(worst, Math.hypot(p[0] - from[0], p[2] - from[2]));
      }
    }
    console.log(sex, speed, worst.toFixed(4));
    expect(worst).toBeLessThan(0.03);
  });
});
