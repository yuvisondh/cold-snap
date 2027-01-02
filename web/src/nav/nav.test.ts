import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import places from "../../../data/campus/places.json";
import type { Route, RouteOptions } from "../contracts";
import { Terrain } from "../world/terrain";
import { isIndoors, makeNav, STATION, type PathEdge, type PathsFile, type Spot } from "./index";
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

test("somebody on a bridge begins there, and somebody below it on the path", () => {
  // At the end of the station bridge, 6 m above the path that the way comes back on.
  const begin = (y: number) => nav.route({ x: 393.56, y, z: -227.84 }, "OO", plain, (x, z) => terrain.heightAt(x, z))!.steps[0]!;
  expect(begin(10).text).toMatch(/bridge/);
  expect(begin(4.1).text).not.toMatch(/bridge/);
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
  // Who needs a way without stairs has to know it of the whole way, before they set off.
  expect(["EEEL", "ICT"].map((to) => nav.route("MS", to, { ...plain, stepFree: true })!.unchecked)).toEqual([true, undefined]);
  expect(nav.route("MS", "EEEL", plain)!.unchecked).toBeUndefined();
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
function tower(floors: number, rooms: PathsFile["places"] = {}) {
  const levels = [...Array(floors + 1).keys()];
  const edge = (a: number, b: number, m: number, more = {}): PathEdge => ({ a, b, m, kind: "indoor", on: "corridor", in: null, ...more });
  const door = (node: number) => ({ entrances: [{ node, kind: "main" as const, wall: [0, 0] as [number, number], facing: 0 }] });
  return makeNav({
    nodes: levels.flatMap((level) => [{ x: 0, z: 0, y: 4 * level }, { x: 3, z: 0, y: 4 * level }]), places: { ST: door(0), ICT: door(2 * floors), ...rooms },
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

test("a room is a place of its own, and the way ends before its door", () => {
  const door = { entrances: [{ node: 24, kind: "inside" as const, wall: [0, 0.5] as [number, number], facing: 0 }] };
  const route = tower(12, { "ICT 1201": door }).route("ST", "ICT 1201", wheels)!;
  expect(route.steps.at(-1)!.text).toMatch(/to ICT 1201$/);
  expect(route.steps.at(-1)!.points.at(-1)).toMatchObject({ x: 0, z: 0 });
});

test("a room right at a lift ends the way on its own floor, in the same words, and one further on keeps its points", () => {
  const at = (node: number) => ({ entrances: [{ node, kind: "inside" as const, wall: [3, 0.5] as [number, number], facing: 0 }] });
  const nav = tower(12, { "ICT 1202": at(25), "ICT 1201": at(24) });
  const [ride, past] = ["ICT 1202", "ICT 1201"].map((to) => nav.route("ST", to, wheels)!.steps);
  expect([ride!.length, ride!.at(-1)!.text]).toEqual([2, "Take the elevator to ICT 1202"]);
  expect(ride!.at(-1)!.points).toEqual([{ x: 3, y: 0, z: 0 }, { x: 3, y: 48, z: 0 }]);
  expect(past!.map((s) => s.points.map((p) => p.y))).toEqual([[0, 0], [0], [48, 48]]);
});

test.each<[string, floors: number, from: Spot, to: Spot, ground: number, heights: (string | number)[][]]>([
  ["first metres to a lift", 12, { x: 2.5, y: 4, z: 0 }, "ICT", 1, [["indoor", 4, 4, 4], ["indoor", 48, 48]]],
  ["last metres from a lift", 12, "ST", { x: 2.5, y: 44, z: 0 }, 1, [["indoor", 0, 0], ["indoor", 0, 44, 44]]],
  ["last metres on from a lift", 12, "ST", { x: 1.2, y: 44, z: 1 }, 1, [["indoor", 0, 0], ["indoor", 0], ["indoor", 44, 44, 44]]],
  ["first and last metres at a stairwell", 1, { x: 0.5, y: 0, z: 0 }, { x: 0.5, y: 4, z: 0 }, 1, [["stairs", 0, 0, 0, 2, 4, 4, 4]]],
  ["first and last metres at a lift far below the ground", 12, { x: 2.5, y: 0, z: 0 }, { x: 2.5, y: 44, z: 0 }, 90, [["indoor", 0, 0, 0, 44, 44]]],
])("the %s lie on their floor and not on the ground outside", (_, floors, from, to, ground, heights) => {
  // The floor ends a little before the points of the map, in the doors of the lift and of the stairwell.
  const floorAt = (x: number, z: number, y: number) => (x > 0.15 && x < 2.85 && Math.abs(z) < 3 ? 4 * Math.round(y / 4) : null);
  const nav = Object.assign(tower(floors), { rooms: { floorAt, between: () => null, near: () => [] } });
  expect(nav.route(from, to, plain, () => ground)!.steps.map(({ kind, points }) => [kind, ...points.map((p) => p.y)])).toEqual(heights);
});

test("a room without a known door leads to its floor, or else to the house, and is known by both", () => {
  const at = (node: number) => ({ entrances: [{ node, kind: "inside" as const, wall: [0, 0] as [number, number], facing: 0 }] });
  const nav = tower(12, { "ICT 1201": { ...at(24), floor: "12" }, "ICT 1299": { ...at(24), floor: "12", door: false }, "ICT 07": { ...at(2), floor: "B1", door: false }, "ICT 99": { ...at(24), door: false } });
  const last = (to: string) => nav.route("ST", to, wheels)!.steps.at(-1)!.text;
  const ends = ["ICT 1201", "floor 12", "the basement", "Information and Communication Technology"];
  expect(["ICT 1201", "ICT 1299", "ICT 07", "ICT 99"].map(last)).toEqual(ends.map((end) => `Keep going through the building to ${end}`));
  expect([...nav.numbers]).toEqual([["ICT 1201", { floor: "12" }], ["ICT 1299", { floor: "12", door: false }], ["ICT 07", { floor: "B1", door: false }], ["ICT 99", { door: false }]]);
  expect(makeNav(file).numbers.size).toBe(0);
});

/** A hall with a door in the west and a room in the east, half a metre lower. Between them lie steps, and whatever else is given, from the hall's middle (node 2) to the room (node 3). */
function sunken(...more: Partial<PathEdge>[]) {
  const edge = (a: number, b: number, m: number, about = {}): PathEdge => ({ a, b, m, kind: "indoor", on: "corridor", in: "ST", ...about });
  const at = (node: number, kind: "main" | "inside", x: number) => ({ entrances: [{ node, kind, wall: [x, 0] as [number, number], facing: 270 }] });
  return makeNav({
    nodes: [{ x: -50, z: 0 }, { x: 0, z: 0, y: 1 }, { x: 20, z: 0, y: 1 }, { x: 50, z: 0, y: 0.5 }], places: { ST: at(1, "main", 0), "ST 5": at(3, "inside", 50) },
    edges: [edge(0, 1, 50, { kind: "outdoor", on: "path", in: undefined }), edge(1, 2, 20), edge(2, 3, 30, { noWheels: true, steps: [[[30, 0], [31, 0]]] }), ...more.map((about) => edge(2, 3, 40, { pts: [[35, 10]], ...about }))],
  });
}

test("a way from outside lies on the ground as far as the door, with snow and without", () => {
  const ground = (x: number) => 7 - x / 100;
  for (const snow of [false, true]) {
    const [outside, ...inside] = sunken().route({ x: -40, z: 0 }, "ST 5", { ...plain, snow }, ground)!.steps;
    expect(outside!.kind).toBe("outdoor");
    for (const { x, y } of outside!.points) expect(y).toBeCloseTo(ground(x), 9);
    expect(new Set(inside.flatMap(({ points }) => points.map((p) => p.y)))).toEqual(new Set([1, 0.5]));
  }
});

test("a way from a building, or from inside it, to one of its own rooms begins at a door or where somebody stands", () => {
  const way = (from: Spot, options = plain, to = "ST 5") => { const route = sunken({ noWheels: true, ramp: 11.5 }).route(from, to, options)!; return [Math.round(route.metres), route.steps.at(-1)?.text]; };
  expect(way("ST")).toEqual([50, "Keep going through Science Theatres to ST 5"]);
  expect(way("ST", wheels)).toEqual([60, "Go through Science Theatres to ST 5, down a steep ramp"]);
  expect(way({ x: 10, z: 0 })).toEqual([40, "Keep going through Science Theatres to ST 5"]);
  // A room behind the very door of its building.
  const { nodes, edges } = sunken();
  const at = { entrances: [{ node: 1, kind: "inside" as const, wall: [0, 0] as [number, number], facing: 270 }] };
  expect(makeNav({ nodes, edges, places: { ST: at, "ST 1": at } }).route("ST", "ST 1", plain)).toMatchObject({ metres: 0, steps: [] });
});

test("where only a steep ramp leads past the steps, the way for wheels takes it and says so", () => {
  const ramp = { noWheels: true, ramp: 11.5 };
  const [outside, hall] = [{ x: -40, z: 0 }, { x: 10, z: 0 }];
  expect(sunken().route(outside, "ST 5", wheels)).toBeNull();
  const down = sunken(ramp).route(outside, "ST 5", wheels)!;
  expect([down.ramp, down.metres, down.steps.map((s) => s.ramp)]).toEqual([11.5, 100, [undefined, 11.5]]);
  expect(down.steps.at(-1)!.text).toMatch(/ to ST 5, down a steep ramp$/);
  expect(sunken(ramp).route("ST 5", hall, wheels)!.steps[0]!.text).toMatch(/, up a steep ramp$/);
  // With another way there is nothing to say, however long it is, and whoever walks takes the steps.
  const level = sunken(ramp, { m: 400 }).route(outside, "ST 5", wheels)!;
  expect([level.ramp, level.metres, level.steps.at(-1)!.ramp]).toEqual([undefined, 460, undefined]);
  const walked = sunken(ramp).route(outside, "ST 5", plain)!;
  expect([walked.ramp, walked.metres, walked.steps.some((s) => s.ramp || /ramp/.test(s.text))]).toEqual([undefined, 90, false]);
});

test("a way over the one ramp that is needed keeps off all others, and the steepest counts", () => {
  const ramp = { noWheels: true, ramp: 15 };
  const way = (...first: Partial<PathEdge>[]) => {
    const { nodes, edges } = sunken({ noWheels: true, ramp: 11.5 });
    const places = { "ST 5": { entrances: [{ node: 3, kind: "inside" as const, wall: [50, 0] as [number, number], facing: 270 }] } };
    const route = makeNav({ nodes, edges: [...edges.filter((e) => e.a !== 1), ...first.map((about) => ({ ...edges[1]!, ...about }))], places }).route({ x: -40, z: 0 }, "ST 5", wheels)!;
    return [route.ramp, route.metres];
  };
  expect(way(ramp, { m: 100 })).toEqual([11.5, 180]);
  expect(way(ramp)).toEqual([15, 100]);
});

test("somebody in the hall goes straight to the ramp, not back to where its line begins", () => {
  const nav = sunken({ noWheels: true, ramp: 11.5, m: 30, pts: undefined });
  nav.rooms = { floorAt: () => 1, between: () => null, near: () => [] };
  const way = nav.route({ x: 25, y: 1, z: 0 }, "ST 5", wheels)!;
  expect([way.ramp, Math.round(way.metres)]).toEqual([11.5, 25]);
});

test("nobody on wheels is led over steps from where they are in a room without a word", () => {
  // The hall is 1 m up as far as 30 m and then goes down three steps. North of them is the same at 4 %.
  const down = (x: number, from: number, to: number) => 1 - 0.5 * Math.min(Math.max((x - from) / (to - from), 0), 1);
  const way = (from: Spot, to: Spot, options = wheels, ...more: Partial<PathEdge>[]) => {
    const nav = sunken(...more);
    nav.rooms = { floorAt: (x, z) => (z > 5 ? down(x, 24, 36) : down(x, 30, 31)), between: () => null, near: () => [] };
    const route = nav.route(from, to, options);
    return route && [Math.round(route.metres), ...route.steps.map((s) => s.text)];
  };
  const [hall, below] = [{ x: 25, y: 1, z: 0 }, { x: 45, y: 0.5, z: 0 }];
  expect(way(hall, "ST 5", plain, { m: 36 })).toEqual([25, "Take the stairs down", "Go through Science Theatres to ST 5"]);
  expect(way(hall, "ST 5", wheels, { m: 36 })).toEqual([35, "Go through Science Theatres to ST 5"]);
  expect(way(hall, "ST 5")).toBeNull();
  expect([way(hall, below, plain)?.[0], way(hall, below)]).toEqual([20, null]);
  // Whoever stands on the steps has to leave them, and hears that these are steps.
  for (const more of [[], [{ shut: true, pts: [[30.5, 0.4]] as [number, number][] }]]) expect(way({ x: 30.5, y: 0.75, z: 0.4 }, "ST 5", wheels, ...more)).toEqual([20, "Take the stairs", "Go through Science Theatres to ST 5"]);
});

/** Ground outside that is level, and ground that climbs or falls where the floors inside do not. */
const GROUNDS = [() => 0, (x: number) => -x / 5, (x: number) => x / 5];
/** A door that is only known by its node. */
const inside = (node: number) => ({ entrances: [{ node, kind: "inside" as const, wall: [0, 0] as [number, number], facing: 0 }] });

test.each<[string, top: number, flight: Partial<PathEdge>]>([
  ["drawn upwards", 4, { up: true }],
  ["drawn downwards", 4, { a: 2, b: 1, pts: [[6, 3], [0, 3]], up: false }],
  ["of which the map does not tell where it climbs", 4, { a: 2, b: 1, pts: [[6, 3], [0, 3]] }],
  ["drawn upwards between floors that are level here", 0, { up: true }],
  ["drawn downwards between floors that are level here", 0, { a: 2, b: 1, pts: [[6, 3], [0, 3]], up: false }],
])("whoever stands on a flight or right before it hears whether it goes up or down: one %s", (_, top, flight) => {
  // ST 1 lies west of the flight and ST 2 east of it, upstairs. The flight turns twice: 3 m north, 6 m east, 3 m back.
  const edge = (a: number, b: number, m: number, about = {}): PathEdge => ({ a, b, m, kind: "indoor", on: "corridor", in: "ST", ...about });
  const nav = makeNav({
    nodes: [{ x: -20, z: 0, y: 0 }, { x: 0, z: 0, y: 0 }, { x: 6, z: 0, y: top }, { x: 26, z: 0, y: top }], places: { "ST 1": inside(0), "ST 2": inside(3) },
    edges: [edge(0, 1, 20), edge(1, 2, 12, { kind: "stairs", pts: [[0, 3], [6, 3]], ...flight }), edge(2, 3, 20)],
  });
  const walked = (x: number, z: number) => (z < -1 || z > 4 ? null : z <= 0 ? (x < 1 ? 0 : x > 5 ? 12 : null) : Math.abs(x) < 1 && z < 3 ? z : Math.abs(x - 6) < 1 && z < 3 ? 12 - z : z > 2 && x > -1 && x < 7 ? 3 + Math.min(Math.max(x, 0), 6) : null);
  const floorAt = (x: number, z: number) => { const along = walked(x, z); return along === null ? null : (top * along) / 12; };
  nav.rooms = { floorAt, between: () => null, near: () => [] };
  for (const ground of GROUNDS) for (const [spots, room, there, back] of [[[[-1, 0], [0, 2], [3, 3]], "ST 2", "up", "down"], [[[7, 0], [6, 2], [3, 3]], "ST 1", "down", "up"]] as const) for (const [x, z] of spots) {
    const spot = { x, y: floorAt(x, z)!, z };
    const said = (from: Spot, to: Spot) => nav.route(from, to, plain, ground)!.steps.find((s) => s.kind === "stairs")?.text;
    expect([said(spot, room), said(room, spot)], `${x}, ${z} to ${room} and back`).toEqual([`Take the stairs ${there}`, `Take the stairs ${back}`]);
  }
});

test.each<[string, Partial<PathEdge>]>([["downwards", {}], ["upwards", { a: 3, b: 2 }]])("whoever stands on a steep ramp or before it hears whether it goes up or down: one drawn %s", (_, drawn) => {
  const { nodes, edges } = sunken({ noWheels: true, ramp: 11.5, m: 30, pts: undefined, ...drawn });
  const nav = makeNav({ nodes, edges, places: { "ST 1": inside(1), "ST 5": inside(3) } });
  // Half a metre down from 24 m on, at 11.5 %.
  const floorAt = (x: number) => 1 - 0.5 * Math.min(Math.max((x - 24) / 4.35, 0), 1);
  nav.rooms = { floorAt, between: () => null, near: () => [] };
  for (const ground of GROUNDS) for (const [spots, room, there, back] of [[[22, 25, 27], "ST 5", "down", "up"], [[25, 27, 30], "ST 1", "up", "down"]] as const) for (const x of spots) {
    const spot = { x, y: floorAt(x), z: 0 };
    const said = (from: Spot, to: Spot) => nav.route(from, to, wheels, ground)!.steps.map((s) => s.text).join().match(/\w+ a steep ramp/)?.[0];
    expect([said(spot, room), said(room, spot)], `${x} to ${room} and back`).toEqual([`${there} a steep ramp`, `${back} a steep ramp`]);
  }
});

test("stairs say the floor they lead to, as the building one comes to names it, but only where a room with a known door tells the name", () => {
  // Two flights of 4 m lead up from a corridor in ST: one to ST again, one into ICT, whose floors have other names.
  const edge = (a: number, b: number, m: number, about = {}): PathEdge => ({ a, b, m, kind: "indoor", on: "corridor", in: "ST", ...about });
  const on = (node: number, floor: string, more = {}) => ({ ...inside(node), floor, ...more });
  const way = (from: string, to: string, more: PathsFile["places"] = {}) => makeNav({
    nodes: [{ x: -20, z: 0, y: 0 }, { x: 0, z: 0, y: 0 }, { x: 6, z: 0, y: 4 }, { x: 26, z: 0, y: 4 }, { x: 0, z: 6, y: 4 }, { x: 0, z: 26, y: 4 }],
    edges: [edge(0, 1, 20), edge(1, 2, 6, { kind: "stairs" }), edge(2, 3, 20), edge(1, 4, 6, { kind: "stairs" }), edge(4, 5, 20, { in: "ICT" })],
    places: { "ST 1": on(0, "1"), "ST 2": on(3, "2"), "ST 20": inside(2), "ICT 3": on(5, "3"), ...more },
  }).route(from, to, plain)!.steps.find((s) => s.kind === "stairs")!.text;
  expect(way("ST 1", "ST 2")).toBe("Take the stairs up to floor 2");
  expect(way("ST 2", "ST 1")).toBe("Take the stairs down to floor 1");
  expect(way("ST 1", "ICT 3")).toBe("Take the stairs up to floor 3 in Information and Communication Technology");
  expect(way("ICT 3", "ST 1")).toBe("Take the stairs down to floor 1 in Science Theatres");
  expect(way("ST 1", "ST 20")).toBe("Take the stairs up to floor 2 to ST 20");
  expect(way("ST 2", "ST 1", { "ST 1": on(0, "B1") })).toBe("Take the stairs down to the basement");
  // The name once, where the way ends on that floor because nobody knows the door of the room.
  expect(way("ST 1", "ST 20", { "ST 20": on(2, "2", { door: false }) })).toBe("Take the stairs up to floor 2");
  // No room there, one whose door nobody knows, two names for one floor, and the same floor on both sides of a few steps.
  expect(way("ST 1", "ST 2", { "ST 2": inside(3) })).toBe("Take the stairs up");
  expect(way("ST 1", "ST 20", { "ST 2": on(3, "2", { door: false }) })).toBe("Take the stairs up to ST 20");
  expect(way("ST 1", "ST 2", { "ST 20": on(2, "3") })).toBe("Take the stairs up");
  expect(way("ST 1", "ST 2", { "ST 1": on(0, "2") })).toBe("Take the stairs up");
});

/** Somebody in a hall with 24 doors and a lift, and how often walls and floor were looked at. */
function crowdedHall() {
  // Two floors of 60 by 24 m with eight pillars. From every door a line goes over the middle of the hall to every other, and the lift stands 0.1 m behind the end of the floor.
  const pillars = [-20, -7, 7, 20].flatMap((x) => [-6, 6].map((z) => [x, z] as const));
  const walls = pillars.flatMap(([x, z]) => ([[1, 1], [1, -1], [-1, -1], [-1, 1]] as const).map(([dx, dz]) => ({ x1: x + dx, z1: z + dz, x2: x + dz, z2: z - dx })));
  const side = (ax: number, az: number, bx: number, bz: number, x: number, z: number) => (bx - ax) * (z - az) - (bz - az) * (x - ax) > 0;
  const nodes = [0, 4].flatMap((y) => [...Array.from({ length: 24 }, (_, i) => ({ x: 5 * (i % 12) - 27.5, z: i < 12 ? -12 : 12, y })), { x: 30.1, z: 0, y }]);
  const edges = nodes.flatMap((a, i) => nodes.slice(0, i).flatMap((b, j): PathEdge[] => (a.y !== b.y ? [] : [{ a: i, b: j, m: Math.abs(a.x - b.x) + Math.abs(a.z) + Math.abs(b.z), kind: "indoor", on: "corridor", in: "ST", pts: [[a.x, 0], [b.x, 0]] }])));
  const nav = makeNav({ nodes, edges: [...edges, { a: 24, b: 49, m: 0, kind: "indoor", on: "elevator", in: "ST" }], places: { "ST 5": { entrances: [{ node: 48, kind: "inside", wall: [27.5, 12], facing: 0 }] } } });
  const count = { looks: 0 };
  nav.rooms = {
    floorAt: (x, z, y) => (count.looks++, Math.abs(x) <= 30 && Math.abs(z) <= 12 ? (y < 2 ? 0 : 4) : null),
    between: (ax, az, bx, bz) => (count.looks++, walls.some((w) => side(ax, az, bx, bz, w.x1, w.z1) !== side(ax, az, bx, bz, w.x2, w.z2) && side(w.x1, w.z1, w.x2, w.z2, ax, az) !== side(w.x1, w.z1, w.x2, w.z2, bx, bz)) ? {} : null),
    near: () => walls,
  };
  return { nav, count };
}

test("from a hall of many doors the way to the lift is found at once, though its floor ends before the lift", () => {
  const { nav, count } = crowdedHall();
  const way = nav.route({ x: 5, y: 0, z: 3 }, "ST 5", wheels)!;
  expect([Math.round(way.metres), ...way.steps.map((s) => s.text)]).toEqual([40, "Go through Science Theatres", "Take the elevator", "Keep going through Science Theatres to ST 5"]);
  expect(count.looks).toBeLessThan(4500);
});

test("a hall without a door is known as closed soon, and one whose door of 0.8 m leads to a far path is not, however it lies", () => {
  // 20 by 20 m with eight pillars. Behind its wall a passage of 3 m runs to a path 56 m away. Other paths lie all around, on no floor that leads there.
  const side = (ax: number, az: number, bx: number, bz: number, x: number, z: number) => (bx - ax) * (z - az) - (bz - az) * (x - ax) > 0;
  const hall = (angle: number, door: boolean) => {
    const at = (x: number, z: number) => [x * Math.cos(angle) - z * Math.sin(angle), x * Math.sin(angle) + z * Math.cos(angle)] as const;
    const pillars = [-6, -2, 2, 6].flatMap((x) => [-5, 5].flatMap((z) => ([[1, 1], [1, -1], [-1, -1], [-1, 1]] as const).map(([dx, dz]) => [x + dx, z + dz, x + dz, z - dx] as const)));
    const walls = [...pillars, [-10, 10, door ? -0.4 : 10, 10] as const, ...(door ? [[0.4, 10, 10, 10] as const] : [])].map(([ax, az, bx, bz]) => ({ x1: at(ax, az)[0], z1: at(ax, az)[1], x2: at(bx, bz)[0], z2: at(bx, bz)[1] }));
    const nodes = [[0, 56], [0, 60], ...Array.from({ length: 400 }, (_, i) => [30 + (i % 20), 2 * Math.floor(i / 20) - 20])].map(([x, z]) => ({ x: at(x!, z!)[0], z: at(x!, z!)[1], y: 0 }));
    const edge = (a: number, b: number): PathEdge => ({ a, b, m: 4, kind: "indoor", on: "corridor", in: "ST" });
    const nav = makeNav({ nodes, edges: [edge(0, 1), ...Array.from({ length: 399 }, (_, i) => edge(i + 2, i + 3))], places: { "ST 5": { entrances: [{ node: 1, kind: "inside", wall: [nodes[1]!.x, nodes[1]!.z], facing: 0 }] } } });
    let looks = 0;
    nav.rooms = {
      floorAt: (px, pz) => {
        const [x, z] = [px * Math.cos(angle) + pz * Math.sin(angle), pz * Math.cos(angle) - px * Math.sin(angle)];
        return looks++, (Math.abs(x) <= 10 && Math.abs(z) <= 10) || (Math.abs(x) <= 1.5 && z > 0 && z < 61) ? 0 : null;
      },
      between: (ax, az, bx, bz) => (looks++, walls.some((w) => side(ax, az, bx, bz, w.x1, w.z1) !== side(ax, az, bx, bz, w.x2, w.z2) && side(w.x1, w.z1, w.x2, w.z2, ax, az) !== side(w.x1, w.z1, w.x2, w.z2, bx, bz)) ? {} : null),
      near: () => walls,
    };
    return { way: nav.route({ x: at(3, -2)[0], y: 0, z: at(3, -2)[1] }, "ST 5", wheels), looks };
  };
  const closed = hall(0.3, false);
  expect(closed.way).toBeNull();
  expect(closed.looks).toBeLessThan(300000);
  for (const angle of [0, 0.2, 0.4, 0.6, 0.8]) expect(hall(angle, true).way, `${angle}`).not.toBeNull();
});

test("a start is made ready in pieces, and then the way from there takes no more looks at the hall", async () => {
  const [{ nav, count }, other] = [crowdedHall(), crowdedHall()];
  const here = { x: 5, y: 0, z: 3 };
  for (const wishes of [wheels, { ...wheels, stepFree: false }]) {
    let pauses = 0;
    let waiting = true;
    const beat = () => { if (waiting) pauses++, setTimeout(beat); };
    setTimeout(beat);
    expect(await nav.ready(here, wishes)).toBe("open");
    waiting = false;
    expect(pauses).toBeGreaterThan(0);
    count.looks = 0;
    expect(nav.route(here, "ST 5", wishes)).toEqual(other.nav.route(here, "ST 5", wishes));
    // Where somebody is and whether the floor is one of a room is always asked.
    expect(count.looks).toBeLessThan(20);
  }
  expect(await nav.ready("ST", wheels)).toBe("open");
});

test("a piece of the search lasts as long as the page took for its last picture, from 4 to 24 ms", async () => {
  const { nav } = crowdedHall();
  let clock = 0;
  const time = vi.spyOn(performance, "now").mockImplementation(() => ++clock);
  const longest: number[] = [];
  for (const picture of [1, 15, 100]) {
    const pieces: number[] = [];
    let left = clock;
    let waiting = true;
    const draw = () => {
      pieces.push(clock - left);
      left = clock += picture;
      if (waiting) setTimeout(draw);
    };
    setTimeout(draw);
    await nav.ready({ x: 5 + picture / 1000, y: 0, z: 3 }, wheels);
    waiting = false;
    longest.push(Math.max(...pieces.slice(1)));
  }
  time.mockRestore();
  // Every look at the clock takes 1 ms here, so a piece is up to 4 ms longer.
  for (const [i, most] of [4, 15, 24].entries()) expect(Math.abs(longest[i]! - most), `${longest}`).toBeLessThan(5);
});

test("a newer start ends an older one, the last always gets its answer, and the same question is asked once", async () => {
  const { nav, count } = crowdedHall();
  const [a, b] = [{ x: 5, y: 0, z: 3 }, { x: -5, y: 0, z: -3 }];
  const first = nav.ready(a, wheels);
  expect(nav.ready({ ...a }, wheels)).toBe(first);
  const [second, third] = [nav.ready(b, wheels), nav.ready(a, wheels)];
  expect(await Promise.all([first, second, third])).toEqual([null, null, "open"]);
  count.looks = 0;
  nav.route(a, "ST 5", wheels);
  expect(count.looks).toBeLessThan(20);
  // A hall with nothing but floor and no line on it.
  nav.rooms!.floorAt = (x, z, y) => (y === 9 && Math.hypot(x, z) < 5 ? 9 : null);
  expect(await nav.ready({ x: 1, y: 9, z: 0 }, wheels)).toBe("closed");
  expect(nav.route({ x: 1, y: 9, z: 0 }, "ST 5", wheels)).toBeNull();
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
