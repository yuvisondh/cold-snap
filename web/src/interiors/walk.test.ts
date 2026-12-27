import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { Weather } from "../contracts";
import { raceBetween, startRun, type Run } from "../game";
import { checkRun } from "../game/check";
import { openSave } from "../game/save";
import { isIndoors, STATION, type Nav } from "../nav";
import { lineOf } from "../nav/graph";
import { campus, nav, terrain } from "../player/walkers.testkit";
import { Follow } from "../player/route";
import { STAND, type Walker } from "../player/walker";
import { liftDoors, Lifts, rideTime } from "./lifts";
import { Builder, join, whole } from "./build";
import { Edge, Floors, heightOf, sight, type Plan } from "./plan";
import { Shell } from "./shell";
import { solidsOf } from "./solids";

const FULL = { speed: 1, sprint: true };
const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
const floors = new Floors(plan.pieces);
const heights = new Map(plan.nodes);
let walker: Walker;

beforeAll(async () => {
  const shell = new Shell(plan, floors, { ground: (x, z) => terrain.heightAt(x, z), names: new Map(), simple: false, slush: () => 0 });
  ({ walker } = await campus({ floorAt: floors.floorAt, solids: solidsOf(plan, shell.blocks()) }));
}, 60000);

/** Walks a line and says where it ended, how much of the way was inside, how high it went, and whether the person was ever put back. */
function walk(points: { x: number; z: number }[], y: number, pace: 0 | 1 | 2) {
  const follow = new Follow(points, pace);
  walker.place(points[0]!.x, points[0]!.z, 0, y);
  let [ticks, inside, rescued, top] = [0, 0, 0, -Infinity];
  for (let input = follow.next(walker.x, walker.z); input && ticks < 60 * 600; input = follow.next(walker.x, walker.z), ticks++) {
    walker.step(input, FULL);
    // A few mapped lines end one or two steps outside their door.
    if (walker.indoors || plan.doors.some((d) => Math.hypot(d.x - walker.x, d.z - walker.z) < 2.3)) inside++;
    if (walker.teleported) rescued++;
    top = Math.max(top, walker.y);
  }
  const end = points.at(-1)!;
  return { off: Math.hypot(end.x - walker.x, end.z - walker.z), left: follow.left, share: inside / Math.max(ticks, 1), rescued, top, seconds: ticks / 60 };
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

type XZ = [x: number, z: number];
/** From the ground floor of one building over the bridge to the next. The parkade's own stairs are not on the map. */
const BRIDGES: [string, floor: number, ...XZ[]][] = [
  ["Hunter Student Commons to the library", 6.15, [0.87, 21.68], [-1.5, 28.2], [-41.67, 46.9], [-64.71, 54.61]],
  ["Craigie Hall to the Arts Parkade", 2.93, [-54.24, 175.57], [-64.69, 181.48], [-70.92, 188.8], [-59.47, 224.51]],
];

test.each(BRIDGES)("the bridge from %s can be crossed both ways, stairs included", (_, floor, ...stops) => {
  const nodes = stops.map(([x, z]) => nav.nodes.findIndex((n) => n.x === x && n.z === z));
  const line = nodes.slice(1).flatMap((b, k) => {
    const e = nav.edges.find((e) => e.in !== undefined && [e.a, e.b].includes(b) && [e.a, e.b].includes(nodes[k]!))!;
    const points = lineOf(nav.nodes, e).map(([x, z]) => ({ x, z }));
    return e.a === nodes[k] ? points : points.toReversed();
  });
  const [low, high] = [nodes[0]!, nodes.at(-1)!].map((n) => heights.get(n)!) as [number, number];
  for (const [points, start, end] of [[line, low, high], [line.toReversed(), high, low]] as const) {
    const { off, share, rescued, top } = walk(points, start, 1);
    expect(off).toBeLessThan(1.2);
    expect(rescued).toBe(0);
    expect(share).toBeGreaterThan(0.98);
    expect(walker.y).toBeCloseTo(end, 0);
    expect(top).toBeCloseTo(floor, 1);
  }
});

test("walls meet at every corner, or daylight shows through", () => {
  const walls = plan.walls.filter(([, , , , , kind]) => kind === Edge.Inner || kind === Edge.Outer);
  const height = ([i]: (typeof walls)[number], x: number, z: number) => heightOf(plan.pieces[i]!, x, z);
  const open = walls.flatMap((wall) => ([[wall[1], wall[2]], [wall[3], wall[4]]] as const).filter(([x, z]) =>
    !plan.doors.some((d) => Math.hypot(d.x - x, d.z - z) < 2) && !walls.some((other) => {
      if (other === wall) return false;
      const [, ax, az, bx, bz] = other;
      const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
      return Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z) < 0.0011 && Math.abs(height(other, x, z) - height(wall, x, z)) < 1.5;
    })));
  expect(open).toEqual([]);
});

