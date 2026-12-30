import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { Route } from "../contracts";
import { Barriers } from "../interiors/barriers";
import { contains, type Plan } from "../interiors/plan";
import { Shell } from "../interiors/shell";
import { solidsOf } from "../interiors/solids";
import { Follow } from "../player/route";
import type { Walker } from "../player/walker";
import { buildings, campus, nav, terrain } from "../player/walkers.testkit";
import { followFloor } from "../ui/heights";
import { openGround, STATION, type Wishes } from ".";
import { lineOf, project } from "./graph";
import { Judge, type Fault } from "./inside.testkit";

/** Somebody stands anywhere in any building and asks for the way. It may use nothing but floors, doors, stairs and lifts. */
const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
const judge = new Judge(plan);
const { floorAt } = judge.floors;
const shell = new Shell(plan, judge.floors, { ground: (x, z) => terrain.heightAt(x, z), names: new Map(), simple: false, slush: () => 0 });
const things = [...shell.blocks()];
const rooms = { floorAt, ...new Barriers(plan, things) };
/** Every face of every building from above, as x, z, x, z, ... */
const footprints = buildings.flatMap((b) => b.faces.map((face) => face.flatMap(([x, , z]) => [x, z])));
const ground = (x: number, z: number) => terrain.heightAt(x, z);
const TO = ["ENA", "ST", "SS", "MSC", "TFDL", "ICT", "KNB", "CHC", "AB", "EEEL", STATION];
/** Spots where the drawn rooms and the paths do not meet yet, each within 3 m. The list may only get shorter. */
const OPEN: [string, number, number][] = [
  ["Science Theatres, half floor by Social Sciences: a small lift stands on the map, and the rooms leave it out (see build_interiors.py).", 123.7, -147.7],
  ["Kinesiology A, half landing towards International House: a splinter of wall, 0.4 m long, stands in the corridor.", -286.9, 170.4],
];
const near = ({ x, z }: Fault, [, ox, oz]: (typeof OPEN)[number]) => Math.hypot(x - ox, z - oz) < 3;
type Start = ReturnType<Judge["grid"]>[number];
/** Spots all over the floors, but not in a table or a shelf. */
const spots = (gap: number) => judge.grid(gap).filter(({ x, y, z }) => !things.some((t) => {
  const [dx, dz] = [x - t.x, z - t.z];
  return Math.abs(t.y - y) < 1 && Math.abs(dx * t.ux + dz * t.uz) < t.wide / 2 + 0.3 && Math.abs(dz * t.ux - dx * t.uz) < t.deep / 2 + 0.3;
}));

/** The way as the page shows it, with the heights of its floors. */
function wayFrom(start: Start, to: string, wishes: Wishes): Route | null {
  const route = nav.route(start, to, wishes, ground);
  if (route) followFloor(route, start.y, { solids: [], indoor: rooms, heightAt: ground });
  return route;
}

const say = (start: Start, to: string, { cause, x, y, z, at }: Fault) =>
  `${start.place} ${start.x}, ${start.y.toFixed(1)}, ${start.z} to ${to}: ${cause} at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}, after ${at.toFixed(0)} m`;

let walker: Walker;
beforeAll(async () => {
  nav.rooms = rooms;
  nav.open = openGround(buildings, ground);
  ({ walker } = await campus({ floorAt, solids: solidsOf(plan, things), interiors: true, walls: rooms }));
}, 60000);

test.each<[string, number, Wishes]>([
  ["the fastest way", 8, { preferIndoor: false, stepFree: false }],
  ["the warm way", 8, { preferIndoor: true, stepFree: false }],
  ["the way without stairs", 8, { preferIndoor: false, stepFree: true }],
])("%s from any spot inside keeps to floors, doors, stairs and lifts", { timeout: 110000 }, (_, gap, wishes) => {
  const wrong: string[] = [];
  let ways = 0;
  for (const start of spots(gap)) for (const to of TO) {
    const route = wayFrom(start, to, wishes);
    if (!route) { if (!wishes.stepFree) wrong.push(`${start.place} ${start.x}, ${start.z} to ${to}: no way`); continue; }
    ways++;
    const faults = judge.faults(route, start, ground);
    // Behind the missing lift a way goes on upstairs, and the judge stays downstairs.
    const lift = faults.findIndex((f) => near(f, OPEN[0]!));
    const fault = faults.slice(0, lift < 0 ? undefined : lift).find((f) => !OPEN.some((spot) => near(f, spot)));
    if (fault) wrong.push(say(start, to, fault));
  }
  if (wrong.length) console.log(wrong.length, "of", ways, "ways:\n" + wrong.slice(0, 60).join("\n"));
  expect(ways).toBeGreaterThan(1000);
  expect(wrong.length).toBe(0);
});

