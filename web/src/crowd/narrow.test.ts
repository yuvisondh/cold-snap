import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { ramps, steps } from "../../../data/osm/streets.json";
import { Line } from "../streets/lines";
import { kindAt, nav } from "./ground.testkit";
import type { Group, Person } from "./sim";
import { sceneAt, stage } from "./stage.testkit";
import { ASTRAY, pointOn, Ways, type Door, type Track } from "./ways";

/** The box around points, this much wider on every side: what lies outside needs no exact look. */
function boxOf(xs: ArrayLike<number>, zs: ArrayLike<number>, more: number) {
  const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
  for (let i = 0; i < xs.length; i++) {
    box.x0 = Math.min(box.x0, xs[i]! - more), box.x1 = Math.max(box.x1, xs[i]! + more);
    box.z0 = Math.min(box.z0, zs[i]! - more), box.z1 = Math.max(box.z1, zs[i]! + more);
  }
  return box;
}
type Box = ReturnType<typeof boxOf>;
const holds = (b: Box, x: number, z: number) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1;
const meet = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;

/** Steps have a low wall on both sides. Ways sunk into the ground have one where the ground beside them is at least 40 cm higher. */
const deep = (side: number[], floor: number[]) => side.map((y, i) => y - floor[i]! >= 0.4);
const narrow = [
  ...steps.map(({ p, w }) => ({ line: new Line(p), half: w / 2, steps: true, left: p.map(() => true), right: p.map(() => true), name: `steps at ${p[0]}, ${p[1]}, ${w} m wide` })),
  ...ramps.map(({ p, w, f, l, r }) => ({ line: new Line(p), half: w / 2, steps: false, left: deep(l, f), right: deep(r, f), name: `sunken way at ${p[0]}, ${p[1]}, ${w} m wide` })),
].map((way) => ({ ...way, box: boxOf(...[0, 1].map((k) => way.line["points"].filter((_, i) => i % 2 === k)) as [number[], number[]], way.half + 4.01) }));
type Narrow = (typeof narrow)[number];
const BODY = 0.2, WALL = 0.22;

/** How far somebody at x, z is inside a side wall or off the steps their walk follows, in metres. 0 when all is well. */
function wrong(way: Narrow, x: number, z: number, onSteps: boolean): number {
  const { s, left, away } = way.line.near(x, z);
  if (s < 0.05 || s > way.line.length - 0.05 || Math.abs(Math.abs(left) - away) > 0.02) return 0;
  const past = away - way.half;
  if (past < -BODY) return 0;
  if (onSteps && past > 0) return past + BODY;
  const i = way.line.corners.findIndex((c) => c >= s);
  const wall = (left > 0 ? way.left : way.right).slice(Math.max(i - 1, 0), i + 1).some(Boolean);
  return wall && past < WALL + BODY ? Math.min(past + BODY, WALL + BODY - past) : 0;
}

interface Walk { way: Narrow; track: Track; from: number; to: number }
const at = { x: 0, z: 0, dx: 0, dz: 0 };
const tracks = new Set<Track>();
const doors: Door[] = [];
let ways: Ways;
/** The walks between every door and every place, and for each walk the narrow ways it may come near. */
const pairs: { node: number; to: string; found: Track[] }[] = [];
const close = new Map<Track, Narrow[]>();
/** For every narrow way one real walk in each direction, on it or beside it. */
const walks = new Map<string, Walk>();
beforeAll(() => {
  const places = JSON.parse(readFileSync(new URL("../../../data/campus/places.json", import.meta.url), "utf8")) as { id: string }[];
  ways = new Ways(nav, kindAt, [...places.map((p) => p.id), "STATION"]);
  doors.push(...[...ways.doors.values()].flat());
  for (const [from, { length }] of ways.doors) for (let d = 0; d < length; d++) for (const to of ways.doors.keys()) {
    const found = ways.between(from, to, d, false);
    pairs.push({ node: ways.doors.get(from)![d]!.node, to, found });
    for (const track of found) tracks.add(track);
  }
  for (const track of tracks) {
    const box = boxOf(track.x, track.z, 0);
    close.set(track, narrow.filter((way) => meet(way.box, box)));
  }
  for (const track of tracks) for (const way of close.get(track)!) {
    const near: { i: number; s: number; on: boolean }[] = [];
    for (let i = 0; i < track.x.length; i++) {
      if (!holds(way.box, track.x[i]!, track.z[i]!)) continue;
      const { s, away } = way.line.near(track.x[i]!, track.z[i]!);
      if (away < way.half + 2 && s > 0.05 && s < way.line.length - 0.05) near.push({ i, s, on: away < way.half });
    }
    if (!near.length) continue;
    const [first, last] = [near[0]!, near.at(-1)!];
    const key = `${way.name}, ${near.filter((n) => n.on).length > near.length / 2 ? "on" : "beside"}, ${last.s > first.s}`;
    const known = walks.get(key);
    // The walk with the longest run-up shows most.
    if (!known || Math.min(first.i, 14) > Math.min(known.from, 14)) walks.set(key, { way, track, from: first.i, to: last.i });
  }
}, 120_000);

