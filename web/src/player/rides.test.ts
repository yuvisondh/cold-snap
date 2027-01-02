import { BoxGeometry, Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import { Barriers } from "../interiors/barriers";
import { liftDoors, Lifts, stopOnRoute, type LiftDoor } from "../interiors/lifts";
import { Edge, Floors, type Plan, type Wall } from "../interiors/plan";
import { solidsOf } from "../interiors/solids";
import { makeNav, openGround, type PathEdge } from "../nav";
import { hasReached } from "../nav/reached";
import { followFloor } from "../ui/heights";
import { Follow, isLift, isRide } from "./route";
import { floors, plan, site, walls } from "./site.testkit";
import { Walk } from "./walk";
import { buildings, campus, fronts, nav, terrain } from "./walkers.testkit";
import { STAND, TICK } from "./walker";

/** A lift and the height of one of its floors, and a place that the way from there leads to over that lift. */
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
      if (!follow.rode(out.x, out.z, out.y)) wrong.push(`lift ${lift} from ${from} to ${to}: left standing after the ride`);
      walker.place(out.x, out.z, out.heading, out.y);
    }
    if (!hasReached(to, walker.x, walker.z)) wrong.push(`lift ${lift} from ${from} to ${to}: stops at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`);
  }
  if (process.env.TELL) console.log(`RUNS ${WAYS.length} ways, ${rides} rides`);
  expect(wrong).toEqual([]);
  expect(rides).toBeGreaterThan(WAYS.length - 1);
}, 60_000);

test("whoever is led over any lift from any of its floors to any other is led on after the ride", async () => {
  const { walker, obstacles, footing } = await site(0);
  const ground = (x: number, z: number) => terrain.heightAt(x, z), doors = liftDoors(plan);
  Object.assign(nav, { rooms: { floorAt: floors.floorAt, between: walls.between, near: walls.near }, open: openGround(buildings, ground, fronts) });
  const player = { x: 0, y: 0, z: 0, heading: 0, speed: 0, indoors: false }, walk = new Walk({ player, paused: false, indoor: null });
  walk.begin(walker, obstacles, footing);
  /** Free spots in front of the doors. */
  const spots = ({ x, y, z, ax, az }: LiftDoor) => Array.from({ length: 36 }, (_, k) => [2.4 * k, 3.5 + (k % 6) * 2] as const).map(([turn, far]) => ({ x: x + Math.sin(turn) * far, y, z: z + Math.cos(turn) * far }))
    .filter((p) => (p.x - x) * ax + (p.z - z) * az > 0.5 && Math.abs((floors.floorAt(p.x, p.z, y) ?? 99) - y) < 0.4 && !walls.near(p.x, p.z, y, 0.5).length).slice(0, 3);
  const at = (p: { x: number; z: number }, door: LiftDoor) => Math.hypot(p.x - door.x, p.z - door.z) < 2;
  const wrong: string[] = [];
  let rides = 0;
  for (const from of doors) for (const to of doors) {
    if (from === to || from.lift !== to.lift) continue;
    let way: { x: number; y: number; z: number }[] | undefined;
    for (const a of spots(from)) for (const b of spots(to)) {
      const points = way ? [] : nav.route(a, b, { preferIndoor: true, stepFree: true }, ground)?.steps.flatMap((s) => s.points) ?? [];
      if (points.some((p, i) => i && isRide(points[i - 1]!, p) && at(points[i - 1]!, from) && at(p, to))) way = points;
    }
    // The lift beside it is nearer to some halls.
    if (!way) continue;
    const lifts = new Lifts(plan, floors, doors), told = `lift ${from.lift} from ${from.y} to ${to.y}`;
    walk.move({ ...way[0]!, heading: 0 });
    walk.follow = new Follow(way);
    let out: ReturnType<Lifts["update"]> = null;
    for (let t = 0; walk.follow && !out && t < 60 * 60; t++) {
      walk.update(TICK, STAND);
      out = lifts.update(TICK, player, way);
    }
    if (!out) {
      wrong.push(`${told}: no ride`);
      continue;
    }
    rides++;
    const { x, y, z } = player;
    walk.move(out);
    if (!walk.follow) wrong.push(`${told}: rides at ${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)} and is left standing`);
  }
  expect(wrong).toEqual([]);
  expect(rides).toBeGreaterThan(30);
}, 120_000);

