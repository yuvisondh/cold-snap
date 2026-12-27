import { writeFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { follow } from "../crowd/avatar";
import { POSE, type Pose } from "../crowd/motion";
import { motion } from "../crowd/stage.testkit";
import { Legs } from "./legs";
import { floors, heapAt, heightAt, site } from "./site.testkit";
import { sinkIn, Stand } from "./stand";
import { strideLength } from "./walker";

vi.setConfig({ testTimeout: 120000 });

/** Where feet have a hard time: start, end. The stairs are real ones, both ways. */
const WAYS = {
  "wide stairs up": [382.6, 778.9, 421.6, 786.5], "wide stairs down": [421.6, 786.5, 382.6, 778.9],
  "campus stairs up": [-178.2, -228.0, -178.2, -216.4], "campus stairs down": [-178.2, -216.4, -178.2, -228.0],
  paving: [60, -20, 67, -7.9], lawn: [-60, -10, -60, 4], "lawn to path": [-20, 10, -8.6, 10], heap: [155.4, -57.1, 165.4, -57.1],
} as const;
/** Bones of the left and the right leg. */
const LEGS = [14, 18];

const person = (heading: number): Pose => ({
  sex: "m", x: 0, y: 0, z: 0, heading, height: 1, girth: 1, clip: motion.clip("m", "breathe"), phase: 0, before: null, beforePhase: 0, fade: 0,
  upper: null, upperPhase: 0, upperShare: 0, look: 0, nod: 0, leanForward: 0, leanSide: 0, drop: 0, seat: 0, short: 0, snow: 0,
} as Pose);

test.each([0, 0.2])("feet stand on the ground and on steps, not in or above them, with %s m of snow", async (snow) => {
  const { walker, footing } = await site(snow);
  const stand = new Stand(walker, footing);
  /** Where a sole belongs: on the floor, or in the snow that lies on it. Taken from the map and not from the code under test. */
  const sole = (x: number, z: number) => {
    const deep = Math.max(footing.snowAt(x, z) - heapAt(x, z, snow), 0);
    return floors.floorAt(x, z, walker.y) ?? heightAt(x, z) + heapAt(x, z, snow) + deep - sinkIn(deep);
  };
  const out = new Float32Array(POSE), level = new Float32Array(POSE);
  const joint = (b: number, from = out) => motion.jointAt("m", b, from, 0);
  const rows: string[] = [];
  const wrong: string[] = [];
  for (const [name, [x, z, tx, tz]] of Object.entries(WAYS)) for (const pace of [0, 1, 2] as const) {
    const heading = (Math.atan2(tx - x, z - tz) * 180) / Math.PI;
    walker.place(x, z, heading);
    stand.tick();
    const legs = new Legs();
    const [pose, flat] = [person(heading), person(heading)];
    const seen = { ball: [] as number[], heel: [] as number[], swing: [] as number[], kick: [] as number[], jolt: [] as number[], stretch: [] as number[], slide: [] as number[], brink: 0 };
    const body = { was: NaN, rise: NaN };
    const feet = LEGS.map(() => ({ was: NaN, before: NaN, x: NaN, z: NaN }));
    for (let i = 0; i < 60 * 40 && Math.hypot(walker.x - x, walker.z - z) < Math.hypot(tx - x, tz - z); i++) {
      walker.step({ angle: Math.round((heading / 360) * 256) & 255, push: 15, pace, jump: false }, { speed: 1, sprint: true });
      stand.tick();
      const { heading: faces, speed, stride, leanSide, leanForward, air, stumble } = walker;
      const now = { x: walker.x, y: stand.y + stand.rest + stand.sink, z: walker.z, heading: faces, speed, stride, leanSide, leanForward, air, stumble, sink: stand.sink };
      follow(pose, now, strideLength(speed), motion, 1 / 60);
      follow(flat, { ...now, y: 0, sink: 0 }, strideLength(speed), motion, 1 / 60);
      // How the feet would be on level ground if the body did not lean.
      Object.assign(flat, { leanForward: 0, leanSide: 0, drop: 0 });
      motion.write(pose, out, 0), motion.write(flat, level, 0);
      const bone = (b: number) => Math.hypot(...joint(b).map((v, k) => v - joint(b + 1)[k]!));
      const long = [14, 15, 18, 19].map(bone);
      if (!process.env.PLAIN) {
        legs.plant(out, 0, (b, into) => motion.jointAt("m", b, out, 0, into), {
          ...pose, base: pose.y, heading: (faces * Math.PI) / 180, slope: stand.pitch, stride, pace: strideLength(speed),
          gait: air > 0.1 ? "air" : speed < 0.25 ? "still" : "moving", under: (a, b, ahead) => stand.under(a, b, ahead),
        }, 1 / 60);
      }
      seen.stretch.push(...[14, 15, 18, 19].map((b, k) => Math.abs(bone(b) - long[k]!)));
      const steady = Math.hypot(walker.x - x, walker.z - z) > 1.5 && speed > 0.8;
      if (steady) seen.jolt.push(Math.abs(pose.y - body.was - body.rise) || 0);
      [body.rise, body.was] = [pose.y - body.was, pose.y];
      for (const [k, leg] of LEGS.entries()) {
        const foot = feet[k]!;
        const [ax, ay, az] = joint(leg + 2), [bx, by, bz] = joint(leg + 3);
        const [flatAnkle, flatBall] = [joint(leg + 2, level)[1], joint(leg + 3, level)[1]];
        if (steady) {
          // The ball carries the foot from the moment it is flat until the toes leave.
          const since = (stride + k / 2) % 1;
          // The side of a heap can be steeper than any foot can stand.
          const change = Math.abs(sole(bx, bz) - sole(ax, az));
          const brink = name === "heap" && change > 0.14;
          if (brink) seen.brink++;
          else if (flatBall < 0.02 && since > 0.1 && since < 0.7) {
            seen.ball.push(by - flatBall - sole(bx, bz));
            seen.slide.push(Math.hypot(bx - foot.x, bz - foot.z) || 0);
          }
          // On the way up a heel may hang over the edge of a step.
          if (change < 0.06 && flatBall < 0.02 && flatAnkle < 0.112 && since > 0.1 && since < 0.7) seen.heel.push(ay - flatAnkle - sole(ax, az));
          if (since >= 0.7) seen.swing.push(by - sole(bx, bz));
          seen.kick.push(Math.abs(by - 2 * foot.was + foot.before) || 0);
        }
        Object.assign(foot, { before: foot.was, was: by, x: bx, z: bz });
      }
    }
    for (const list of Object.values(seen)) if (Array.isArray(list)) list.sort((a, b) => a - b);
    const at = (list: number[], share: number) => list[Math.min(Math.floor(list.length * share), list.length - 1)] ?? NaN;
    const cm = (list: number[], share: number) => (at(list, share) * 100).toFixed(1);
    const row = `snow ${snow} ${name}, pace ${pace}: ball ${cm(seen.ball, 0.05)} to ${cm(seen.ball, 0.95)}, heel ${cm(seen.heel, 0.05)} to ${cm(seen.heel, 0.95)}, swinging ${cm(seen.swing, 0.03)}, kicks ${cm(seen.kick, 0.98)} / ${cm(seen.kick, 1)}, slides ${cm(seen.slide, 0.9)}, jolt ${cm(seen.jolt, 1)}, bones ${cm(seen.stretch, 1)} cm, ${seen.ball.length} looks, ${seen.brink} on a brink`;
    rows.push(row);
    // Faster feet may be a little further off. The side of a heap in snow is a ledge that people drop from.
    const drop = name === "heap" && snow > 0;
    if (seen.ball.length < 20 || at(seen.ball, 0.05) < [-0.03, -0.03, -0.045][pace] || at(seen.ball, 0.95) > (drop ? 0.08 : 0.03) || at(seen.heel, 0.05) < -0.03 || at(seen.heel, 0.95) > 0.03
      || at(seen.swing, 0.03) < -0.02 || at(seen.stretch, 1) > 0.002 || (!drop && (at(seen.kick, 0.98) > [0.05, 0.07, 0.08][pace] || at(seen.jolt, 1) > 0.02))) wrong.push(row);
  }
  if (process.env.SAVE) writeFileSync(`${process.env.SAVE}-feet-${snow}.txt`, rows.join("\n"));
  expect(wrong).toEqual([]);
});
