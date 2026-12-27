import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { along, CELL, curbsOn, file, kerbs, LIMIT, open, profiles, steepParts, uncheckedCurbs, type Steep } from "./wheels.testkit";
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

test("steep parts and curbs in paths.json are those of the ground that is drawn", { timeout: 60_000 }, () => {
  const [steep, curbs] = [marks(), uncheckedCurbs()];
  if (process.env.LIST) writeFileSync(process.env.LIST, list());
  if (process.env.SAVE) {
    edges.forEach((e, i) => {
      delete e.steep;
      delete e.curb;
      if (steep.has(i)) e.steep = steep.get(i)!;
      if (curbs.has(i)) e.curb = true;
    });
    writeFileSync(new URL("../../../data/osm/paths.json", import.meta.url), JSON.stringify(file) + "\n");
  }
  const old = "paths.json is older than the ground: SAVE=1 npx vitest run web/src/nav/wheels.test.ts";
  expect(edges.flatMap((e, i) => (e.steep ? [[i, e.steep]] : [])), old).toEqual([...steep].sort(([i], [j]) => i - j));
  expect(edges.flatMap((e, i) => (e.curb ? [i] : [])), old).toEqual([...curbs].sort((i, j) => i - j));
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

/** Steep parts as text, the steepest first within each cause. */
function list(): string {
  const names = { ground: "the City's ground", deck: "decks and ramps", floor: "floors and doors", paving: "our paving, where the City's ground is not steep" };
  return Object.entries(names).map(([cause, name]) => {
    const some = parts.filter((p) => p.cause === cause).sort((a, b) => b.slope - a.slope);
    const lines = some.map((p) => `${(100 * p.slope).toFixed(1).padStart(6)} % (City ${(100 * p.bare).toFixed(1)} %)  ${(p.to - p.from).toFixed(1)} m of edge ${p.edge}, ${edges[p.edge]!.in ?? ""} ${edges[p.edge]!.on} at ${cm(p.at)}`);
    return `${name}: ${some.length} parts, ${some.reduce((m, p) => m + p.to - p.from, 0).toFixed(0)} m\n${lines.join("\n")}\n`;
  }).join("\n") + `\nOver 1:${Math.round(1 / LIMIT)} on 2 m, read every ${CELL} m.\n`;
}