it("no walk leads through a side wall or beside the steps", () => {
  const bad = new Map<string, { points: number; worst: number }>();
  let points = 0;
  for (const track of tracks) for (const way of close.get(track)!) for (let i = 1; i < track.x.length - 1; i++) {
    if (!holds(way.box, track.x[i]!, track.z[i]!)) continue;
    const middle = way.line.near(track.x[i]!, track.z[i]!);
    if (middle.away > way.half + 4) continue;
    for (const lane of [track.low[i]!, (track.low[i]! + track.high[i]!) / 2, track.high[i]!]) {
      pointOn(track, i, lane, at);
      points++;
      const off = wrong(way, at.x, at.z, way.steps && middle.away < way.half);
      if (!off) continue;
      const row = bad.get(way.name) ?? { points: 0, worst: 0 };
      bad.set(way.name, { points: row.points + 1, worst: Math.max(row.worst, off) });
    }
  }
  const found = [...bad].sort((a, b) => b[1].worst - a[1].worst).map(([name, { points: n, worst }]) => `  ${name}: ${n}, up to ${worst.toFixed(2)} m`);
  const all = [...bad.values()].reduce((n, b) => n + b.points, 0);
  console.log(`${tracks.size} walks; ${new Set([...walks.values()].map((w) => w.way)).size} of ${narrow.length} narrow ways are on or beside one\nedges: ${all} of ${points} points wrong\n${found.join("\n")}`);
  expect(all).toBe(0);
  // Without the walls there are 6377 walks. Only those through a gap that nobody fits in may be missing.
  expect(tracks.size).toBeGreaterThan(6340);
});

it("walks stay so close to their bare paths that none near the visitor is left out unmade", () => {
  const astray = new Set<string>();
  let points = 0, left = 0;
  for (const { node, to, found } of pairs) {
    const tree = ways["tree"](to, false);
    if (!ways["comes"](node, tree, 434, -226, 130 + ASTRAY)) left++;
    for (const { x, z } of found) for (let i = 0; i < x.length; i += i < 4 || i > x.length - 6 ? 1 : 3, points++) if (!ways["comes"](node, tree, x[i]!, z[i]!, ASTRAY)) astray.add(`${node} to ${to}`);
  }
  console.log(`${points} points, ${astray.size} walks astray; ${left} of ${pairs.length} pairs do not come near the station`);
  expect([...astray]).toEqual([]);
  expect(left).toBeGreaterThan(pairs.length / 2);
});

