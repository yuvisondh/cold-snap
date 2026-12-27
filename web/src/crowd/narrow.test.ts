import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { ramps, steps } from "../../../data/osm/streets.json";
import { Line } from "../streets/lines";
import { kindAt, nav } from "./ground.testkit";
import type { Group, Person } from "./sim";
import { sceneAt, stage } from "./stage.testkit";
import { pointOn, Ways, type Track } from "./ways";

/** Steps have a low wall on both sides. Ways sunk into the ground have one where the ground beside them is at least 40 cm higher. */
const deep = (side: number[], floor: number[]) => side.map((y, i) => y - floor[i]! >= 0.4);
const narrow = [
  ...steps.map(({ p, w }) => ({ line: new Line(p), half: w / 2, steps: true, left: p.map(() => true), right: p.map(() => true), name: `steps at ${p[0]}, ${p[1]}, ${w} m wide` })),
  ...ramps.map(({ p, w, f, l, r }) => ({ line: new Line(p), half: w / 2, steps: false, left: deep(l, f), right: deep(r, f), name: `sunken way at ${p[0]}, ${p[1]}, ${w} m wide` })),
];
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
/** For every narrow way one real walk in each direction, on it or beside it. */
const walks = new Map<string, Walk>();
beforeAll(() => {
  const places = JSON.parse(readFileSync(new URL("../../../data/campus/places.json", import.meta.url), "utf8")) as { id: string }[];
  const ways = new Ways(nav, kindAt, [...places.map((p) => p.id), "STATION"]);
  for (const [from, doors] of ways.doors) for (let d = 0; d < doors.length; d++) for (const to of ways.doors.keys()) for (const track of ways.between(from, to, d, false)) tracks.add(track);
  for (const track of tracks) for (const way of narrow) {
    const near: { i: number; s: number; on: boolean }[] = [];
    for (let i = 0; i < track.x.length; i++) {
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
  for (const track of tracks) for (const way of narrow) for (let i = 1; i < track.x.length - 1; i++) {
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
});

it("friends draw together between the walls of steps and sunken ways", () => {
  const all = [...walks.values()];
  const lines: string[] = [];
  let sum = 0;
  for (const size of [1, 2, 3, 4]) for (const home of [0.35, 0.8]) {
    // Everybody walks at once, so some meet others there and must keep to the way as well.
    const crowd = stage(all.length * size, size);
    const scene = sceneAt("2026-10-07T10:51:00-06:00", 0, 0, 0, { reach: 5000, hidden: () => false });
    crowd.update(1 / 30, scene);
    const groups = all.map(({ way, track, from, to }) => {
      const group: Group | null = size > 1 ? { members: [], speaker: 0, until: 0 } : null;
      const begin = Math.max(from - 14, 1);
      const people: Person[] = [];
      for (let rank = 0; rank < size; rank++) {
        const p = crowd.add(0, 0, group);
        crowd.send(p, track, begin, "vanish");
        p.home = home;
        p.pace = 1.25;
        p.s = Math.max(begin - rank * 0.4, 0.3);
        p.lane = Math.min(Math.max((rank % 2 ? 0.36 : -0.36) + home, track.low[begin]!), track.high[begin]!);
        pointOn(track, p.s, p.lane, at);
        crowd.put(p, at.x, at.z, (Math.atan2(at.dx, -at.dz) * 180) / Math.PI);
        people.push(p);
      }
      return { way, track, to, people, bodies: 0, out: 0, worst: 0, sideways: 0 };
    });
    for (let f = 0; f < 30 * 60; f++) {
      const before = groups.map((g) => g.people.map((p) => p.lane));
      crowd.update(1 / 30, scene);
      for (const [i, g] of groups.entries()) for (const [k, p] of g.people.entries()) {
        if (p.track !== g.track || p.s > g.to + 4) continue;
        g.sideways = Math.max(g.sideways, Math.abs(p.lane - before[i]![k]!) * 30);
        pointOn(g.track, p.s, 0, at);
        const middle = g.way.line.near(at.x, at.z);
        if (middle.away > g.way.half + 4) continue;
        const off = wrong(g.way, p.pose.x, p.pose.z, g.way.steps && middle.away < g.way.half);
        g.bodies++;
        if (off) g.out++;
        g.worst = Math.max(g.worst, off);
      }
    }
    const [bodies, out] = [groups.reduce((n, g) => n + g.bodies, 0), groups.reduce((n, g) => n + g.out, 0)];
    sum += out;
    lines.push(`${size} friends, ${home} m right: ${out} of ${bodies} (${((out / bodies) * 100).toFixed(2)} %), on ${groups.filter((g) => g.out).length} of ${groups.length} walks, fastest sideways ${Math.max(...groups.map((g) => g.sideways)).toFixed(2)} m/s`);
    for (const g of groups.filter((g) => g.out).sort((a, b) => b.worst - a.worst).slice(0, 8)) lines.push(`    ${g.way.name}: ${g.out} of ${g.bodies}, up to ${g.worst.toFixed(2)} m`);
  }
  console.log(lines.join("\n"));
  expect(sum).toBe(0);
}, 240_000);
