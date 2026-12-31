import { describe, expect, test } from "vitest";
import { furthest, hips, lean, play, shake, turning, type Key, type Picture, type Screen } from "./feel.testkit";
import { STAND, TICK, type Input } from "./walker";
import { campus } from "./walkers.testkit";

/** What a player feels, measured on flat ground. In brackets: the same number before these tests existed. */

const AHEAD = [0, 1] as const, BACK = [0, -1] as const, RIGHT = [1, 0] as const;
const PLAYS: Record<string, [Key[], number]> = {
  "a jog": [[{ at: 0.5, to: AHEAD }, { at: 2.5 }], 4],
  "a sprint": [[{ at: 0.5, to: AHEAD, pace: 2 }, { at: 3 }], 4.5],
  "a tap": [[{ at: 0.5, to: AHEAD }, { at: 0.62 }], 1.5],
  "a half turn at a sprint": [[{ at: 0.5, to: AHEAD, pace: 2 }, { at: 3, to: BACK, pace: 2 }], 5],
  "a sharp turn at a sprint": [[{ at: 0.5, to: AHEAD, pace: 2 }, { at: 3, to: RIGHT, pace: 2 }], 4.5],
  "off to behind": [[{ at: 0.5, to: BACK }], 2],
  "a jump on the spot": [[{ at: 0.5, jump: true }], 2],
  "a jump at a sprint": [[{ at: 0.5, to: AHEAD, pace: 2 }, { at: 3, to: AHEAD, pace: 2, jump: true }], 5],
};
const cm = (metres: number) => (metres * 100).toFixed(1);
const after = (pictures: Picture[], from: number, holds: (p: Picture) => boolean) => pictures.find((p) => p.t > from && holds(p))!.t - from;

test("speed comes and goes smoothly, and still at once", async () => {
  const { walker } = await campus({ bare: true, heightAt: () => 0 });
  const run = (input: Input, seconds: number) => Array.from({ length: Math.round(seconds / TICK) }, () => (walker.step(input, { speed: 1, sprint: true }), walker.x));
  walker.place(0, 0, 90);
  const xs = [0, 0, 0, ...run({ angle: 64, push: 15, pace: 2, jump: false }, 1.5), ...run(STAND, 1.2)];
  const speeds = xs.slice(1).map((x, i) => (x - xs[i]!) / TICK);
  const pushes = speeds.slice(1).map((v, i) => (v - speeds[i]!) / TICK);
  const jerk = Math.max(...pushes.slice(1).map((a, i) => Math.abs(a - pushes[i]!) / TICK));
  const [first, most] = [xs.findIndex((x) => x > 0.002) - 2, speeds.findIndex((v) => v > 0.9 * 5.8) - 1];
  console.log(`moves after ${first} ticks, 90% of a sprint after ${most}, jerk ${jerk.toFixed(0)} m/s3`);
  expect(first).toBeLessThanOrEqual(2);
  expect(most).toBeLessThanOrEqual(36);
  expect(jerk).toBeLessThan(260); // (720)
});

test("turning round begins at once and takes time", () => {
  const pictures = play(...PLAYS["a half turn at a sprint"]!);
  const { heading } = pictures.findLast((p) => p.t < 3)!;
  const turned = (p: Picture) => Math.abs(((p.heading - heading + 540) % 360) - 180);
  const [begins, done, most] = [after(pictures, 3, (p) => turned(p) > 18), after(pictures, 3, (p) => turned(p) > 162), Math.max(...turning(pictures))];
  console.log(`begins after ${begins.toFixed(2)} s, done after ${done.toFixed(2)} s, at most ${most.toFixed(0)} degrees/s`);
  expect(begins).toBeLessThan(0.2); // (0.63)
  expect(done).toBeLessThan(0.75);
  expect(most).toBeLessThan(650); // (1944)
});

test.each(["usual", "fast", "uneven", "busy"] as const)("the legs go evenly in a steady jog on a screen that is %s", (screen) => {
  const steady = play([{ at: 0, to: AHEAD }], 3, screen).filter((p) => p.t > 2);
  const rates = steady.slice(1).map((p, i) => (p.stride - steady[i]!.stride) / p.dt);
  const off = Math.max(...rates) / Math.min(...rates) - 1;
  console.log(`${screen}: strides per second differ by ${(off * 100).toFixed(2)}%`);
  expect(off).toBeLessThan(0.01); // (on a fast screen the legs stood still in every second picture)
});

test.each(["usual", "fast", "uneven", "busy"] as const)("the person does not shake in the picture on a screen that is %s", (screen) => {
  for (const name of ["a jog", "a half turn at a sprint", "a sharp turn at a sprint"]) {
    const most = shake(play(...PLAYS[name]!, screen));
    console.log(`${screen}, ${name}: ${cm(most)} cm`);
    expect(most, name).toBeLessThan(0.05);
  }
});

