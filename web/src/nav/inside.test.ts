import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { Route } from "../contracts";
import { Barriers } from "../interiors/barriers";
import { Lines } from "../interiors/lines";
import { contains, type Plan } from "../interiors/plan";
import { Shell } from "../interiors/shell";
import { solidsOf } from "../interiors/solids";
import { Follow } from "../player/route";
import type { Walker } from "../player/walker";
import { buildings, campus, nav, terrain } from "../player/walkers.testkit";
import { followFloor } from "../ui/heights";
import { openGround, STATION, type Fronts, type PathsFile, type Spot, type Wishes } from ".";
import { lineOf } from "./graph";
import { Judge, type Fault } from "./inside.testkit";

/** Somebody stands anywhere in any building and asks for the way. It may use nothing but floors, doors, stairs and lifts. */
const read = (path: string) => JSON.parse(readFileSync(new URL(`../../../data/${path}`, import.meta.url), "utf8"));
const plan: Plan = read("osm/indoor.json");
const fronts: Fronts = read("campus/fronts.json");
const judge = new Judge(plan, fronts.walls);
const { floorAt } = judge.floors;
const shell = new Shell(plan, judge.floors, { ground: (x, z) => terrain.heightAt(x, z), names: new Map(), simple: false, slush: () => 0, lines: new Lines(nav) });
const things = [...shell.blocks()];
const rooms = { floorAt, ...new Barriers(plan, things) };
/** Every face of every building from above, as x, z, x, z, ... */
const footprints = buildings.flatMap((b) => b.faces.map((face) => face.flatMap(([x, , z]) => [x, z])));
const ground = (x: number, z: number) => terrain.heightAt(x, z);
const TO = ["ENA", "ST", "SS", "MSC", "TFDL", "ICT", "KNB", "CHC", "AB", "EEEL", STATION];
/** From every spot to Engineering Block A and in turn to two of the others. `ALL=1` goes to all of them, which takes eight minutes. */
const { ALL } = process.env;
const goals = (i: number) => (ALL ? TO : [TO[0]!, TO[1 + ((2 * i) % 10)]!, TO[2 + ((2 * i) % 10)]!]);
/** Spots where the drawn rooms and the paths do not meet yet, each within 3 m. The list may only get shorter. */
const OPEN: [string, number, number][] = [];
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
  nav.open = openGround(buildings, ground, fronts);
  ({ walker } = await campus({ floorAt, solids: solidsOf(plan, things), interiors: true, walls: rooms }));
}, 60000);

test.each<[string, number, Wishes]>([
  ["the fastest way", 8, { preferIndoor: false, stepFree: false }],
  ["the warm way", 8, { preferIndoor: true, stepFree: false }],
  ["the way without stairs", 8, { preferIndoor: false, stepFree: true }],
])("%s from any spot inside keeps to floors, doors, stairs and lifts, and through no drawn wall", { timeout: ALL ? 900000 : 110000 }, (_, gap, wishes) => {
  const wrong: string[] = [];
  let ways = 0;
  for (const [i, start] of spots(gap).entries()) for (const to of goals(i)) {
    const route = wayFrom(start, to, wishes);
    if (!route) { if (!wishes.stepFree) wrong.push(`${start.place} ${start.x}, ${start.z} to ${to}: no way`); continue; }
    ways++;
    const fault = judge.faults(route, start, ground).find((f) => !OPEN.some((spot) => near(f, spot)));
    if (fault) wrong.push(say(start, to, fault));
    const front = judge.pierced(route, ground);
    if (front) wrong.push(`${start.place} ${start.x}, ${start.z} to ${to}: through a drawn wall at ${front.x.toFixed(1)}, ${front.z.toFixed(1)}`);
  }
  if (wrong.length) console.log(wrong.length, "of", ways, "ways:\n" + wrong.slice(0, 60).join("\n"));
  expect(ways).toBeGreaterThan(1000);
  expect(wrong.length).toBe(0);
});

test.each<[string, start: [number, number, number], to: string, way: string]>([
  ["the head of a flight in MacEwan Student Centre", [-207.52, 4.71, -47.63], "KNB", "down"],
  ["the head of a flight in Craigie Hall Block G", [-90.15, 6.02, 111.3], "ENA", "down"],
  ["the foot of a flight in Scurfield Hall", [280.92, 1.92, 74.68], "ENA", "up"],
  ["the head of a flight in Dining Centre that the map says nothing about", [-309.58, 1.81, 238.19], "ENA", "down"],
])("from %s the first words say which way it goes", (_, [x, y, z], to, way) => {
  const start = { x, y, z };
  expect(nav.route(start, to, { preferIndoor: false, stepFree: false }, ground)!.steps[0]!.text).toBe(`Take the stairs ${way}`);
});

