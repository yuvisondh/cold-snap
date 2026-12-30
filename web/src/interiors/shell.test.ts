import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { PAINTED, SHADE, whole } from "./build";
import { Edge, Floors, type Plan } from "./plan";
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

const room = {
  pieces: [{ place: "A", kind: "floor", h: 2.8, y: 0, rings: [[2, 2, 10, 2, 10, 8, 2, 8]] }],
  walls: [[0, 2, 2, 10, 2, Edge.Outer], [0, 10, 2, 10, 8, Edge.Outer], [0, 10, 8, 2, 8, Edge.Outer], [0, 2, 8, 2, 2, Edge.Outer]],
  doors: [], lifts: [], signs: [], outsides: [], nodes: [],
} as unknown as Plan;

test("a wall begins at the floor, not behind the upper edge of the skirting", () => {
  const heights = [...whole(make(room).make("shell", "0,0"))].flatMap(([family, { position, normal }]) =>
    [...position].flatMap((x, i) => (family !== SHADE && i % 3 === 0 && x === 2 && normal[i]! > 0.9 ? [position[i + 1]!] : [])));
  expect(Math.min(...heights)).toBe(0);
  expect(Math.max(...heights)).toBeGreaterThan(2.8);
});

test("the faces that keep the sun out reach past every joint of a room", () => {
  const { position } = whole(make(room).make("shell", "0,0")).get(SHADE)!;
  const reach = [0, 1, 2].map((k) => position.filter((_, i) => i % 3 === k)).map((all) => [Math.min(...all), Math.max(...all)] as const);
  for (const [[low, high], [from, to]] of [[reach[0]!, [2, 10]], [reach[1]!, [0, 2.8]], [reach[2]!, [2, 8]]] as const) {
    expect(low).toBeLessThan(from - 0.1);
    expect(high).toBeGreaterThan(to + 0.1);
  }
  // Under the ceiling nothing hangs in the way of the light from a window.
  for (let i = 0; i < position.length; i += 3) {
    const [x, y, z] = [position[i]!, position[i + 1]!, position[i + 2]!];
    if (y > 0 && y < 2.8) expect(Math.min(x - 2, 10 - x, z - 2, 8 - z)).toBeLessThan(0.001);
  }
});
