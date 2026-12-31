import { expect, test } from "vitest";
import { plan, floors } from "../player/site.testkit";
import { paths, terrain } from "../player/walkers.testkit";
import { PERSON } from "../player/walker";
import { lineOf } from "../nav/graph";
import { FREE, Lines } from "./lines";
import { Shell } from "./shell";
import type { Block } from "./solids";

/** Metres from a spot to a box, seen from above. */
function away({ x, z, ux, uz, wide, deep }: Block, px: number, pz: number): number {
  const [u, v] = [(px - x) * ux + (pz - z) * uz, (pz - z) * ux - (px - x) * uz];
  return Math.hypot(Math.max(Math.abs(u) - wide / 2, 0), Math.max(Math.abs(v) - deep / 2, 0));
}

/** The mapped lines indoors that have something within `room` metres of them, looked at every 5 cm. */
function blocked(things: Block[], room: number): string[] {
  const said: string[] = [];
  for (const [i, edge] of paths.edges.entries()) {
    if (edge.in === undefined || edge.shut || edge.on === "elevator" || edge.m < 0.3) continue;
    const [a, b] = [paths.nodes[edge.a]!.y, paths.nodes[edge.b]!.y];
    const [low, high] = [Math.min(a ?? b!, b ?? a!), Math.max(a ?? b!, b ?? a!)];
    const line = lineOf(paths.nodes, edge);
    const near = things.filter((t) => t.y > low - 1 && t.y < high + 1);
    let worst: { far: number; t: Block } | null = null;
    for (let k = 1; k < line.length; k++) {
      const [[x1, z1], [x2, z2]] = [line[k - 1]!, line[k]!];
      const close = near.filter((t) => Math.hypot(t.x - (x1 + x2) / 2, t.z - (z1 + z2) / 2) < Math.hypot(x2 - x1, z2 - z1) / 2 + Math.hypot(t.wide, t.deep) / 2 + room);
      const count = Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 0.05) || 1;
      for (const t of close) for (let s = 0; s <= count; s++) {
        const far = away(t, x1 + ((x2 - x1) * s) / count, z1 + ((z2 - z1) * s) / count);
        if (far < room - 0.002 && far < (worst?.far ?? Infinity)) worst = { far, t };
      }
    }
    if (worst) said.push(`line ${i} in ${edge.in}: ${worst.t.wide.toFixed(1)} x ${worst.t.deep.toFixed(1)} m at ${worst.t.x.toFixed(1)}, ${worst.t.y.toFixed(1)}, ${worst.t.z.toFixed(1)}, ${worst.far.toFixed(2)} m away`);
  }
  return said;
}

test.each(["laptop", "phone"])("nothing stands on a mapped line or within a visitor's body and a hand of it, on a %s", (tier) => {
  expect(FREE).toBeGreaterThanOrEqual(PERSON.radius + 0.1);
  const all = (lines?: Lines) => [...new Shell(plan, floors, { ground: (x, z) => terrain.heightAt(x, z), names: new Map(), simple: tier === "phone", slush: () => 0, lines }).blocks()];
  const [before, after] = [all(), all(new Lines(paths))];
  const [was, now] = [blocked(before, FREE), blocked(after, FREE)];
  console.log(`${tier}: ${was.length} lines with something within ${FREE} m of ${paths.edges.filter((e) => e.in !== undefined && !e.shut && e.m >= 0.3).length} lines before, ${now.length} now; ${before.length} things before, ${after.length} now`);
  if (was.length) console.log(was.slice(0, 40).join("\n"));
  // Without the rule there is something to find, so the test can see it.
  expect(was.length).toBeGreaterThan(0);
  expect(now).toEqual([]);
  // The rule takes away what is in the way and no more.
  expect(after.length).toBeGreaterThan(before.length * 0.9);
});