/** An invented house with a hall on each floor round a closed shaft. The doors of its lift stand at x in the front of the shaft where z is 0, and in its back where it is not. Ways lead into the wall they stand in, where no floor is. */
function house(storey: number, spots: [x: number, z: number][]) {
  const levels = spots.map((_, i) => i * storey), wall = 0.15;
  const doors = spots.map(([x, z], i): LiftDoor => ({ lift: 0, x, y: levels[i]!, z: z ? z + wall : -wall, ax: 0, az: z ? 1 : -1, wall: -1, at: 0 }));
  const [right, back] = [Math.max(...spots.map(([x]) => x)) + 1, (Math.max(...spots.map(([, z]) => z)) || 2) + wall];
  const shaft = [[-1, -wall], [-1, back], [right, back], [right, -wall]] as const;
  const plan: Plan = {
    pieces: levels.map((y) => ({ place: null, kind: "floor", y, h: 2.8, rings: [[-12, -6, 14, -6, 14, 10, -12, 10], shaft.flat()] })),
    walls: levels.flatMap((_, i) => shaft.map(([ax, az], k): Wall => [i, ax, az, ...shaft[(k + 1) % 4]!, Edge.Inner])),
    doors: [], lifts: [{ place: null, x: 0, z: 0, ax: 0, az: -1, stops: levels }], signs: [], outsides: [], nodes: [],
  };
  const edge = (a: number, b: number, m: number, on: PathEdge["on"] = "corridor"): PathEdge => ({ a, b, m, kind: "indoor", on, in: null });
  // On each floor: the doors, the spot before them and both ends of the hall.
  const nodes = doors.flatMap((d) => [[d.x, -wall], [d.x, 2], [-9, 2], [11, 2]].map(([at, out]) => ({ x: at!, y: d.y, z: d.z + d.az * out! })));
  const edges = doors.flatMap((d, i) => [edge(4 * i, 4 * i + 1, 2), edge(4 * i + 1, 4 * i + 2, 9 + d.x), edge(4 * i + 1, 4 * i + 3, 11 - d.x), ...(i ? [edge(4 * i - 4, 4 * i, 0, "elevator")] : [])]);
  const room = (node: number) => ({ entrances: [{ node, kind: "main" as const, wall: [0, 0] as [number, number], facing: 0 }] });
  /** The way from one end of a hall to an end of another. */
  const way = (from: number, to: number) => makeNav({ nodes, edges, places: { ST: room(from), ICT: room(to) } }).route("ST", "ICT", { preferIndoor: false, stepFree: false })!;
  return { plan, doors, nodes, edges, way, floors: new Floors(plan.pieces) };
}

/** Lifts with four floors: metres between the floors, and where the doors stand on each. */
const LIFTS: [name: string, storey: number, spots: [x: number, z: number][]][] = [
  ["one above the other", 4.3, [[0, 0], [0, 0], [0, 0], [0, 0]]],
  ["1.8 m on", 4.3, [[0, 0], [1.8, 0], [1.8, 0], [1.8, 0]]],
  ["1.8 m on, on the other side", 4.1, [[0, 0], [0.6, 1.7], [0.6, 1.7], [0.6, 1.7]]],
  ["2.6 m on, on the other side", 4.5, [[0, 0], [0.2, 2.6], [0.2, 2.6], [0.2, 2.6]]],
  ["1.8 m on, then 3.2 m on the other side", 4.3, [[1.8, 0], [0, 0], [1.75, 2.7], [1.75, 2.7]]],
  ["3.5 m on, on the other side", 3.25, [[0, 0], [0, 0], [0, 3.5], [0, 3.5]]],
];