test("from beside any building the way goes round its corners", { timeout: 60000 }, () => {
  const beside: { x: number; y: number; z: number }[] = [];
  const { between, near } = nav.open!;
  /** Whether drawn walls ring a spot all round, so that nobody ever stands there. */
  const closed = (x: number, z: number) => {
    const seen = new Set(["0,0"]);
    const todo: [number, number][] = [[0, 0]];
    while (todo.length) {
      const [i, j] = todo.pop()!;
      if (Math.hypot(i, j) > 40) return false;
      const [ax, az] = [x + i / 2, z + j / 2];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const name = `${i + di},${j + dj}`;
        if (seen.has(name) || between(ax, az, ax + di / 2, az + dj / 2, ground(ax, az))) continue;
        seen.add(name);
        todo.push([i + di, j + dj]);
      }
    }
    return true;
  };
  for (let x = -520; x <= 260; x += 9) for (let z = -330; z <= 330; z += 9) {
    const y = ground(x, z);
    if (near(x, z, y, 14).length && !near(x, z, y, 0.4).length && !footprints.some((ring) => contains([ring], x, z))) beside.push({ x, y, z });
  }
  const wrong: string[] = [];
  const ringed: string[] = [];
  for (const start of beside) {
    const { distance } = nav["closestEdge"](start, { preferIndoor: false, stepFree: false });
    let walked = 0;
    let last = start;
    for (const p of nav.route(start, "ENA", { preferIndoor: false, stepFree: false }, ground)!.steps.flatMap((s) => s.points)) {
      if (walked > distance - 0.3) break;
      if (between(last.x, last.z, p.x, p.z, last.y)) { (closed(start.x, start.z) ? ringed : wrong).push(`${start.x}, ${start.z} at ${last.x.toFixed(1)}, ${last.z.toFixed(1)}`); break; }
      walked += Math.hypot(p.x - last.x, p.z - last.z);
      last = p;
    }
  }
  console.log(wrong.length, "of", beside.length, "spots beside buildings begin through a wall:", wrong.join("; "));
  expect(beside.length).toBeGreaterThan(1000);
  expect(wrong).toEqual([]);
  // The glass gallery of the Spo'pi Solar House.
  expect(ringed.map((spot) => spot.split(" at ")[0])).toEqual(["-313, -195"]);
});

test("every way for wheels over a step at a door says so, between all places and through every such door", { timeout: 120000 }, () => {
  const paths: PathsFile = read("osm/paths.json");
  const marked = Object.values(paths.places).flatMap(({ entrances }) => entrances.filter((e) => e.step).map((e) => e.door ?? e.wall));
  const high = plan.doors.filter((d) => marked.some(([x, z]) => Math.hypot(d.x - x!, d.z - z!) < 0.6));
  expect(high.length).toBe(marked.length);
  const wheels = { preferIndoor: false, stepFree: true };
  /**
   * Whether a way crosses the line of such a door. Looks at the drawn way alone, not at what the search thinks of it. Two paths
   * outdoors can meet right at a door: a way from one to the other touches the sill and goes on outside, which is not through it.
   */
  const over = (route: Route) => {
    const all = route.steps.flatMap((s) => s.points);
    return high.some((d) => {
      const ahead = (v: { x: number; z: number }) => (v.x - d.x) * d.ax + (v.z - d.z) * d.az;
      const points = all.filter((p, i) => i === 0 || i === all.length - 1 || Math.abs(ahead(p)) > 0.3 || Math.hypot(p.x - d.x, p.z - d.z) > 1.3);
      return points.slice(1).some((p, i) => {
        const q = points[i]!;
        const [a, b] = [ahead(q), ahead(p)];
        const t = a / (a - b);
        return a * b < 0 && Math.hypot(q.x + (p.x - q.x) * t - d.x, q.z + (p.z - q.z) * t - d.z) < 1.3;
      });
    });
  };
  const silent: string[] = [];
  let count = 0;
  const look = (name: string, from: Spot, to: Spot) => {
    const route = nav.route(from, to, wheels, ground);
    if (!route || !over(route)) return;
    count++;
    if (!route.doorstep) silent.push(name);
  };
  const ids = Object.keys(paths.places);
  for (const from of ids) for (const to of ids) if (from !== to) look(`${from} to ${to}`, from, to);
  for (const d of high) {
    const [x, z] = [d.x + d.ax * 6, d.z + d.az * 6];
    const [out, inside] = [{ x, y: ground(x, z), z }, { x: d.x - d.ax * 1.5, y: d.y, z: d.z - d.az * 1.5 }];
    const name = `${d.place} ${d.x}, ${d.z}`;
    for (const [from, to, what] of [[out, inside, "in"], [inside, out, "out"], [out, d.place!, "to the place"], [inside, "MSC", "to MSC"], ["MSC", inside, "from MSC"]] as const) look(`${name}: ${what}`, from, to);
  }
  // Without this the test would pass on doors that nobody goes through.
  expect(count).toBeGreaterThan(high.length);
  expect(silent).toEqual([]);
});

test("a person can really walk along every line of the map inside, both ways", { timeout: 150000 }, () => {
  const stuck: string[] = [];
  let walked = 0;
  for (const [i, edge] of nav.edges.entries()) {
    // Nobody walks up a lift.
    if (edge.in === undefined || edge.shut || edge.m < 0.3) continue;
    const line = lineOf(nav.nodes, edge);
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
  expect(walked).toBeGreaterThan(900);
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
