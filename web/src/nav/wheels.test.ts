import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { along, CELL, curbsOn, doors, drawn, EDGE, edgeAt, file, kerbs, LIMIT, open, profiles, steepParts, uncheckedCurbs, type Steep } from "./wheels.testkit";
import { lineOf, type XZ } from "./graph";

/**
 * Marks for step-free walks in data/osm/paths.json, measured on the ground that the page draws. fetch_paths.py knows
 * nothing of that ground and leaves them out, so after fetch_paths.py and fetch_streets.py, or a change to decks:
 *
 *   SAVE=1 npx vitest run web/src/nav/wheels.test.ts          writes them
 *   LIST=/some/file npx vitest run web/src/nav/wheels.test.ts  lists every steep part with its place and cause
 */
const { edges, nodes } = file;
const all = profiles();
const parts = steepParts(all);
const cm = ([x, z]: XZ): XZ => [Math.round(x * 100) / 100, Math.round(z * 100) / 100];

/** Parts of one line that touch are one. */
function marks(): Map<number, [XZ, XZ][]> {
  const joined: Steep[] = [];
  for (const p of parts) {
    const last = joined.at(-1);
    if (last?.edge === p.edge && p.from <= last.to) last.to = Math.max(last.to, p.to);
    else joined.push({ ...p });
  }
  const out = new Map<number, [XZ, XZ][]>();
  for (const { edge, from, to } of joined) {
    const { line } = all.get(edge)!;
    out.set(edge, [...(out.get(edge) ?? []), [cm(along(line, from)), cm(along(line, to))]]);
  }
  return out;
}

/** Entrances whose door has a step before it, by place and number, with its height. */
function doorsteps(): Map<string, number> {
  const high = doors.map((door) => ({ door, cm: Math.round(edgeAt(door)) })).filter((d) => d.cm > EDGE);
  return new Map(Object.entries(file.places).flatMap(([id, { entrances }]) => entrances.flatMap((e, i): [string, number][] => {
    const [x, z] = e.door ?? e.wall;
    const found = high.find(({ door }) => Math.hypot(door.x - x!, door.z - z!) < 0.35);
    return found ? [[`${id} ${i}`, found.cm]] : [];
  })));
}

test("steep parts, curbs and steps at doors in paths.json are those of the ground that is drawn", { timeout: 60_000 }, () => {
  const [steep, curbs, steps] = [marks(), uncheckedCurbs(), doorsteps()];
  const entrances = Object.entries(file.places).flatMap(([id, place]) => place.entrances.map((entrance, i) => ({ name: `${id} ${i}`, entrance })));
  if (process.env.LIST) writeFileSync(process.env.LIST, list());
  if (process.env.SAVE) {
    edges.forEach((e, i) => {
      delete e.steep;
      delete e.curb;
      if (steep.has(i)) e.steep = steep.get(i)!;
      if (curbs.has(i)) e.curb = true;
    });
    for (const { name, entrance } of entrances) {
      delete entrance.step;
      if (steps.has(name)) entrance.step = steps.get(name)!;
    }
    writeFileSync(new URL("../../../data/osm/paths.json", import.meta.url), JSON.stringify(file) + "\n");
  }
  const old = "paths.json is older than the ground: SAVE=1 npx vitest run web/src/nav/wheels.test.ts";
  expect(edges.flatMap((e, i) => (e.steep ? [[i, e.steep]] : [])), old).toEqual([...steep].sort(([i], [j]) => i - j));
  expect(edges.flatMap((e, i) => (e.curb ? [i] : [])), old).toEqual([...curbs].sort((i, j) => i - j));
  expect(entrances.flatMap(({ name, entrance }) => (entrance.step ? [[name, entrance.step]] : [])), old).toEqual([...steps]);
});

test("a step at a door counts from 5.5 cm up, because the ground is laid up to 5 cm under every sill", () => {
  const edges = doors.map(edgeAt).sort((a, b) => a - b);
  expect(edges.length).toBeGreaterThan(120);
  // Where the land falls across a door, only its lower side is 5 cm under the sill.
  const usual = edges[edges.length >> 1]!;
  expect(usual).toBeGreaterThan(4);
  expect(usual).toBeLessThan(5.5);
  const told = doorsteps();
  expect(Math.min(...told.values())).toBe(EDGE + 1);
  expect(edges.filter((cm) => cm >= EDGE + 0.5).length).toBe(told.size);
  // Biological Sciences, Engineering B and E, and one of Science Theatres wait: `WAITING` in data/fetch_streets.py.
  expect(told.size).toBe(4);
});