test("from beside any building the way goes round its corners", { timeout: 60000 }, () => {
  const beside: { x: number; y: number; z: number }[] = [];
  const { between, near } = nav.open!;
  for (let x = -520; x <= 260; x += 9) for (let z = -330; z <= 330; z += 9) {
    const y = ground(x, z);
    if (near(x, z, y, 14).length && !near(x, z, y, 0.4).length && !footprints.some((ring) => contains([ring], x, z))) beside.push({ x, y, z });
  }
  const wrong: string[] = [];
  for (const start of beside) {
    const { distance } = nav["closestEdge"](start, { preferIndoor: false, stepFree: false });
    let walked = 0;
    let last = start;
    for (const p of nav.route(start, "ENA", { preferIndoor: false, stepFree: false }, ground)!.steps.flatMap((s) => s.points)) {
      if (walked > distance - 0.3) break;
      if (between(last.x, last.z, p.x, p.z, last.y)) { wrong.push(`${start.x}, ${start.z} at ${last.x.toFixed(1)}, ${last.z.toFixed(1)}`); break; }
      walked += Math.hypot(p.x - last.x, p.z - last.z);
      last = p;
    }
  }
  console.log(wrong.length, "of", beside.length, "spots beside buildings begin through a wall:", wrong.join("; "));
  expect(beside.length).toBeGreaterThan(1000);
  // A niche behind the Arts Building that no path leads to.
  expect(wrong.length).toBeLessThanOrEqual(1);
});

test("a person can really walk along every line of the map inside, both ways", { timeout: 150000 }, () => {
  /** Things that stand on a line. The list may only get shorter. */
  const blocked: typeof OPEN = [OPEN[0]!, ["ICT, west corridor: a ledge 0.8 m deep stands under the window, in a corridor 2.2 m wide.", -67.1, -262]];
  const stuck: string[] = [];
  let walked = 0;
  for (const [i, edge] of nav.edges.entries()) {
    // Nobody walks up a lift.
    if (edge.in === undefined || edge.shut || edge.m < 0.3) continue;
    const line = lineOf(nav.nodes, edge);
    if (blocked.some(([, x, z]) => project(line, x, z).distance < 1)) continue;
    for (const [from, to] of [[edge.a, edge.b], [edge.b, edge.a]] as const) {
      const [begin, end] = [nav.nodes[from]!, nav.nodes[to]!];
      const follow = new Follow((from === edge.a ? line : line.toReversed()).map(([x, z]) => ({ x, z })), 1);
      walker.place(begin.x, begin.z, 0, begin.y);
      let [ticks, rescued] = [0, 0];
      for (let input = follow.next(walker.x, walker.z); input && ticks < 200 + edge.m * 40; input = follow.next(walker.x, walker.z), ticks++) {
        walker.step(input, { speed: 1, sprint: true });
        if (walker.teleported) rescued++;
      }
      walked++;
      const left = Math.hypot(end.x - walker.x, end.z - walker.z);
      if (left > 0.9 || Math.abs((end.y ?? walker.y) - walker.y) > 0.9 || rescued) stuck.push(`edge ${i} in ${edge.in}: stopped at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}, ${left.toFixed(1)} m before ${end.x}, ${end.z}, rescued ${rescued}`);
    }
  }
  if (stuck.length) console.log(stuck.length, "of", walked, "lines:\n" + stuck.slice(0, 60).join("\n"));
  expect(walked).toBeGreaterThan(1000);
  expect(stuck.length).toBe(0);
});

test("a person can really walk from any spot inside to Engineering Block A, for the first 40 metres", { timeout: 200000 }, () => {
  const stuck: string[] = [];
  let walked = 0;
  for (const start of spots(8)) {
    const { steps } = wayFrom(start, "ENA", { preferIndoor: false, stepFree: false })!;
    // Nobody walks up a lift.
    const lift = steps.findIndex((s) => s.kind === "indoor" && s.metres < 1 && s.seconds > 20);
    const points = steps.slice(0, lift < 0 ? undefined : lift).flatMap((s) => s.points);
    if (points.length < 2) continue;
    let far = 0;
    const last = points.findIndex((p, i) => i > 0 && (far += Math.hypot(p.x - points[i - 1]!.x, p.z - points[i - 1]!.z)) > 40);
    const line = last < 0 ? points : points.slice(0, last + 1);
    const follow = new Follow(line, 1);
    walker.place(start.x, start.z, 0, start.y);
    let [ticks, rescued] = [0, 0];
    for (let input = follow.next(walker.x, walker.z); input && ticks < 60 * 90; input = follow.next(walker.x, walker.z), ticks++) {
      walker.step(input, { speed: 1, sprint: true });
      if (walker.teleported) rescued++;
    }
    const end = line.at(-1)!;
    walked++;
    if (Math.hypot(end.x - walker.x, end.z - walker.z) > 1.5 || Math.abs(end.y - walker.y) > 1 || rescued) {
      stuck.push(`${start.place} ${start.x}, ${start.y.toFixed(1)}, ${start.z}: stopped at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)} on the way to ${end.x.toFixed(1)}, ${end.y.toFixed(1)}, ${end.z.toFixed(1)}, rescued ${rescued}`);
    }
  }
  if (stuck.length) console.log(stuck.length, "of", walked, "walks:\n" + stuck.slice(0, 60).join("\n"));
  expect(stuck.length).toBe(0);
});