describe.each([["usual", 0.2], ["fast", 0.16]] as [Screen, number][])("on a screen that is %s", (screen, limit) => {
  test.each(["m", "f"] as const)("no joint of %s jumps from one picture to the next", (sex) => {
    for (const [name, [keys, ends]] of Object.entries(PLAYS)) {
      const { metres, joint, t } = furthest(play(keys, ends, screen, sex));
      console.log(`${screen}, ${sex}, ${name}: ${cm(metres)} cm, joint ${joint} at ${t.toFixed(2)} s`);
      expect(metres, name).toBeLessThan(limit); // (0.48)
    }
  });
});

test.each(["m", "f"] as const)("the hips of %s stay up when a sprint begins", (sex) => {
  const lowest = Math.min(...play(...PLAYS["a sprint"]!, "usual", sex).filter((p) => p.t < 2.9).map(hips));
  console.log(`${sex}: ${cm(lowest)} cm`);
  expect(lowest).toBeGreaterThan(0.7);
});

test.each(["m", "f"] as const)("%s leans as little as people do, and more only in the first steps and after a jump", (sex) => {
  const mean = (list: number[]) => list.reduce((sum, v) => sum + v, 0) / list.length;
  for (const [name, pace, from, to] of [["a walk", 0, 1, 7], ["a jog", 1, 5, 11], ["a sprint", 2, 9, 15]] as const) {
    const pictures = play([{ at: 0.5, to: AHEAD, pace }, { at: 4, to: AHEAD, pace, jump: true }], 6, "usual", sex);
    const between = (a: number, b: number) => pictures.filter((p) => p.t > a && p.t < b).map(lean);
    const [begins, steady, jumps] = [Math.max(...between(0.5, 1.5)), between(2, 4), Math.max(...between(4, 6))];
    console.log(`${sex}, ${name}: ${mean(steady).toFixed(1)} degrees, at most ${Math.max(...steady).toFixed(1)}; ${begins.toFixed(1)} in the first second, ${jumps.toFixed(1)} in and after a jump`);
    expect(mean(steady), name).toBeGreaterThan(from);
    expect(mean(steady), name).toBeLessThan(to);
    expect(Math.max(...steady), name).toBeLessThan(to + 4);
    expect(begins, name).toBeLessThan(26);
    expect(jumps, name).toBeLessThan(32);
  }
});

test.each(["m", "f"] as const)("the hands of %s stay below the chin in a jump", (sex) => {
  for (const [name, pace] of [["on the spot", null], ["at a walk", 0], ["at a jog", 1], ["at a sprint", 2]] as const) {
    let near = Infinity;
    for (const at of [3, 3.12, 3.25]) {
      const pictures = play(pace === null ? [{ at, jump: true }] : [{ at: 0.5, to: AHEAD, pace }, { at, to: AHEAD, pace, jump: true }], 4.2, "usual", sex);
      for (const { joints, heading, t, grounded } of pictures) {
        if (t < at || grounded) continue;
        const angle = (heading * Math.PI) / 180;
        // The mouth is 10 cm before the joint of the head, and fingers reach 18 cm beyond the joint of the hand.
        const [x, y, z] = [joints[15]! + Math.sin(angle) * 0.1, joints[16]! + 0.02, joints[17]! - Math.cos(angle) * 0.1];
        for (const hand of [9 * 3, 13 * 3]) near = Math.min(near, Math.hypot(joints[hand]! - x, joints[hand + 1]! - y, joints[hand + 2]! - z));
      }
    }
    console.log(`${sex}, a jump ${name}: the hands stay ${cm(near)} cm from the mouth`);
    expect(near, name).toBeGreaterThan(0.26);
  }
});

test.each(["slow", "usual", "fast", "busy"] as const)("a jump bends the knees, leaves the ground soon and lands softly on a screen that is %s", (screen) => {
  for (const name of ["a jump on the spot", "a jump at a sprint"]) {
    const [keys, ends] = PLAYS[name]!;
    const pressed = keys.at(-1)!.at;
    const pictures = play(keys, ends, screen);
    const usual = Math.min(...pictures.filter((p) => p.t < pressed && p.t > pressed - 0.4).map(hips));
    const off = pictures.findIndex((p) => p.t > pressed && !p.grounded);
    expect(off, `${name}: the press got lost`).toBeGreaterThan(0);
    const lands = pictures.findIndex((p, i) => i > off && p.grounded);
    // The knees are bent most when the feet leave the ground, so the hips are measured from the feet.
    const before = usual - Math.min(...pictures.filter((p) => p.t > pressed && p.t < pictures[off]!.t + 0.05).map((p) => hips(p) - p.y));
    const give = usual - Math.min(...pictures.slice(lands).filter((p) => p.t < pictures[lands]!.t + 0.35).map(hips));
    const high = Math.max(...pictures.slice(off, lands).map((p) => p.y));
    const waits = pictures[off]!.t - pressed;
    console.log(`${screen}, ${name}: off after ${waits.toFixed(3)} s, ${cm(high)} cm high, knees bend ${cm(before)} cm before and ${cm(give)} cm after`);
    expect(waits).toBeLessThan(0.14);
    expect(high).toBeGreaterThan(0.4);
    expect(high).toBeLessThan(0.5);
    if (name === "a jump on the spot") expect(before).toBeGreaterThan(0.08); // (0.03)
    expect(give).toBeGreaterThan(0.05); // (0.01)
    expect(give).toBeLessThan(0.25);
  }
});
