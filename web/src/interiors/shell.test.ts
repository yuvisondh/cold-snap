import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { PAINTED, whole } from "./build";
import { Floors, type Plan } from "./plan";
import type { Sheet } from "./sheet";
import { Shell } from "./shell";

/** Rooms as a phone makes them, in winter. The sign over a door needs a picture, which a test cannot paint. */
const make = (plan: Plan) => {
  const shell = new Shell(plan, new Floors(plan.pieces), { ground: () => 0, names: new Map(), simple: true, slush: () => 0.85 });
  shell.sheet = { exit: [0, 0, 1, 1] } as unknown as Sheet;
  return shell;
};

test("no floor, wall or ceiling has worn edges in a paint that leaves out spots", { timeout: 60000 }, () => {
  const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
  const shell = make(plan);
  let drawn = 0;
  for (let c = -60; c < 60; c++) for (let r = -60; r < 60; r++) for (const kind of ["shell", "far"] as const) {
    if (!shell.has(`${c},${r}`)) continue;
    for (const [family, { color }] of whole(shell.make(kind, `${c},${r}`))) {
      drawn++;
      // Green carries how worn an edge is.
      if (PAINTED.has(family)) expect(color.every((worn, i) => i % 4 !== 1 || worn === 0), `${kind} ${c},${r}: ${family}`).toBe(true);
    }
  }
  expect(drawn).toBeGreaterThan(100);
});
