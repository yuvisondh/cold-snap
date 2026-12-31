import { expect, test } from "vitest";
import { BONE, POSE, type Pose } from "../crowd/motion";
import { motion } from "../crowd/stage.testkit";
import { Gait } from "./gait";
import { rest, type Limbs } from "./leap";
import { Legs } from "./legs";
import { strideLength } from "./walker";

const limbs = {} as Limbs;
rest(limbs);

test.each([["f", 1.6], ["m", 1.6], ["f", 3.8], ["m", 3.8], ["f", 5.8], ["m", 5.8]] as const)("%s at %s m/s: a foot that is down stays where it is", (sex, speed) => {
  const out = new Float32Array(POSE);
  const pose: Pose = { sex, x: 0, y: 0, z: 0, heading: 180, height: 1, girth: 1, clip: motion.clip(sex, "breathe"), phase: 0, before: null, beforePhase: 0, fade: 0, upper: null, upperPhase: 0, upperShare: 0, look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, seat: 0, short: 0, snow: 0 };
  const [gait, legs] = [new Gait(motion), new Legs()];
  const feet = [BONE.leftFoot + 1, BONE.rightFoot + 1];
  const paths = feet.map(() => [] as [number, number, number][]);
  for (let z = 0; z < 4 * strideLength(speed); z += speed / 60) {
    const stride = z / strideLength(speed);
    gait.follow(pose, { x: 0, y: 0, z, heading: 180, speed, stride, leanSide: 0, leanForward: 0, stumble: 0, sink: 0, go: 1, dip: 0, fold: 0, twist: 0, look: 0, ...limbs }, strideLength(speed), 1 / 60);
    motion.write(pose, out, 0);
    legs.plant(out, 0, (bone, into) => motion.jointAt(sex, bone, out, 0, into), {
      ...pose, base: 0, heading: Math.PI, slope: 0, stride, pace: strideLength(speed), gait: "moving", under: () => 0,
    }, 1 / 60);
    // The first stride begins from nothing.
    if (stride > 1) feet.forEach((foot, k) => paths[k]!.push([...motion.jointAt(sex, foot, out, 0)] as [number, number, number]));
  }
  let worst = 0;
  for (const path of paths) {
    const lowest = Math.min(...path.map((p) => p[1]));
    let from: [number, number, number] | null = null;
    for (const p of path) {
      if (p[1] > lowest + 0.006) from = null;
      else if (!from) from = p;
      else worst = Math.max(worst, Math.hypot(p[0] - from[0], p[2] - from[2]));
    }
  }
  console.log(sex, speed, `${(worst * 100).toFixed(1)} cm`);
  expect(worst).toBeLessThan(0.03);
});
