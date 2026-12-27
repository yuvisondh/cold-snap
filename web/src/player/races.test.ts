import { writeFileSync } from "node:fs";
import { Vector3 } from "three/webgpu";
import { expect, test, vi } from "vitest";
import { challengeFor } from "../game";
import { Follow } from "./route";
import { site } from "./site.testkit";
import { turn } from "./walker";
import { nav } from "./walkers.testkit";

// These run a hundred races, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 240000 });

/**
 * Places where the way itself goes through a wall beside the door, so that no camera can follow (see doors.test.ts).
 * Take a line out once data/fetch_paths.py leads through the door there.
 */
const THROUGH_WALLS: readonly (readonly [number, number])[] = [];
const waits = (x: number, z: number) => THROUGH_WALLS.some(([wx, wz]) => Math.hypot(x - wx, z - wz) < 4);

const FULL = { speed: 1, sprint: true };
const DAY = 86_400_000;
const FROM = Date.parse("2026-12-26T18:00:00Z");

test.each([0, 0.2])("the runner stays in sight in all races of the next 60 days, with %s m of snow", async (snow) => {
  const { walker, view, camera, heightAt, between } = await site(snow);
  const inner = view as unknown as Record<string, number>;
  /** From the person to the camera, as the view sees it: turning the view with the mouse is not a jump. */
  const offset = () => {
    const [x, z] = [camera.position.x - walker.x, camera.position.z - walker.z];
    const [cos, sin] = [Math.cos(view.yaw), Math.sin(view.yaw)];
    return new Vector3(x * cos + z * sin, camera.position.y - walker.y, z * cos - x * sin);
  };
  const state = () => `reach ${inner.reach!.toFixed(2)} swing ${inner.swing!.toFixed(2)} rise ${inner.rise!.toFixed(2)} side ${inner.shoulder!.toFixed(2)} yaw ${((view.yaw * 180) / Math.PI).toFixed(0)} to ${walker.heading.toFixed(0)} camera ${camera.position.toArray().map((v) => v.toFixed(1)).join(", ")}`;
  const problems: string[] = [];
  const waiting: string[] = [];
  const short: string[] = [];
  const report = (text: string) => (waits(walker.x, walker.z) ? waiting : problems).push(`${text} at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)} ${walker.indoors ? "inside" : "outside"} | ${state()}`);
  const seen = { frames: 0, hidden: 0, jumps: 0, steered: 0, raised: 0 };
  for (let day = 0; day < 60; day++) {
    const { from, to, number } = challengeFor(FROM + day * DAY);
    const route = nav.route(from.id === "STATION" ? from.id : { x: from.x, z: from.z }, to.id, { preferIndoor: false, stepFree: false }, heightAt)!;
    const points = route.steps.flatMap((s) => s.points);
    walker.place(from.x, from.z, 0, from.y);
    view.snap(walker);
    const follow = new Follow(points, 2);
    let hidden = 0;
    let last = offset();
    for (let i = 0; i < 60 * 400; i++) {
      const input = follow.next(walker.x, walker.z);
      if (!input) break;
      walker.step(input, FULL);
      if (i % 2) continue;
      // Every other race is steered with the mouse, the rest walk by themselves. The other snow depth swaps them.
      const steered = (day + Number(snow > 0)) % 2 === 0;
      const away = (turn((view.yaw * 180) / Math.PI, (input.angle / 256) * 360) * Math.PI) / 180;
      view.update(1 / 30, walker, { turn: steered ? Math.max(-0.2, Math.min(0.2, away * 0.5)) : 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: !steered });
      const why = view.seesPerson ? between() : "camera in the head";
      const now = offset();
      const jump = i > 1 ? now.distanceTo(last) : 0;
      if (jump > 0.6) seen.jumps++, report(`race ${number} ${from.id} to ${to.id}: jumps ${jump.toFixed(2)} m`);
      last = now;
      hidden = why ? hidden + 1 / 30 : 0;
      seen.frames++;
      if (why) seen.hidden++;
      if (steered) seen.steered++;
      if (steered && inner.rise! > 0.09) seen.raised++;
      if (Math.abs(hidden - 0.3) < 0.01) report(`race ${number} ${from.id} to ${to.id}: ${why}`);
    }
    const end = points.at(-1)!;
    const left = Math.hypot(end.x - walker.x, end.z - walker.z);
    if (left > 3 && !waits(walker.x, walker.z)) short.push(`race ${number} ${from.id} to ${to.id}: ${left.toFixed(0)} m short at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`);
  }
  if (process.env.SAVE) writeFileSync(`${process.env.SAVE}-${snow}.txt`, `${JSON.stringify({ ...seen, waiting: waiting.length })}\n${problems.join("\n")}\nwaiting\n${waiting.join("\n")}`);
  expect([...problems, ...short]).toEqual([]);
  // Looking down from above is for tight places. A quick hand at a corner must not make the view nod.
  expect(seen.raised / seen.steered).toBeLessThan(0.005);
});