test("nearly every line has a height all along", () => {
  const without = [...all].filter(([, p]) => p.y.some((y) => y === null)).map(([i]) => i);
  expect(all.size).toBeGreaterThan(4000);
  expect(without.length, `${without}`).toBeLessThan(10);
});

test("no line that is open to wheels crosses a curb that the map calls raised", () => {
  const raised = kerbs("raised");
  expect(raised.length).toBeGreaterThan(15);
  const found = edges.flatMap((e, i) => (e.on !== "crossing" || !open(e) ? [] : curbsOn(lineOf(nodes, e)).filter((p) => raised.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1)).map((p) => `${i} at ${cm(p)}`)));
  expect(found).toEqual([]);
});

test("the ramp north of CCIT is flat enough for wheels, from the path below to the door above", () => {
  const ramp = edges.find((e) => e.on === "path" && [e.a, e.b].every((n) => [[-341.96, -275.29], [-332, -269.58]].some(([x, z]) => Math.hypot(nodes[n]!.x - x!, nodes[n]!.z - z!) < 0.1)))!;
  expect(open(ramp)).toBe(true);
  const line = lineOf(nodes, ramp);
  const metres = line.slice(1).reduce((sum, [x, z], i) => sum + Math.hypot(x - line[i]![0], z - line[i]![1]), 0);
  expect(metres).toBeGreaterThan(45);
  // Every 5 cm, in the middle and under the wheels on both sides.
  const middle = Array.from({ length: Math.floor(metres / 0.05) }, (_, i) => along(line, i * 0.05));
  for (const side of [-0.35, 0, 0.35]) {
    const y = drawn(middle.map(([x, z], i): XZ => {
      const [ax, az] = middle[Math.max(0, i - 1)]!, [bx, bz] = middle[Math.min(middle.length - 1, i + 1)]!;
      const m = Math.hypot(bx - ax, bz - az);
      return [x - (side * (bz - az)) / m, z + (side * (bx - ax)) / m];
    }));
    const most = (heights: number[], over: number) => Math.max(...heights.slice(over).map((v, i) => Math.abs(v - heights[i]!)));
    expect(most(y, 40) / 2, `slope over 2 m, ${side} m aside`).toBeLessThan(LIMIT);
    // Nothing on it is a lip, however short, nor where it meets the paving below and the landing above.
    expect(most(y, 2), `rise over 10 cm, ${side} m aside`).toBeLessThan(0.01);
  }
});

test("wheels reach the door of Trailer B by the ramp beside its steps", () => {
  const near = (n: number, [x, z]: XZ) => Math.hypot(nodes[n]!.x - x, nodes[n]!.z - z) < 0.1;
  const from = ([a, b]: [XZ, XZ]) => edges.filter((e) => (near(e.a, a) && near(e.b, b)) || (near(e.a, b) && near(e.b, a)));
  for (const piece of [[[88.22, -255.77], [83.26, -259.9]], [[83.26, -259.9], [83.26, -261.47]]] as [XZ, XZ][]) {
    const [edge, ...more] = from(piece);
    expect(more).toEqual([]);
    expect(edge && open(edge) && !edge.steep && !edge.curb && !edge.steps, `${piece}`).toBe(true);
  }
});

/** Steep parts as text, the steepest first within each cause. */
function list(): string {
  const names = { ground: "the City's ground", deck: "decks and ramps", floor: "floors and doors", paving: "our paving, where the City's ground is not steep" };
  return Object.entries(names).map(([cause, name]) => {
    const some = parts.filter((p) => p.cause === cause).sort((a, b) => b.slope - a.slope);
    const lines = some.map((p) => `${(100 * p.slope).toFixed(1).padStart(6)} % (City ${(100 * p.bare).toFixed(1)} %)  ${(p.to - p.from).toFixed(1)} m of edge ${p.edge}, ${edges[p.edge]!.in ?? ""} ${edges[p.edge]!.on} at ${cm(p.at)}`);
    return `${name}: ${some.length} parts, ${some.reduce((m, p) => m + p.to - p.from, 0).toFixed(0)} m\n${lines.join("\n")}\n`;
  }).join("\n") + `\nOver 1:${Math.round(1 / LIMIT)} on 2 m, read every ${CELL} m.\n`;
}
