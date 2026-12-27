import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import places from "../../../data/campus/places.json";
import type { Route, RouteOptions } from "../contracts";
import { hasReached } from "../game";
import { Terrain } from "../world/terrain";
import { isIndoors, makeNav, STATION } from "./index";

const data = new URL("../../../data/", import.meta.url);
const nav = makeNav(JSON.parse(readFileSync(new URL("osm/paths.json", data), "utf8")));
const bytes = readFileSync(new URL("city/terrain.bin", data));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
const ids = [...places.map((p) => p.id), STATION];

const plain: RouteOptions = { preferIndoor: false, stepFree: false };
const indoor: RouteOptions = { preferIndoor: true, stepFree: false };
const wheels: RouteOptions = { preferIndoor: false, stepFree: true };

/** Straight distance between the two ends a route really has. */
function crow(route: Route): number {
  const points = route.steps.flatMap((s) => s.points);
  const a = points[0]!;
  const b = points.at(-1)!;
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Every pair of places, or an even sample of one in `skip`. */
function eachPair(options: RouteOptions, skip: number, visit: (route: Route | null, from: string, to: string) => void) {
  ids.forEach((from, i) => ids.forEach((to, j) => {
    if (i !== j && (i + 2 * j) % skip === 0) visit(nav.route(from, to, options), from, to);
  }));
}

test("every place reaches every other place, close to the straight line", { timeout: 60_000 }, () => {
  const outliers: string[] = [];
  let count = 0;
  eachPair(plain, 1, (route, from, to) => {
    expect(route, `${from} to ${to}`).not.toBeNull();
    const straight = crow(route!);
    expect(route!.metres, `${from} to ${to}`).toBeGreaterThanOrEqual(straight - 0.5);
    count++;
    if (straight > 40 && route!.metres > 2.5 * straight) outliers.push(`${from}-${to} ${route!.metres.toFixed(0)}/${straight.toFixed(0)} m`);
  });
  console.log(`${count} routes, ${outliers.length} longer than 2.5 times the straight line: ${outliers.join(", ")}`);
  expect(count).toBe(70 * 69);
  expect(outliers.length).toBeLessThan(count * 0.01);
});

test("every route goes on until a race to that place would finish", { timeout: 120_000 }, () => {
  const short = new Map<string, string[]>();
  for (const [name, options] of Object.entries({ plain, indoor, wheels })) {
    eachPair(options, 1, (route, from, to) => {
      if (!route || route.steps.some((s) => s.points.some((p) => hasReached(to, p.x, p.z)))) return;
      const end = route.steps.at(-1)!.points.at(-1)!;
      short.set(to, [...(short.get(to) ?? []), `${from} ${name} ${end.x},${end.z}`]);
    });
  }
  const list = [...short].map(([to, all]) => `${to}: ${all.length}, such as ${all.slice(0, 3).join("; ")}`);
  expect(list, list.join("\n")).toEqual([]);
});

test("a walk through one joined hall says where it goes", () => {
  expect(nav.route("ENA", "ICT", indoor)!.steps.map((s) => s.text)).toEqual(["Continue into Information and Communication Technology"]);
});

test("steps join up, add up and read like plain instructions", { timeout: 60_000 }, () => {
  eachPair(indoor, 5, (route, from, to) => {
    const where = `${from} to ${to}`;
    const { steps, metres, seconds } = route!;
    expect(steps.length, where).toBeGreaterThan(0);
    expect(steps.reduce((sum, s) => sum + s.metres, 0), where).toBeCloseTo(metres, 3);
    expect(steps.reduce((sum, s) => sum + s.seconds, 0), where).toBeCloseTo(seconds, 3);
    steps.forEach((step, i) => {
      expect(step.text, where).toMatch(/^[A-Z].{5,150}$/);
      expect(step.text, where).not.toMatch(/undefined|null|NaN|\d{4,}|STATION| 0 m/);
      // One steps into a lift on the old floor and out of it on the new one.
      const before = steps[i - 1]?.points.at(-1);
      if (before) expect(step.points[0], where).toEqual(/^Take the elevator/.test(steps[i - 1]!.text) ? { ...before, y: expect.any(Number) } : before);
      if (i > 0 && !/ m /.test(step.text)) expect(step.text, where).not.toBe(steps[i - 1]!.text);
    });
  });
});

test("the station to ICT walk matches the known 730 m and 9 minutes", () => {
  const route = nav.route(STATION, "ICT", plain)!;
  expect(Math.abs(route.metres - 730) / 730).toBeLessThan(0.25);
  expect(Math.abs(route.seconds - 540) / 540).toBeLessThan(0.25);
});

test("preferring indoors keeps Science Theatres to ICT inside", () => {
  expect(nav.route("ST", "ICT", indoor)!.indoorShare).toBeGreaterThan(0.9);
});

test("preferring indoors never means more time outside", { timeout: 60_000 }, () => {
  const outside = (r: Route) => r.seconds * (1 - r.indoorShare);
  eachPair(indoor, 5, (route, from, to) => {
    expect(outside(route!), `${from} to ${to}`).toBeLessThanOrEqual(outside(nav.route(from, to, plain)!) + 0.01);
  });
});

test("step-free routes have no stairs, and say so when there is none", { timeout: 60_000 }, () => {
  const none = new Set<string>();
  // A few corridors keep a flight until their ramp is built. FLIGHTS_TO_REPLACE in data/tests/test_paths.py names them.
  const known = nav.edges.flatMap((e) => (e.steps && !e.noWheels && !e.byHand ? e.steps.flat() : []));
  eachPair(wheels, 1, (route, from, to) => {
    const stairs = route?.steps.filter((s) => (s.kind === "stairs" || /stairs/.test(s.text)) && !s.points.some((p) => known.some(([x, z]) => Math.hypot(p.x - x, p.z - z) < 0.05)));
    if (stairs) expect(stairs.map((s) => s.text), `${from} to ${to}`).toEqual([]);
    else none.add(`${from}-${to}`);
  });
  console.log(`${none.size} pairs have no known step-free route`);
  // Trailer B and CCIT: every mapped public way in has steps.
  for (const pair of none) expect(pair).toMatch(/TRB|CCIT/);
});

test("directions name stairs on lines that the map calls a corridor or a plaza", { timeout: 60_000 }, () => {
  const flights = nav.edges.flatMap((e) => (e.steps ?? []).map((ends) => ({ e, ends, rise: (nav.nodes[e.b]!.y ?? 0) - (nav.nodes[e.a]!.y ?? 0) })));
  const [wrong, seen] = [new Set<string>(), new Set<unknown>()];
  for (const options of [plain, indoor]) eachPair(options, 1, (route, from, to) => {
    for (const step of route!.steps) for (let i = 1; i < step.points.length; i++) {
      const [a, b] = [step.points[i - 1]!, step.points[i]!];
      const on = flights.find(({ ends }) => [ends, ends.toReversed()].some(([s, t]) => Math.hypot(a.x - s![0], a.z - s![1]) < 0.05 && Math.hypot(b.x - t![0], b.z - t![1]) < 0.05));
      if (!on) continue;
      seen.add(on.e);
      const up = (Math.hypot(a.x - on.ends[0][0], a.z - on.ends[0][1]) < 0.05 ? 1 : -1) * on.rise;
      if (step.kind !== "stairs" || (up && !step.text.includes(up > 0 ? "stairs up" : "stairs down"))) wrong.add(`${from} to ${to}: ${step.text}, ${on.e.in}`);
    }
  });
  expect(seen.size).toBeGreaterThan(5);
  expect([...wrong].slice(0, 5)).toEqual([]);
});

test("one route takes under 20 ms", () => {
  const times = Array.from({ length: 21 }, () => {
    const start = performance.now();
    nav.route("VCG", "MTH", indoor);
    return performance.now() - start;
  });
  // The middle one, because a busy machine can hold up any single run.
  expect(times.sort((a, b) => a - b)[10]).toBeLessThan(20);
});

test("routes start and end at any position", () => {
  const here = { x: 60, z: -20 };
  const route = nav.route(here, "ICT", plain, (x, z) => terrain.heightAt(x, z))!;
  const first = route.steps[0]!.points[0]!;
  expect([first.x, first.z]).toEqual([60, -20]);
  expect(first.y).toBeCloseTo(terrain.heightAt(60, -20), 5);
  const back = nav.route("ICT", here, plain)!;
  expect(back.metres).toBeGreaterThan(150);
  // Two positions on the same path do not go round the block.
  expect(nav.route({ x: 60, z: -20 }, { x: 62, z: -22 }, plain)!.metres).toBeLessThan(12);
});

test("heights follow the ground, and bridge decks stay above the road", () => {
  const route = nav.route(STATION, "ICT", plain, (x, z) => terrain.heightAt(x, z))!;
  const points = route.steps.flatMap((s) => s.points);
  // Floors indoors lie up to a hand's breadth beside the ground's height.
  for (const p of points) expect(p.y).toBeGreaterThanOrEqual(terrain.heightAt(p.x, p.z) - 0.05);
});

test("walks begin and end on the floor that is modelled there", () => {
  const floors = (JSON.parse(readFileSync(new URL("osm/indoor.json", data), "utf8")) as { nodes: [number, number][] }).nodes;
  const wrong: string[] = [];
  let count = 0;
  for (const options of [plain, indoor]) for (const place of ids) for (const [from, to] of [[place, "TFDL"], [place, "KNA"], ["TFDL", place]] as const) {
    if (from === to) continue;
    const points = nav.route(from, to, options, (x, z) => terrain.heightAt(x, z))!.steps.flatMap((s) => s.points);
    for (const p of [points[0]!, points.at(-1)!]) {
      const here = floors.filter(([n]) => Math.hypot(nav.nodes[n]!.x - p.x, nav.nodes[n]!.z - p.z) < 0.01);
      if (!here.length) continue;
      count++;
      if (!here.some(([, y]) => Math.abs(y - p.y) < 0.02)) wrong.push(`${from} to ${to}: ${p.y.toFixed(2)} instead of ${here[0]![1]}`);
    }
  }
  expect(count).toBeGreaterThan(150);
  expect(wrong).toEqual([]);
});

test("steps over guessed doors and hand-added links say so", () => {
  const indoor = { preferIndoor: true, stepFree: false };
  expect(nav.route("BI", "ST", indoor)!.steps.some((s) => s.unsure)).toBe(true);
  expect(nav.route("MS", "EEEL", plain)!.steps.at(-1)!.unsure).toBe(true);
  expect(nav.route("MS", "EEEL", plain)!.steps.at(-1)!.text).toMatch(/ to Energy/);
  expect(nav.route(STATION, "ICT", plain)!.steps.some((s) => s.unsure)).toBe(false);
});

test("isIndoors is true in corridors and false outside", () => {
  let wrong = 0;
  for (const e of nav.edges) {
    if (e.layer || e.on === "tunnel" || e.m < 12 || e.pts) continue;
    const a = nav.nodes[e.a]!;
    const b = nav.nodes[e.b]!;
    if (isIndoors(nav, (a.x + b.x) / 2, (a.z + b.z) / 2) !== (e.in !== undefined)) wrong++;
  }
  expect(wrong).toBeLessThan(10);
  expect(isIndoors(nav, 60, -20)).toBe(false);
  const start = performance.now();
  for (let i = 0; i < 10_000; i++) isIndoors(nav, (i % 400) - 200, (i % 300) - 200);
  expect((performance.now() - start) / 10_000).toBeLessThan(0.02);
});

test("nearest finds the closest node, and entrances list the best door first", () => {
  const door = nav.entrances("ICT")[0]!;
  expect(nav.nearest(door.x, door.z)).toBe(door.node);
  for (const id of ids) expect(nav.entrances(id).length, id).toBeGreaterThan(0);
});

test("unknown places are an error, and a place to itself is an empty route", () => {
  expect(() => nav.route("NOPE", "ICT", plain)).toThrow(/NOPE/);
  expect(nav.route("ICT", "ICT", plain)!.metres).toBe(0);
});