test.each(LIFTS)("a lift with doors %s goes to the floor of the way", (_, storey, spots) => {
  const { plan, doors, way, floors } = house(storey, spots);
  for (const [i, from] of doors.entries()) for (const [k, to] of doors.entries()) {
    if (i !== k) expect(stopOnRoute(floors, plan.lifts[0]!, way(4 * i + 2, 4 * k + 3).steps.flatMap((s) => s.points), from.y, doors), `from ${from.y} to ${to.y}`).toBe(to.y);
  }
});

test.each(LIFTS)("whoever is led to a lift with doors %s comes out in front of them and walks on", async (_, storey, spots) => {
  const { plan, doors, nodes, way, floors } = house(storey, spots);
  const { walker } = await campus({ bare: true, heightAt: () => -1, solids: solidsOf(plan), floorAt: floors.floorAt });
  const wrong: string[] = [];
  for (const i of doors.keys()) for (const [k, to] of doors.entries()) for (const start of [2, 3]) for (const end of [2, 3]) for (const page of [false, true]) {
    if (i === k) continue;
    const [a, b] = [nodes[4 * i + start]!, nodes[4 * k + end]!];
    const route = way(4 * i + start, 4 * k + end);
    // The page looks up the height of every point once more.
    if (page) followFloor(route, a.y, { solids: [], heightAt: () => -1, indoor: floors });
    const points = route.steps.flatMap((s) => s.points);
    const lifts = new Lifts(plan, floors, doors), follow = new Follow(points), told = `${page ? "on the page " : ""}floor ${i} to ${k}, ${a.x} to ${b.x}`;
    walker.place(a.x, a.z, 0, a.y);
    let [rides, ticks, closest] = [0, 0, Infinity];
    for (let input = follow.next(walker.x, walker.z, walker.y, walker.indoors); input && ticks < 60 * 20; input = follow.next(walker.x, walker.z, walker.y, walker.indoors), ticks++) {
      walker.step(input, { speed: 1, sprint: true });
      if (rides) closest = Math.min(closest, (walker.z - to.z) * to.az);
      const out = lifts.update(TICK, walker, points);
      if (!out) continue;
      rides++;
      walker.place(out.x, out.z, out.heading, out.y);
      if (Math.abs(walker.y - to.y) > 0.3 || Math.abs(walker.x - to.x) > 0.5) wrong.push(`${told}: comes out at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`);
    }
    // Once upstairs nobody goes back to the closed doors.
    if (rides !== 1 || closest < 0.5 || Math.hypot(walker.x - b.x, walker.z - b.z) > 1 || Math.abs(walker.y - b.y) > 0.3) wrong.push(`${told}: ${rides} rides, ${closest.toFixed(1)} m from the doors, stops at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)} after ${(ticks / 60).toFixed(0)} s`);
  }
  expect(wrong).toEqual([]);
});

test.each(LIFTS)("whoever is led to a place right at a lift with doors %s gets out on its floor", async (_, storey, spots) => {
  const { plan, doors, nodes, way, floors } = house(storey, spots);
  const { walker } = await campus({ bare: true, heightAt: () => -1, solids: solidsOf(plan), floorAt: floors.floorAt });
  const wrong: string[] = [];
  for (const i of doors.keys()) for (const [k, to] of doors.entries()) {
    if (i === k) continue;
    const from = nodes[4 * i + 2]!, points = way(4 * i + 2, 4 * k).steps.flatMap((s) => s.points);
    const lifts = new Lifts(plan, floors, doors), follow = new Follow(points);
    walker.place(from.x, from.z, 0, from.y);
    let rides = 0;
    for (let ticks = 0, input = follow.next(walker.x, walker.z, walker.y, walker.indoors); input && ticks < 60 * 20; input = follow.next(walker.x, walker.z, walker.y, walker.indoors), ticks++) {
      walker.step(input, { speed: 1, sprint: true });
      const out = lifts.update(TICK, walker, points);
      if (!out) continue;
      rides++;
      walker.place(out.x, out.z, out.heading, out.y);
    }
    if (rides !== 1 || Math.abs(walker.y - to.y) > 0.3) wrong.push(`floor ${i} to ${k}: ${rides} rides, stops at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`);
  }
  expect(wrong).toEqual([]);
});