/** Sends friends along each walk at the same time, so some meet others there and must keep to the way as well. */
function send(size: number, home: number, starts: { track: Track; begin: number }[], snowDepth: number) {
  const crowd = stage(starts.length * size, size);
  const feelsLike = snowDepth ? -8 : 8;
  const scene = sceneAt("2026-10-07T10:51:00-06:00", 0, 0, 0, {
    reach: 5000, hidden: () => false, weather: { temperature: feelsLike, feelsLike, windSpeed: 2, windFrom: 270, cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth, wetness: 0 },
  });
  crowd.update(1 / 30, scene);
  const groups = starts.map(({ track, begin }) => {
    const group: Group | null = size > 1 ? { members: [], speaker: 0, until: 0 } : null;
    return Array.from({ length: size }, (_, rank): Person => {
      const p = crowd.add(0, 0, group);
      crowd.send(p, track, begin, "vanish");
      p.home = home;
      p.pace = 1.25;
      p.s = crowd["tight"](p) ? begin - rank * 0.95 : begin - Math.floor(rank / 2) - rank * 0.12;
      p.lane = crowd["laneFor"](p);
      pointOn(track, p.s, p.lane, at);
      crowd.put(p, at.x, at.z, (Math.atan2(at.dx, -at.dz) * 180) / Math.PI);
      return p;
    });
  });
  return { groups, step: () => crowd.update(1 / 30, scene) };
}

it.each([["bare ground", 0], ["20 cm of snow", 0.2]])("friends draw together between the walls of steps and sunken ways, on %s", (name, snowDepth) => {
  const all = [...walks.values()];
  const lines: string[] = [name];
  let sum = 0, fastest = 0, waiting = 0;
  for (const size of [1, 2, 3, 4]) for (const home of [0.35, 0.8]) {
    const { groups, step } = send(size, home, all.map(({ track, from }) => ({ track, begin: Math.max(from - 14, 1) })), snowDepth);
    const found = all.map(({ way }) => ({ way, bodies: 0, out: 0, worst: 0, sideways: 0, fast: 0 }));
    const last = groups.map((g) => g.map((p) => ({ x: p.pose.x, z: p.pose.z })));
    for (let f = 0; f < 30 * 60; f++) {
      const before = groups.map((g) => g.map((p) => p.lane));
      step();
      for (const [i, people] of groups.entries()) for (const [k, p] of people.entries()) {
        const { way, track, to } = all[i]!;
        const g = found[i]!, was = last[i]![k]!;
        const speed = Math.hypot(p.pose.x - was.x, p.pose.z - was.z) * 30;
        [was.x, was.z] = [p.pose.x, p.pose.z];
        if (p.track !== track || p.s > to + 4) continue;
        if (f) g.fast = Math.max(g.fast, speed);
        g.sideways = Math.max(g.sideways, Math.abs(p.lane - before[i]![k]!) * 30);
        pointOn(track, p.s, 0, at);
        const middle = way.line.near(at.x, at.z);
        if (middle.away > way.half + 4) continue;
        const off = wrong(way, p.pose.x, p.pose.z, way.steps && middle.away < way.half);
        g.bodies++;
        if (off) g.out++;
        g.worst = Math.max(g.worst, off);
      }
    }
    const [bodies, out] = [found.reduce((n, g) => n + g.bodies, 0), found.reduce((n, g) => n + g.out, 0)];
    sum += out;
    fastest = Math.max(fastest, ...found.map((g) => g.fast));
    // A minute is enough for everybody to get past, others in the way included.
    const stuck = groups.flatMap((g, i) => g.filter((p) => p.track === all[i]!.track && p.s < Math.min(all[i]!.to, all[i]!.track.length - 1)).map((p) => `    still at ${p.s.toFixed(1)} m of ${all[i]!.from} to ${all[i]!.to}, v ${p.v.toFixed(2)}, ${all[i]!.way.name}`));
    waiting += stuck.length;
    lines.push(`${size} friends, ${home} m right: ${out} of ${bodies} (${((out / bodies) * 100).toFixed(2)} %), on ${found.filter((g) => g.out).length} of ${found.length} walks, fastest sideways ${Math.max(...found.map((g) => g.sideways)).toFixed(2)} m/s, fastest body ${Math.max(...found.map((g) => g.fast)).toFixed(2)} m/s`);
    lines.push(...stuck.slice(0, 12));
    for (const g of found.filter((g) => g.out).sort((a, b) => b.worst - a.worst).slice(0, 8)) lines.push(`    ${g.way.name}: ${g.out} of ${g.bodies}, up to ${g.worst.toFixed(2)} m`);
  }
  console.log(lines.join("\n"));
  expect(sum).toBe(0);
  expect(waiting).toBe(0);
  // Nobody jumps to get there: the pace here is 1.25 m/s, and friends hurry a little to catch up.
  expect(fastest).toBeLessThan(2);
}, 240_000);