test("no doorway has a wall across it", () => {
  const side = (ax: number, az: number, bx: number, bz: number, x: number, z: number) => (bx - ax) * (z - az) - (bz - az) * (x - ax);
  const crossed = plan.doors.filter((d) => [-0.6, 0, 0.6].some((s) => {
    const [ax, az, bx, bz] = [-1.2, 2.6].flatMap((t) => [d.x + d.ax * t - d.az * s, d.z + d.az * t + d.ax * s]) as [number, number, number, number];
    return plan.walls.some(([i, x1, z1, x2, z2, kind]) => {
      const piece = plan.pieces[i]!;
      if (kind === 2 || kind === 4 || Math.abs((piece.y ?? piece.slope![2]) - d.y) > 1.5) return false;
      return side(ax, az, bx, bz, x1, z1) * side(ax, az, bx, bz, x2, z2) < 0 && side(x1, z1, x2, z2, ax, az) * side(x1, z1, x2, z2, bx, bz) < 0;
    });
  }));
  expect(crossed).toEqual([]);
});

test("rooms are drawn for people inside and never out on the street", () => {
  for (const e of nav.edges) {
    if (e.on === "elevator") continue;
    const line = lineOf(nav.nodes, e);
    const [ax, az] = line[0]!;
    const [bx, bz] = line[1]!;
    const [x, z] = [(ax + bx) / 2, (az + bz) / 2];
    const near = plan.doors.some((d) => Math.hypot(d.x - x, d.z - z) < 17);
    if (e.in === undefined && !near && !e.layer && e.kind !== "stairs") {
      expect(sight(floors, plan.doors, { x, y: terrain.heightAt(x, z) + 1.65, z }, false, 16), `path at ${x}, ${z}`).toBe("street");
    } else if (e.in !== undefined && heights.has(e.a) && line.length === 2 && e.kind !== "stairs" && !near) {
      const y = (heights.get(e.a)! + heights.get(e.b)!) / 2;
      if (floors.floorAt(x, z, y) !== null) expect(sight(floors, plan.doors, { x, y: y + 1.65, z }, false, 16)).toBe("room");
    }
  }
});

test("lifts take people to every floor and let them walk away", () => {
  const doors = liftDoors(plan);
  for (const door of doors) {
    const lifts = new Lifts(plan, floors, doors);
    let at: { x: number; y: number; z: number } = { x: door.x + door.ax * 0.4, y: door.y, z: door.z + door.az * 0.4 };
    const seen = new Set<number>();
    for (let n = 0; n < 4; n++) {
      const out = lifts.update(1.1, { ...at, indoors: true });
      if (!out) break;
      expect(floors.floorAt(out.x, out.z, out.y), `lift ${door.lift} at ${out.x}, ${out.y}, ${out.z}`).toBeCloseTo(out.y, 1);
      expect(lifts.update(1.1, { ...out, indoors: true })).toBeNull();
      seen.add(out.y);
      const back = doors.find((d) => d.lift === door.lift && d.y === out.y)!;
      at = { x: back.x + back.ax * 0.4, y: back.y, z: back.z + back.az * 0.4 };
    }
    expect(seen.size).toBe(plan.lifts[door.lift]!.stops.length);
  }
});

test("the light of a room reaches the picture as it was worked out", () => {
  const build = new Builder(() => [2, 1.5, 1, 0.25]);
  build.upright(["paint", 0xffffff], 0, 0, 1, 0, [0, 0], [1, 1]);
  const light = whole(join([build.done().get("paint")!])).getAttribute("indoor");
  expect([light.getX(0), light.getY(0), light.getZ(0), light.getW(0)]).toEqual([2, 1.5, 1, 0.25]);
});

