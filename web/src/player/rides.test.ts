import { expect, test } from "vitest";
import { liftDoors, Lifts } from "../interiors/lifts";
import { hasReached } from "../nav/reached";
import { Follow } from "./route";
import { floors, plan, site, walls } from "./site.testkit";
import { fronts, buildings, nav, terrain } from "./walkers.testkit";
import { openGround } from "../nav";
import { TICK } from "./walker";

/**
 * A lift and the height of one of its floors, and a place that the way from there leads to over that lift. Lift 11 is left out: on the
 * floor at 4.29 its doors are drawn 1.4 m from where the way ends, so nobody is taken there yet.
 */
const WAYS: [lift: number, from: number, to: string][] = [[12, -1.12, "AD"], [12, 3.81, "MFH"], [5, -0.16, "MTH"], [5, 8.93, "MTH"], [9, 8.93, "AB"], [15, -1.46, "AU"], [10, 1.94, "AD"], [1, 0.85, "CC"]];

test("whoever is led over a lift waits for it, rides and gets to their place", async () => {
  const { walker } = await site(0);
  const ground = (x: number, z: number) => terrain.heightAt(x, z);
  Object.assign(nav, { rooms: { floorAt: floors.floorAt, between: walls.between, near: walls.near }, open: openGround(buildings, ground, fronts) });
  const wrong: string[] = [];
  let rides = 0;
  for (const [lift, from, to] of WAYS) {
    const at = plan.lifts[lift]!;
    // The nearest ways there that go over this lift, from free spots on that floor.
    const start = Array.from({ length: 24 }, (_, k) => [2.4 * k, 5 + (k % 5) * 2.5] as const).map(([turn, far]) => ({ x: at.x + Math.sin(turn) * far, y: from, z: at.z + Math.cos(turn) * far }))
      .find(({ x, z }) => Math.abs((floors.floorAt(x, z, from) ?? 99) - from) < 0.4 && !walls.near(x, z, from, 0.5).length);
    const ways = start ? [true, false].map((stepFree) => nav.route(start, to, { preferIndoor: true, stepFree }, ground)) : [];
    const points = ways.map((way) => way?.steps.flatMap((s) => s.points) ?? []).find((line) => line.some((p, i) => i && Math.abs(p.y - line[i - 1]!.y) > 1.5 && Math.hypot(p.x - at.x, p.z - at.z) < 0.8));
    if (!start || !points) {
      wrong.push(`lift ${lift} from ${from}: no way over it to ${to}`);
      continue;
    }
    const lifts = new Lifts(plan, floors, liftDoors(plan));
    const follow = new Follow(points);
    walker.place(start.x, start.z, 0, start.y);
    for (let t = 0, input = follow.next(walker.x, walker.z, walker.y, walker.indoors); input && t < 60 * 400 && !hasReached(to, walker.x, walker.z); input = follow.next(walker.x, walker.z, walker.y, walker.indoors), t++) {
      walker.step(input, { speed: 1, sprint: true });
      const out = lifts.update(TICK, walker, points);
      if (!out) continue;
      rides++;
      walker.place(out.x, out.z, out.heading, out.y);
    }
    if (!hasReached(to, walker.x, walker.z)) wrong.push(`lift ${lift} from ${from} to ${to}: stops at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`);
  }
  if (process.env.TELL) console.log(`RUNS ${WAYS.length} ways, ${rides} rides`);
  expect(wrong).toEqual([]);
  expect(rides).toBeGreaterThan(WAYS.length - 1);
}, 60_000);
