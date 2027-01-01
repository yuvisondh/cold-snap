import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import places from "../../../data/campus/places.json";
import type { Route, RouteOptions } from "../contracts";
import { Terrain } from "../world/terrain";
import { isIndoors, makeNav, STATION, type PathEdge, type PathsFile } from "./index";
import { hasReached } from "./reached";

const data = new URL("../../../data/", import.meta.url);
const file: PathsFile = JSON.parse(readFileSync(new URL("osm/paths.json", data), "utf8"));
const nav = makeNav(file);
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
function eachPair(options: RouteOptions, skip: number, visit: (route: Route | null, from: string, to: string) => void, on = nav) {
  ids.forEach((from, i) => ids.forEach((to, j) => {
    if (i !== j && (i + 2 * j) % skip === 0) visit(on.route(from, to, options), from, to);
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

test("every route goes on until it has reached that place", { timeout: 120_000 }, () => {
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

test("step-free routes have no stairs and join every place with every other", { timeout: 60_000 }, () => {
  const none = new Set<string>();
  eachPair(wheels, 1, (route, from, to) => {
    if (route) expect(route.steps.some((s) => s.kind === "stairs" || /stairs/.test(s.text)), `${from} to ${to}`).toBe(false);
    else none.add(`${from}-${to}`);
  });
  // Trailer B was the last without one, until the map's ramp beside its steps was open to wheels.
  expect([...none]).toEqual([]);
});

test("nobody walks up to a door and back to pass it, or past a bend and back", { timeout: 60_000 }, () => {
  const back = new Map<string, string>();
  for (const [name, options] of Object.entries({ plain, wheels })) {
    eachPair(options, 1, (route, from, to) => {
      const line = route!.steps.flatMap((s) => s.points).filter((p, i, all) => !i || Math.hypot(p.x - all[i - 1]!.x, p.z - all[i - 1]!.z) > 0.02);
      for (let i = 1; i + 1 < line.length; i++) {
        const [a, b, c] = [line[i - 1]!, line[i]!, line[i + 1]!];
        const [there, again] = [Math.hypot(b.x - a.x, b.z - a.z), Math.hypot(c.x - b.x, c.z - b.z)];
        // Lifts and stairs turn round over the same spot.
        if (Math.min(there, again) < 0.3 || Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y) > 2) continue;
        const turn = ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z)) / there / again;
        if (turn < Math.cos((165 * Math.PI) / 180)) back.set(`${b.x.toFixed(1)}, ${b.z.toFixed(1)}`, `${from} to ${to}, ${name}`);
      }
    });
  }
  expect([...back]).toEqual([]);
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

test("stairs are said to go up or down as our floors and ground do", { timeout: 60_000 }, () => {
  const wrong = new Set<string>();
  let flights = 0;
  for (const options of [plain, indoor]) eachPair(options, 3, (_, from, to) => {
    for (const step of nav.route(from, to, options, (x, z) => terrain.heightAt(x, z))!.steps) {
      if (step.kind !== "stairs") continue;
      const rise = step.points.at(-1)!.y - step.points[0]!.y;
      if (Math.abs(rise) < 0.5) continue;
      flights++;
      if (!step.text.includes(rise > 0 ? "stairs up" : "stairs down")) wrong.add(`${from} to ${to}: ${step.text}, ${rise.toFixed(1)} m`);
    }
  });
  expect(flights).toBeGreaterThan(500);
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

test("from beside a path people meet it at a slant, and do not turn back on it", () => {
  // On the open paving of the mall, 3 m from the middle of a path. The way to its nearest point stands square on it.
  const start = { x: 88, y: terrain.heightAt(88, -78), z: -78 };
  const route = nav.route(start, "ST", plain)!;
  const [a, b, c] = route.steps.flatMap((s) => s.points).filter((p, i, all) => !i || Math.hypot(p.x - all[i - 1]!.x, p.z - all[i - 1]!.z) > 0.1);
  const turn = Math.abs(Math.atan2(c!.x - b!.x, c!.z - b!.z) - Math.atan2(b!.x - a!.x, b!.z - a!.z)) * (180 / Math.PI);
  expect(Math.min(turn, 360 - turn)).toBeLessThan(50);
  expect(nav.route({ x: 88, z: -78 }, "ST", plain)!.metres).toBeGreaterThan(route.metres);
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

/** A line west to east with a steep part and a curb on it, then one south, and perhaps a flat way round by the north. */
function hill(round: boolean) {
  const edge = (a: number, b: number, m: number, more = {}): PathEdge => ({ a, b, m, kind: "outdoor", on: "path", ...more });
  const nodes = [[-50, 0], [0, 0], [100, 0], [100, 100], [150, 0], [0, -60], [100, -60], [100, 150]].map(([x, z]) => ({ x: x!, z: z! }));
  const way = [edge(1, 5, 60), edge(5, 6, 100), edge(6, 2, 60)];
  return makeNav({ nodes, places: {}, edges: [edge(0, 1, 50), edge(1, 2, 100, { steep: [[[40, 0], [45, 0]]], curb: true }), edge(2, 3, 100), edge(3, 7, 50), edge(2, 4, 50), ...(round ? way : [])] });
}

test("step-free walks go round a steep part, and name it where there is no way round", () => {
  const [from, to] = [{ x: -40, z: 0 }, { x: 100, z: 120 }];
  const round = hill(true).route(from, to, wheels)!;
  expect(round.metres).toBeCloseTo(40 + 60 + 100 + 60 + 120, 3);
  expect(round.steps.some((s) => s.steep)).toBe(false);
  expect(round.curbs).toBeUndefined();
  const over = hill(false).route(from, to, wheels)!;
  expect(over.metres).toBeCloseTo(140 + 120, 3);
  expect(over.steps.map((s) => s.steep)).toEqual([true, undefined]);
  expect(over.curbs).toBe(true);
  // Other walks take the short way and say nothing.
  const plainly = hill(true).route(from, to, plain)!;
  expect(plainly.metres).toBeCloseTo(260, 3);
  expect(plainly.steps.some((s) => s.steep) || plainly.curbs).toBeFalsy();
});

test("only the part of a line that is walked counts as steep", () => {
  const nav = hill(true);
  const beyond = nav.route({ x: 60, z: 0 }, { x: 100, z: 50 }, wheels)!;
  expect([beyond.metres, beyond.steps.some((s) => s.steep)]).toEqual([90, false]);
  // Both ends on the line, one on each side of the steep part: round it, or over it where nothing else leads there.
  expect(nav.route({ x: 20, z: 0 }, { x: 70, z: 0 }, wheels)!.metres).toBeGreaterThan(200);
  const only = hill(false).route({ x: 20, z: 0 }, { x: 70, z: 0 }, wheels)!;
  expect([only.metres, only.steps.map((s) => s.steep)]).toEqual([50, [true]]);
});

/** A house with a door to the west, `west` cm over the path, and one to the east, `east` cm over it. The path goes round by the north. */
function house(west: number, east: number, more: Partial<PathEdge> = {}) {
  const nodes = [[-50, 0], [0, 0], [20, 0], [40, 0], [40, -40], [0, -40], [0, 60]].map(([x, z]) => ({ x: x!, z: z! }));
  const edge = (a: number, b: number, m: number, more = {}): PathEdge => ({ a, b, m, kind: "outdoor", on: "path", ...more });
  const room = { kind: "indoor", on: "corridor", in: "ST" };
  const door = (node: number, step: number, facing: number) => ({ node, kind: "main" as const, wall: [nodes[node]!.x, 0] as [number, number], facing, ...(step && { step }) });
  return makeNav({
    nodes, places: { ST: { entrances: [door(1, west, 270), door(3, east, 90)] } },
    edges: [edge(0, 1, 50), edge(1, 6, 60), edge(1, 2, 20, room), edge(2, 3, 20, room), edge(3, 4, 40, more), edge(4, 5, 40), edge(5, 1, 40)],
  });
}

test("wheels go to a level door of the same building, and hear of a step only where there is none", () => {
  const from = { x: -40, z: 0 };
  const way = (west: number, east: number, options = wheels, more = {}) => { const { metres, doorstep } = house(west, east, more).route(from, "ST", options)!; return [Math.round(metres), !!doorstep]; };
  const [short, round] = [way(0, 8), way(8, 0)];
  expect([short[1], round[1]]).toEqual([false, false]);
  expect(round[0]).toBeGreaterThan(+short[0]! + 100);
  expect(way(8, 0, wheels, { steep: [[[40, -10], [40, -20]]] })).toEqual(round);
  expect(way(8, 8)).toEqual([short[0], true]);
  expect(way(8, 8, plain)).toEqual(short);
  // Out of the house it is the same, and whoever only passes the door is told nothing.
  expect(house(8, 0).route("ST", from, wheels)!.doorstep).toBeUndefined();
  expect(house(8, 8).route("ST", from, wheels)!.doorstep).toBe(true);
  expect(house(8, 8).route(from, { x: 0, z: 50 }, wheels)!.doorstep).toBeUndefined();
});

test("a step-free way goes over a step at a door only to and from places that have no level door", () => {
  // On the map almost every door is level. Here every open door of seven more places has a step.
  const stepped = ["EDC", "GR", "HP", "SA", "VCD", "VCE", "VCF"];
  const map: PathsFile = { ...file, places: { ...file.places } };
  for (const id of stepped) map.places[id] = { ...file.places[id]!, entrances: file.places[id]!.entrances.map((e) => ({ ...e, step: 8 })) };
  const none = ids.filter((id) => { const open = map.places[id]!.entrances.filter((e) => !e.closed && !e.private); return open.length && open.every((e) => e.step); });
  expect(none).toEqual(expect.arrayContaining(stepped));
  const wrong: string[] = [];
  const told = new Set<string>();
  const steps = makeNav(map);
  eachPair(wheels, 5, (route, from, to) => {
    if (!route?.doorstep) return;
    const ends = [from, to].filter((id) => none.includes(id));
    if (!ends.length) wrong.push(`${from} to ${to}`);
    ends.forEach((id) => told.add(id));
  }, steps);
  expect(wrong).toEqual([]);
  expect(told.size).toBeGreaterThan(5);
});

test("snow makes paths outside 8 % slower, and neither stairs nor corridors", () => {
  const at = (x: number) => ({ x, z: 0 });
  const line = makeNav({
    nodes: [at(0), at(92), at(98), at(160)], places: { ST: { entrances: [{ node: 0, kind: "main", wall: [0, 0], facing: 0 }] }, ICT: { entrances: [{ node: 3, kind: "main", wall: [160, 0], facing: 0 }] } },
    edges: [{ a: 0, b: 1, m: 92, kind: "outdoor", on: "path" }, { a: 1, b: 2, m: 6, kind: "stairs", on: "path" }, { a: 2, b: 3, m: 62, kind: "indoor", on: "corridor", in: "ICT" }],
  } as PathsFile);
  // 92 m outside take as long as 100 m on dry ground.
  const seconds = (snow: boolean) => line.route("ST", at(150), { ...plain, snow })!.seconds;
  expect(seconds(true) - seconds(false)).toBeCloseTo(100 / 1.35 - 92 / 1.35, 6);

  // Whoever wants to stay inside gets the same way in any weather.
  eachPair(indoor, 7, (dry, from, to) => {
    const snowy = nav.route(from, to, { ...indoor, snow: true })!;
    expect(snowy.steps.map((s) => s.points), `${from} to ${to}`).toEqual(dry!.steps.map((s) => s.points));
  });
});

/** A tower with a landing and a lift beside it on every floor, and stairs from landing to landing. */
function tower(floors: number) {
  const levels = [...Array(floors + 1).keys()];
  const edge = (a: number, b: number, m: number, more = {}): PathEdge => ({ a, b, m, kind: "indoor", on: "corridor", in: null, ...more });
  const door = (node: number) => ({ entrances: [{ node, kind: "main" as const, wall: [0, 0] as [number, number], facing: 0 }] });
  return makeNav({
    nodes: levels.flatMap((level) => [{ x: 0, z: 0, y: 4 * level }, { x: 3, z: 0, y: 4 * level }]), places: { ST: door(0), ICT: door(2 * floors) },
    edges: levels.flatMap((level) => [edge(2 * level, 2 * level + 1, 3),
      ...(level < floors ? [edge(2 * level, 2 * level + 2, 8, { kind: "stairs", up: true, pts: [[0, 4]] }), edge(2 * level + 1, 2 * level + 3, 0, { on: "elevator" })] : [])]),
  });
}

test("a lift is waited for once: twelve floors are quicker with it, one floor is quicker by the stairs", () => {
  const way = (floors: number, options = plain) => tower(floors).route("ST", "ICT", options)!;
  const rides = (floors: number) => way(floors).steps.some(({ text }) => /elevator/.test(text));
  expect([rides(1), rides(12)]).toEqual([false, true]);
  expect(way(12, wheels).seconds - way(1, wheels).seconds).toBeCloseTo(11 * 4, 6);
});

test("people stay inside for up to two and a half times as long as outside, and no longer", () => {
  const inside = (corridor: number) => {
    const line = (m: number, kind: "indoor" | "outdoor", more: Partial<PathEdge>): PathEdge => ({ a: 0, b: 1, m, kind, on: "path", pts: [[50, kind === "indoor" ? -10 : 10]], ...more });
    const nodes = [{ x: 0, z: 0 }, { x: 100, z: 0 }], door = (node: number) => ({ entrances: [{ node, kind: "main" as const, wall: [0, 0] as [number, number], facing: 0 }] });
    const nav = makeNav({ nodes, places: { ST: door(0), ICT: door(1) }, edges: [line(110, "outdoor", {}), line(corridor, "indoor", { on: "corridor", in: null })] });
    return nav.route("ST", "ICT", indoor)!.indoorShare;
  };
  expect([inside(270), inside(280)]).toEqual([1, 0]);
});

test("a step names a direction only if the walk ends that way", () => {
  const walk = (...pts: [number, number][]) => {
    const [x, z] = pts.at(-1)!, metres = pts.reduce((sum, [a, b], i) => sum + Math.hypot(a - (pts[i - 1]?.[0] ?? 0), b - (pts[i - 1]?.[1] ?? 0)), 0);
    return makeNav({ nodes: [{ x: 0, z: 0 }, { x, z }], places: {}, edges: [{ a: 0, b: 1, m: metres, kind: "outdoor", on: "path", pts: pts.slice(0, -1) }] }).route({ x: 0, z: 0 }, { x, z }, plain)!.steps.map((s) => s.text);
  };
  expect(walk([0, -200])).toEqual(["Walk 200 m north along the path"]);
  expect(walk([0, -100], [60, -200])).toEqual(["Walk 220 m north along the path"]);
  // North for a moment, then all the way south.
  expect(walk([0, -25], [10, -25], [10, 180])).toEqual(["Walk 240 m along the path"]);
});

test("step-free routes name every steep part, and take one only where all ways have one", { timeout: 120_000 }, () => {
  const flat = makeNav({ ...file, edges: file.edges.filter((e) => !e.steep) });
  const parts = file.edges.flatMap((e) => (e.steep ?? []).map(([[ax, az], [bx, bz]]) => ({ x: (ax + bx) / 2, z: (az + bz) / 2, e })));
  expect(parts.length).toBeGreaterThan(100);
  const wrong: string[] = [];
  let [count, steep, curbs] = [0, 0, 0];
  eachPair(wheels, 1, (route, from, to) => {
    if (!route) return;
    count++;
    if (route.curbs) curbs++;
    if (!route.steps.some((s) => s.steep)) return;
    steep++;
    // A level door counts for more than a flat way.
    const other = flat.route(from, to, wheels);
    if (other && !other.doorstep) wrong.push(`${from} to ${to}`);
  });
  console.log(`${count} step-free routes, ${steep} with a steep part, ${curbs} over a curb that nobody has checked`);
  expect(wrong).toEqual([]);
});

test("step-free routes keep off raised curbs", { timeout: 60_000 }, () => {
  const raised = (JSON.parse(readFileSync(new URL("osm/street.json", data), "utf8")) as { kind: string; points: [number, number][]; tags: Record<string, string> }[])
    .filter((t) => t.tags.kerb === "raised" && t.points.length === 1 && t.kind !== "highway=bus_stop").map((t) => t.points[0]!);
  // Walks may pass such a curb along the sidewalk, but not over the crossing that it belongs to.
  const high = file.edges.filter((e) => e.on === "crossing").map((e) => [nav.nodes[e.a]!, nav.nodes[e.b]!]).filter((ends) => ends.some((n) => raised.some(([x, z]) => Math.hypot(n.x - x, n.z - z) < 0.05)));
  expect(high.length).toBeGreaterThan(10);
  const over = new Set<string>();
  for (const options of [wheels, { ...wheels, preferIndoor: true }]) eachPair(options, 1, (route, from, to) => {
    const points = route?.steps.flatMap((s) => s.points) ?? [];
    for (const ends of high) if (ends.every((n) => points.some((p) => Math.hypot(p.x - n.x, p.z - n.z) < 0.02))) over.add(`${from} to ${to} at ${ends[0]!.x}, ${ends[0]!.z}`);
  });
  expect([...over]).toEqual([]);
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
