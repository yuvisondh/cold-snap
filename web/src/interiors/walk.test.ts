import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import { isIndoors, STATION, type Nav } from "../nav";
import { lineOf } from "../nav/graph";
import { campus, nav, terrain } from "../player/walkers.testkit";
import { Follow } from "../player/route";
import type { Walker } from "../player/walker";
import { Floors, type Plan } from "./plan";
import { Shell } from "./shell";
import type { Sheet } from "./sheet";
import { solidsOf } from "./solids";

const FULL = { speed: 1, sprint: true };
const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
const floors = new Floors(plan.pieces);
const heights = new Map(plan.nodes);
let walker: Walker;

beforeAll(async () => {
  // Nothing is drawn here, so the pictures can stay away.
  const shell = new Shell(plan, floors, { ground: (x, z) => terrain.heightAt(x, z), sheet: {} as Sheet, names: new Map(), simple: false, slush: () => 0 });
  ({ walker } = await campus({ floorAt: floors.floorAt, solids: solidsOf(plan, shell.blocks()) }));
}, 60000);

/** Walks a line and says where it ended, how much of the way was inside, and whether the person was ever put back. */
function walk(points: { x: number; z: number }[], y: number, pace: 0 | 1 | 2) {
  const follow = new Follow(points, pace);
  walker.place(points[0]!.x, points[0]!.z, 0, y);
  let [ticks, inside, rescued] = [0, 0, 0];
  for (let input = follow.next(walker.x, walker.z); input && ticks < 60 * 600; input = follow.next(walker.x, walker.z), ticks++) {
    walker.step(input, FULL);
    if (walker.indoors) inside++;
    if (walker.teleported) rescued++;
  }
  const end = points.at(-1)!;
  return { off: Math.hypot(end.x - walker.x, end.z - walker.z), left: follow.left, share: inside / Math.max(ticks, 1), rescued, seconds: ticks / 60 };
}

test("every indoor line can be walked, slopes and stairs both ways without leaving its floor", { timeout: 240000 }, () => {
  const wrong: string[] = [];
  nav.edges.forEach((e, i) => {
    if (e.in === undefined || e.on === "elevator" || e.m < 0.5 || !heights.has(e.a) || !heights.has(e.b)) return;
    const line = lineOf(nav.nodes, e).map(([x, z]) => ({ x, z }));
    for (const [points, from, to] of [[line, e.a, e.b], [line.toReversed(), e.b, e.a]] as const) {
      // Level corridors are the same both ways.
      if (from === e.b && Math.abs(heights.get(e.a)! - heights.get(e.b)!) < 0.1) continue;
      const { off, share, rescued } = walk(points, heights.get(from)!, 2);
      const y = heights.get(to)!;
      if (off > 1.2 || Math.abs(walker.y - y) > 0.6 || share < 0.98 || rescued) {
        wrong.push(`${e.in} edge ${i} (${e.kind}, ${e.m} m) from ${from}: ${off.toFixed(1)} m short at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}, floor ${y}, inside ${(share * 100).toFixed(0)} %, rescued ${rescued}`);
      }
    }
  });
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong.length).toBe(0);
});

const JOURNEYS: [string, string, number][] = [["BI", "OO", 0.5], [STATION, "ICT", 0.1], ["ICT", "TFDL", 0.3], ["SS", "MSC", 0.5], ["AD", "SH", 0.8]];

test.each(JOURNEYS)("walks from %s to %s, mostly indoors", { timeout: 60000 }, (from, to, least) => {
  const route = nav.route(from, to, { preferIndoor: true, stepFree: false }, (x, z) => terrain.heightAt(x, z))!;
  const points = route.steps.flatMap((s) => s.points);
  const start = nav.nearest(points[0]!.x, points[0]!.z);
  const { off, share, rescued, seconds } = walk(points, heights.get(start) ?? points[0]!.y, 2);
  console.log(`${from} to ${to}: ${route.metres.toFixed(0)} m, ${seconds.toFixed(0)} s, ${(share * 100).toFixed(0)} % inside, planned ${(route.indoorShare * 100).toFixed(0)} %`);
  expect(off).toBeLessThan(3);
  expect(rescued).toBe(0);
  expect(share).toBeGreaterThan(least);
});

test("what the graph calls indoors is where the floor is", { timeout: 60000 }, () => {
  const wrong: string[] = [];
  const check = (graph: Nav) => graph.edges.forEach((e, i) => {
    if (e.on === "elevator") return;
    const line = lineOf(graph.nodes, e);
    for (let k = 1; k < line.length; k++) {
      const [[ax, az], [bx, bz]] = [line[k - 1]!, line[k]!];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
      for (let s = 0; s <= n; s++) {
        const [x, z] = [ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n];
        const ground = terrain.heightAt(x, z);
        if (e.in === undefined) {
          // The map ends some outdoor paths at a door mark up to a few metres inside the building.
          const nearDoor = plan.doors.some((d) => Math.hypot(d.x - x, d.z - z) < 7);
          if (!nearDoor && e.kind !== "stairs" && !e.layer && floors.floorAt(x, z, ground) !== null) wrong.push(`outdoor edge ${i} at ${x.toFixed(0)}, ${z.toFixed(0)} is inside`);
        } else if (heights.has(e.a) && !plan.doors.some((d) => Math.hypot(d.x - x, d.z - z) < 1.5) && !isIndoors(graph, x, z, !!e.layer || e.on === "tunnel")) {
          wrong.push(`indoor edge ${i} (${e.in}) at ${x.toFixed(0)}, ${z.toFixed(0)} counts as outdoors`);
        }
      }
    }
  });
  check(nav);
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong.length).toBe(0);
});
