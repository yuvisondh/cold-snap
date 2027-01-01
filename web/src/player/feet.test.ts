import { writeFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { POSE, type Pose } from "../crowd/motion";
import { motion } from "../crowd/stage.testkit";
import { Gait } from "./gait";
import { rest, type Limbs } from "./leap";
import { Legs } from "./legs";
import { Moves } from "./moves";
import { floors, heapAt, heaps, heightAt, site } from "./site.testkit";
import { sinkIn, Stand } from "./stand";
import { STAND } from "./walker";

vi.setConfig({ testTimeout: 120000 });

/** A large heap in the parking lot, wherever the map has it now. */
const [hx, hz, wide] = heaps.filter((h) => h[2] > 2).reduce((a, b) => (Math.hypot(a[0] - 160, a[1] + 57) < Math.hypot(b[0] - 160, b[1] + 57) ? a : b));
/** Where feet have a hard time: start, end, and the height of the floor indoors. The stairs are real ones, both ways. */
const WAYS: Record<string, [x: number, z: number, toX: number, toZ: number, y?: number]> = {
  "wide stairs up": [382.6, 778.9, 421.6, 786.5], "wide stairs down": [421.6, 786.5, 382.6, 778.9],
  "campus stairs up": [-178.2, -228.0, -178.2, -219.4], "campus stairs down": [-178.2, -219.4, -178.2, -228.0],
  "inner stairs up": [-160.99, -32.23, -170.94, -26.6, 2.05], "inner stairs down": [-170.94, -26.6, -160.99, -32.23, 4.71],
  paving: [60, -20, 67, -7.9], lawn: [-60, -10, -60, 4], "lawn to path": [-29, -4, -40.4, -4],
  "heap up": [hx - wide - 3.4, hz, hx + 1.2, hz], "heap down": [hx + 1.2, hz, hx - wide - 3.4, hz],
};
const STARTS = 12;
/** Frames in a row, 60 a second, that a foot may be higher than the limit above the ground it should stand on, and how high at most. */
const [HANGS, HIGH] = [2, 0.17];
/** Indoors people walk on a slope through the middle of the steps. As deep as before the feet had weight: 5.5 cm at a walk upstairs. */
const SLOPED = -0.055;
/** Known cases with one frame more. The foot comes down late over the edge of a step, a curb or a heap: 12.7 cm, 13.0, 9.7 and 10.2. */
const LATE = ["campus stairs down, pace 1", "heap up, pace 1", "heap down, pace 0", "heap down, pace 2"];
/** Bones of the left and the right leg. */
const LEGS = [14, 18];

const limbs = {} as Limbs;
rest(limbs);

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
  /** Metres that the tips of the toes come to lie below the ball of the foot, when they lie level in the pose without the ground. */
  const dips = (b: number, heading: number): number => {
    const ahead = [Math.sin(heading), 0, -Math.cos(heading)];
    const turned = (row: number) => [0, 1, 2].reduce((sum, col) => sum + out[b * 12 + row * 4 + col]! * [0, 1, 2].reduce((own, r) => own + level[b * 12 + r * 4 + col]! * ahead[r]!, 0), 0);
    return -turned(1) * 0.08;
  };
  const rows: string[] = [];
  const wrong: string[] = [];
  for (const [name, [x, z, tx, tz, y]] of Object.entries(WAYS)) for (const pace of [0, 1, 2] as const) {
    const heading = (Math.atan2(tx - x, z - tz) * 180) / Math.PI;
    const [ex, ez] = [Math.sin((heading * Math.PI) / 180), -Math.cos((heading * Math.PI) / 180)];
    /** Share of a stride until which a foot carries the body: longer at a walk. */
    const stands = pace ? 0.35 : 0.5;
    // Upwards the foot behind loses the step before it swings.
    const loose = name.endsWith("up") ? 0.09 : 0.06;
    const seen = { ball: [] as number[], heel: [] as number[], swing: [] as number[], kick: [] as number[], jolt: [] as number[], stretch: [] as number[], slide: [] as number[], hips: [] as number[], bob: [] as number[], tips: [] as number[], brink: 0, hang: 0, gap: 0, deep: 0 };
    // Whoever starts begins with a whole step. So every start is a little further on, to come to the edges at another moment of a stride.
    for (let start = 0; start < STARTS; start++) {
      const [sx, sz] = [x + (ex * start) / STARTS, z + (ez * start) / STARTS];
      walker.place(sx, sz, heading, y);
      stand.tick();
      const legs = new Legs(), moves = new Moves();
      const [gait, even] = [new Gait(motion), new Gait(motion)];
      moves.tick(walker, STAND);
      const [pose, flat] = [person(heading), person(heading)];
      const body = { was: NaN, rise: NaN, hip: NaN, sank: NaN };
      const feet = LEGS.map(() => ({ was: NaN, before: NaN, x: NaN, z: NaN, hangs: 0 }));
      for (let i = 0; i < 60 * 40 && Math.hypot(walker.x - x, walker.z - z) < Math.hypot(tx - x, tz - z); i++) {
        const input = { angle: Math.round((heading / 360) * 256) & 255, push: 15, pace, jump: false };
        walker.step(input, { speed: 1, sprint: true });
        stand.tick();
        moves.tick(walker, input);
        const { heading: faces, speed, stride, leanSide, leanForward, stumble, grounded } = walker;
        const now = { x: walker.x, y: stand.y + stand.rest + stand.sink, z: walker.z, heading: faces, speed, stride, leanSide, leanForward, stumble, sink: stand.sink, go: 0, pace: 0, reachL: 0, reachR: 0, dip: 0, fold: 0, twist: 0, look: 0, ...limbs };
        moves.read(now);
        gait.follow(pose, now, now.pace, 1 / 60);
        even.follow(flat, { ...now, y: 0, sink: 0 }, now.pace, 1 / 60);
        // How the feet would be on level ground if the body did not lean.
        Object.assign(flat, { leanForward: 0, leanSide: 0, drop: 0 });
        motion.write(pose, out, 0), motion.write(flat, level, 0);
        const bone = (b: number) => Math.hypot(...joint(b).map((v, k) => v - joint(b + 1)[k]!));
        const long = [14, 15, 18, 19].map(bone);
        const hip = joint(14)[1];
        if (!process.env.PLAIN) {
          legs.plant(out, 0, (b, into) => motion.jointAt("m", b, out, 0, into), {
            ...pose, base: pose.y, heading: (faces * Math.PI) / 180, slope: stand.pitch, stride, pace: now.pace, walls: walker.walls, reach: [now.reachL, now.reachR],
            gait: !grounded ? "air" : speed < 0.25 ? "still" : "moving", under: (a, b, ahead, any) => stand.under(a, b, ahead, any),
          }, 1 / 60);
        }
        seen.stretch.push(...[14, 15, 18, 19].map((b, k) => Math.abs(bone(b) - long[k]!)));
        const steady = Math.hypot(walker.x - sx, walker.z - sz) > [1.5, 2, 3][pace] && speed > 0.8;
        if (steady) seen.jolt.push(Math.abs(pose.y - body.was - body.rise) || 0);
        [body.rise, body.was] = [pose.y - body.was, pose.y];
        const sinks = hip - joint(14)[1];
        if (steady) seen.hips.push(sinks), seen.bob.push(Math.abs(sinks - body.hip - body.sank) || 0);
        [body.sank, body.hip] = [sinks - body.hip, sinks];
        for (const [k, leg] of LEGS.entries()) {
          const foot = feet[k]!;
          const [ax, ay, az] = joint(leg + 2), [bx, by, bz] = joint(leg + 3);
          // On the level floor before and after the stairs no foot goes into it, whether it stands or swings. Boots are 0.7 cm thicker than shoes.
          const flush = y !== undefined && [[ax, az], [bx + ex * 0.08, bz + ez * 0.08]].every(([px, pz]) => Math.abs(sole(px!, pz!) - sole(bx, bz)) < 0.005);
          if (flush) seen.deep = Math.max(seen.deep, sole(bx, bz) - by + 0.012, sole(ax, az) - ay + 0.107);
          const [flatAnkle, flatBall] = [joint(leg + 2, level)[1], joint(leg + 3, level)[1]];
          if (steady) {
            // The ball carries the foot from the moment it is flat until the toes leave.
            const since = (stride + k / 2) % 1;
            // The side of a heap can be steeper than any foot can stand.
            const change = Math.abs(sole(bx, bz) - sole(ax, az));
            const brink = name.startsWith("heap") && change > 0.14;
            if (brink) seen.brink++;
            else if (walker.grounded && flatBall < 0.02 && since > 0.1 && since < 0.7) {
                // On the way up it may leave the step early, when the leg behind runs out of length, but never go through it.
              const off = by - flatBall - sole(bx, bz);
              seen.ball.push(since < stands ? off : Math.min(off, 0));
              // How long a foot that should carry the body hangs over the ground.
              foot.hangs = since < stands && off > loose ? foot.hangs + 1 : 0;
              seen.hang = Math.max(seen.hang, foot.hangs);
              if (since < stands) seen.gap = Math.max(seen.gap, off);
              const [ex, ez] = [Math.sin((faces * Math.PI) / 180) * 0.08, -Math.cos((faces * Math.PI) / 180) * 0.08];
              if (Math.abs(sole(bx + ex, bz + ez) - sole(bx, bz)) < 0.005 && change < 0.005) seen.tips.push(dips(leg + 3, (faces * Math.PI) / 180));
              seen.slide.push(Math.hypot(bx - foot.x, bz - foot.z) || 0);
            }
            // On the way up a heel may hang over the edge of a step.
            if (change < 0.06 && flatBall < 0.02 && flatAnkle < 0.112 && since > 0.1 && since < stands) seen.heel.push(ay - flatAnkle - sole(ax, az));
            if (since >= 0.7) seen.swing.push(by - sole(bx, bz));
            seen.kick.push(Math.abs(by - 2 * foot.was + foot.before) || 0);
          }
          Object.assign(foot, { before: foot.was, was: by, x: bx, z: bz });
        }
      }
    }
    for (const list of Object.values(seen)) if (Array.isArray(list)) list.sort((a, b) => a - b);
    const at = (list: number[], share: number) => list[Math.min(Math.floor(list.length * share), list.length - 1)] ?? NaN;
    const cm = (list: number[], share: number) => (at(list, share) * 100).toFixed(1);
    const row = `snow ${snow} ${name}, pace ${pace}: ball ${cm(seen.ball, 0.05)} to ${cm(seen.ball, 0.95)}, heel ${cm(seen.heel, 0.05)} to ${cm(seen.heel, 0.95)}, swinging ${cm(seen.swing, 0.03)}, kicks ${cm(seen.kick, 0.98)} / ${cm(seen.kick, 1)}, slides ${cm(seen.slide, 0.9)}, jolt ${cm(seen.jolt, 1)}, hips ${cm(seen.hips, 0.98)} bob ${cm(seen.bob, 0.98)}, toes ${cm(seen.tips, 0.98)}, bones ${cm(seen.stretch, 1)} cm, hangs ${seen.hang} frames, ${(seen.gap * 100).toFixed(1)} cm at most, ${(seen.deep * 100).toFixed(1)} deep, ${seen.ball.length} looks, ${seen.brink} on a brink`;
    rows.push(row);
    if (seen.ball.length < 60 || at(seen.ball, 0.05) < (y === undefined ? -0.045 : SLOPED) || seen.deep > 0.02 || at(seen.ball, 0.95) > loose || at(seen.heel, 0.05) < -0.03 || at(seen.heel, 0.95) > loose || at(seen.swing, 0.03) < -0.02
      || at(seen.kick, 0.98) > [0.05, 0.06, 0.08][pace] || at(seen.bob, 0.98) > 0.03 || at(seen.jolt, 1) > 0.025 || at(seen.stretch, 1) > 0.002 || at(seen.tips, 0.98) > 0.02
      || seen.gap > HIGH || seen.hang > HANGS + Number(LATE.includes(`${name}, pace ${pace}`))) wrong.push(row);
  }
  if (process.env.SAVE) writeFileSync(`${process.env.SAVE}-feet-${snow}.txt`, rows.join("\n"));
  expect(wrong).toEqual([]);
});