test("no lift ride moves anyone further aside than a race allows", () => {
  const doors = liftDoors(plan);
  const wrong: string[] = [];
  for (const door of doors) for (const side of [-0.7, 0, 0.7]) for (const front of [0.35, 0.45, 0.8]) {
    if (Math.hypot(side, front) >= 0.85) continue;
    const from = { x: door.x + door.ax * front - door.az * side, y: door.y, z: door.z + door.az * front + door.ax * side, indoors: true };
    const out = new Lifts(plan, floors, doors).update(60, from, [], true)!;
    walker.place(out.x, out.z, out.heading, out.y);
    const aside = Math.hypot(walker.x - from.x, walker.z - from.z);
    if (aside > 1.6 || Math.abs(walker.y - out.y) > 0.3 || !walker.indoors) wrong.push(`lift ${door.lift} from ${door.y} to ${out.y}: ${aside.toFixed(2)} m aside, at height ${walker.y.toFixed(2)}`);
  }
  expect(wrong).toEqual([]);
});

test("in a race a ride takes longer than the stairs", () => {
  // One floor is about 4 m: stairs take some 8 s at a jog.
  expect(rideTime(0, 4, false)).toBe(1);
  expect(rideTime(0, 4, true)).toBe(7);
  expect(rideTime(8.9, 0, true)).toBe(10);
});

test("a race with a lift ride is recorded honestly and accepted", { timeout: 60000 }, () => {
  const race = raceBetween("AD", "MFH")!;
  const weather: Weather = { temperature: -25, feelsLike: -33, windSpeed: 4, windFrom: 270, cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth: 0.2, wetness: 0 };
  const points = nav.route({ x: race.from.x, z: race.from.z }, "MFH", { preferIndoor: true, stepFree: false }, (x, z) => terrain.heightAt(x, z))!.steps.flatMap((s) => s.points);
  const doors = liftDoors(plan);
  const lifts = new Lifts(plan, floors, doors);
  const at = points.findIndex((p) => plan.lifts.some((l) => Math.hypot(l.x - p.x, l.z - p.z) < 0.3));
  const shaft = plan.lifts.findIndex((l) => Math.hypot(l.x - points[at]!.x, l.z - points[at]!.z) < 0.3);
  const upper = doors.filter((d) => d.lift === shaft).at(-1)!;

  const run: Run = startRun(race, weather, "practice", openSave(null));
  const tick = () => run.tick({ x: walker.x, y: walker.y, z: walker.z, indoors: walker.indoors, teleported: walker.teleported });
  const go = (line: { x: number; z: number }[]) => {
    const follow = new Follow(line);
    for (let input = follow.next(walker.x, walker.z); input && run.state === "running"; input = follow.next(walker.x, walker.z)) {
      walker.step(input, FULL);
      tick();
    }
  };
  walker.place(race.from.x, race.from.z, 0);
  // Up to the lift, half a metre before its doors.
  const before = { x: upper.x + upper.ax * 0.5, z: upper.z + upper.az * 0.5 };
  go([...points.slice(0, at), before]);
  let waited = 0;
  for (; waited < 60 * 60; waited++) {
    const [dx, dz] = [before.x - walker.x, before.z - walker.z];
    walker.step(Math.hypot(dx, dz) > 0.2 ? { angle: Math.round((Math.atan2(dx, -dz) * 128) / Math.PI) & 255, push: 8, pace: 0, jump: false } : STAND, FULL);
    const out = lifts.update(1 / 60, walker, points, true);
    if (out) walker.place(out.x, out.z, out.heading, out.y);
    tick();
    if (out) break;
  }
  const lower = doors.filter((d) => d.lift === shaft)[0]!;
  const near = Math.hypot(before.x - walker.x, before.z - walker.z);
  expect(waited / 60, `${near.toFixed(1)} m from the lift at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`).toBeCloseTo(rideTime(upper.y, lower.y, true), 0);
  expect(walker.y).toBeCloseTo(lower.y, 1);
  go(points.slice(at + 1));
  expect([run.state, run.stoppedBy]).toEqual(["finished", null]);
  const check = checkRun(race, weather, run.recording);
  expect(check.ok ? "" : check.reason).toBe("");
});