/** For every door one walk that begins at it and one that ends there. */
function throughDoors() {
  const through = new Map<string, { track: Track; end: boolean; door: Door }>();
  for (const track of tracks) for (const end of [false, true]) {
    const i = end ? track.x.length - 1 : 0;
    const away = (d: Door) => Math.hypot(d.x - track.x[i]!, d.z - track.z[i]!);
    const door = doors.reduce((a, b) => (away(b) < away(a) ? b : a));
    if (track.length > 20 && away(door) < 1) through.set(`${door.x},${door.z},${end}`, { track, end, door });
  }
  return [...through.values()];
}

it("four friends go through a door one after the other, not through the wall beside it", () => {
  const all = throughDoors();
  const { groups, step } = send(4, 0.8, all.map(({ track, end }) => ({ track, begin: end ? track.length - 12 : 0 })), 0);
  const past: number[] = [];
  const last = groups.map((g) => g.map(() => NaN));
  for (let f = 0; f < 30 * 20; f++) {
    step();
    for (const [i, people] of groups.entries()) for (const [k, p] of people.entries()) {
      const { track, end, door } = all[i]!;
      if (p.track !== track || (end ? track.length - p.s : p.s) > 3) continue;
      const a = (door.facing * Math.PI) / 180;
      const [dx, dz] = [p.pose.x - door.x, p.pose.z - door.z];
      const out = dx * Math.sin(a) - dz * Math.cos(a);
      if (out * last[i]![k]! < 0) past.push(Math.abs(dx * Math.cos(a) + dz * Math.sin(a)));
      last[i]![k] = out;
    }
  }
  past.sort((a, b) => a - b);
  console.log(`${all.length} ways through doors, ${past.length} people: middle ${past[past.length >> 1]!.toFixed(2)} m, 99 % ${past[Math.floor(past.length * 0.99)]!.toFixed(2)} m, worst ${past.at(-1)!.toFixed(2)} m from the middle of the door`);
  expect(past.length).toBeGreaterThan(all.length * 3);
  expect(past.at(-1)).toBeLessThan(0.45);
}, 120_000);

it.each([["out of", false], ["in at", true]])("somebody who goes %s a door ahead of the friend they follow does not stop in it", (_, end) => {
  const all = throughDoors().filter((way) => way.end === end);
  const { groups, step } = send(2, 0.35, all.map(({ track }) => ({ track, begin: end ? track.length - 6 : -2 })), 0);
  // The one who leads comes 2.5 m behind, as after somebody walked between the two.
  for (const [i, [leader, p]] of groups.entries()) {
    p!.s = leader!.s + 2.5;
    p!.lane = 0;
    pointOn(all[i]!.track, p!.s, 0, at);
    [p!.pose.x, p!.pose.z] = [at.x, at.z];
    p!.v = leader!.v = 1.25;
  }
  const waits = groups.map(() => 0);
  for (let f = 0; f < 30 * 10; f++) {
    step();
    for (const [i, [, p]] of groups.entries()) {
      const { track } = all[i]!;
      if (p!.track === track && Math.abs(end ? track.length - p!.s : p!.s) < 1.5 && p!.v < 0.2) waits[i]! += 1 / 30;
    }
  }
  const long = all.flatMap(({ door }, i) => (waits[i]! > 1 ? [`${door.x}, ${door.z}: ${waits[i]!.toFixed(1)} s`] : []));
  console.log(`${all.length} doors, the longest wait in one ${Math.max(...waits).toFixed(1)} s, ${long.length} over 1 s`);
  expect(all.length).toBeGreaterThan(50);
  expect(long).toEqual([]);
}, 60_000);