/** The page's own walk in an invented house with a lift of two floors, and the way from one floor to the other. */
async function lobby(more: Mesh[] = []) {
  const { plan, doors, nodes, way, floors } = house(4.3, [[0, 0], [0, 0]]);
  const { walker, obstacles, footing } = await campus({ bare: true, heightAt: () => -1, solids: [...solidsOf(plan), ...more], floorAt: floors.floorAt });
  while (obstacles.prepare());
  const player = { x: 0, y: 0, z: 0, heading: 0, speed: 0, indoors: false };
  const walk = new Walk({ player, paused: false, indoor: null }), lifts = new Lifts(plan, floors, doors);
  walk.begin(walker, obstacles, footing);
  const points = way(2, 7).steps.flatMap((s) => s.points), start = nodes[2]!, end = nodes[7]!;
  walk.move({ ...start, heading: 90 });
  const follow = walk.follow = new Follow(points);
  return { walk, walker, follow, end, ride: () => (walk.update(TICK, STAND), lifts.update(TICK, player, points)) };
}

test("whoever is held up before the doors of a lift is led on after the ride", async () => {
  // Something low in front of the doors: the lift comes, and the person never got as far as to wait for it.
  const step = new Mesh(new BoxGeometry(3, 1, 0.4));
  step.position.set(0, 0.5, -0.35);
  step.updateMatrixWorld();
  const { walk, walker, follow, end, ride } = await lobby([step]);
  let rides = 0;
  for (let t = 0; walk.follow && t < 60 * 30; t++) {
    const out = ride();
    if (!out) continue;
    rides++;
    expect(follow.waiting).toBe(false);
    walk.move(out);
  }
  expect(rides).toBe(1);
  expect(Math.hypot(walker.x - end.x, walker.z - end.z), `stops at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`).toBeLessThan(1);
});

test("whoever is sent somewhere else while they wait for a lift is led no more", async () => {
  for (const to of [{ x: -6, y: 0, z: -3 }, { x: -6, y: 4.3, z: -3 }]) {
    const { walk, follow, ride } = await lobby();
    while (!follow.waiting) expect(ride()).toBeNull();
    walk.move({ ...to, heading: 0 });
    expect(walk.follow, `at ${to.x}, ${to.y}, ${to.z}`).toBeNull();
  }
});

test.each(LIFTS)("a tap on another floor leads to a lift with doors %s and not through them", (_, storey, spots) => {
  const { plan, doors, nodes, edges, floors } = house(storey, spots);
  const { between, near } = new Barriers(plan);
  const nav = Object.assign(makeNav({ nodes, edges, places: {} }), { rooms: { floorAt: floors.floorAt, between, near } });
  const wrong: string[] = [];
  // Up to a metre from the doors is no walk of its own: it belongs to the ride.
  for (const from of doors) for (const to of doors) for (const before of [0.5, 0.95, 4]) for (const after of [0.5, 0.95, 4]) {
    if (from === to) continue;
    const route = nav.route({ x: from.x, y: from.y, z: from.z + from.az * before }, { x: to.x, y: to.y, z: to.z + to.az * after }, { preferIndoor: false, stepFree: false })!;
    const through = route.steps.slice(0, route.steps.findIndex(isLift)).flatMap((s) => s.points).some((p) => (p.z - from.z) * from.az < -0.2);
    const rides = route.steps.filter(isLift).length;
    const floorsSeen = followFloor(route, from.y, { solids: [], heightAt: () => -1, indoor: floors }).map((r) => `${r.from} to ${r.to}`).join();
    if (rides !== 1 || through || floorsSeen !== `${from.y} to ${to.y}`) wrong.push(`${from.y} to ${to.y}, from ${before} m to ${after} m: ${rides} rides, ${through ? "through the doors, " : ""}on the page ${floorsSeen || "no ride"}`);
  }
  expect(wrong).toEqual([]);
});
