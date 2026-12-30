import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { SHADE, whole } from "./build";
import { THINGS } from "./dress";
import { Edge, Floors, type Plan } from "./plan";
import type { Sheet } from "./sheet";
import { CELL, Shell } from "./shell";

/** Rooms as a phone makes them, in winter. The sign over a door needs a picture, which a test cannot paint. */
const make = (plan: Plan) => {
  const shell = new Shell(plan, new Floors(plan.pieces), { ground: () => 0, names: new Map(), simple: true, slush: () => 0.85 });
  shell.sheet = { exit: [0, 0, 1, 1] } as unknown as Sheet;
  return shell;
};

test("paint in rooms leaves out no spots, and asks for scuffs only at the foot of walls", { timeout: 60000 }, () => {
  const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
  const shell = make(plan);
  let [drawn, scuffed] = [0, 0];
  for (let c = -60; c < 60; c++) for (let r = -60; r < 60; r++) for (const kind of ["shell", "far"] as const) {
    if (!shell.has(`${c},${r}`)) continue;
    for (const [family, { position, normal, color, index }] of whole(shell.make(kind, `${c},${r}`))) {
      drawn++;
      // Green carries how worn an edge is. Pictures are printed with the paint of road lines, which leaves out spots there.
      if (family === "print") expect(color.every((worn, i) => i % 4 !== 1 || worn === 0), `${kind} ${c},${r}`).toBe(true);
      if (family !== "paint") continue;
      // Blue is dirt. On a wall it has to run out upwards, or the look for rooms cannot tell how high a place lies above the floor.
      for (let i = 0; i < index.length; i += 3) {
        const [low, , high] = [0, 1, 2].map((k) => index[i + k]!).sort((p, q) => position[p * 3 + 1]! - position[q * 3 + 1]!) as [number, number, number];
        if (Math.abs(normal[low * 3 + 1]!) > 0.5 || color[low * 4 + 2]! < 255 || position[high * 3 + 1]! - position[low * 3 + 1]! < 0.3) continue;
        scuffed++;
        expect(color[high * 4 + 2], `${kind} ${c},${r}`).toBe(0);
      }
    }
  }
  expect(drawn).toBeGreaterThan(100);
  expect(scuffed).toBeGreaterThan(1000);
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

test("each thing on a wall is made once, with the square it stands in", { timeout: 60000 }, () => {
  const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
  const shell = make(plan);
  const f = [0, 0, 1, 1] as const, many = Array.from({ length: 60 }, () => f);
  shell.sheet = { posters: many, menus: many, vending: many, screens: many, arrows: { left: f, up: f, right: f }, exit: f, frog: f, mural: f, name: () => ({ frame: f, wide: 8 }) } as unknown as Sheet;
  const made = new Map<string, string>();
  const spots = new Map<string, [number, number][]>();
  const { cells, things } = shell as unknown as { cells: Map<string, unknown>; things: Map<number, { word: string; from: number }[]> };
  for (const name of cells.keys()) for (const [family, { position, index }] of whole(shell.make("details", name))) {
    const [c, r] = name.split(",").map(Number) as [number, number];
    for (let i = 0; i < index.length; i += 3) {
      const corners = [0, 1, 2].map((k) => [...position.subarray(index[i + k]! * 3, index[i + k]! * 3 + 3)].map((v) => v.toFixed(3)).join());
      const key = `${family} ${corners.join(" ")}`;
      if ((made.get(key) ?? name) !== name) throw new Error(`${key} in ${made.get(key)} and ${name}`);
      made.set(key, name);
    }
    for (let i = 0; i < position.length; i += 3) {
      const [x, z] = [position[i]!, position[i + 2]!];
      // Half of the widest thing, 5.4 m, can reach over the edge.
      if (Math.max(Math.abs(x - (c + 0.5) * CELL), Math.abs(z - (r + 0.5) * CELL)) > CELL / 2 + 4) throw new Error(`${family} of ${name} at ${x.toFixed(1)}, ${z.toFixed(1)}`);
      const metre = `${Math.floor(x)},${Math.floor(z)}`;
      spots.get(metre)?.push([x, z]) ?? spots.set(metre, [[x, z]]);
    }
  }
  expect(things.size).toBeGreaterThan(300);
  for (const [n, list] of things) for (const { word, from } of list) {
    const [, x1, z1, x2, z2] = plan.walls[n]!;
    const m = Math.hypot(x2 - x1, z2 - z1), [ux, uz] = [(x2 - x1) / m, (z2 - z1) / m];
    const [x, z] = [x1 + ux * (from + THINGS[word]!.wide / 2), z1 + uz * (from + THINGS[word]!.wide / 2)];
    const around = [-3, -2, -1, 0, 1, 2, 3].flatMap((a) => [-3, -2, -1, 0, 1, 2, 3].flatMap((b) => spots.get(`${Math.floor(x) + a},${Math.floor(z) + b}`) ?? []));
    const here = around.some(([px, pz]) => Math.abs((px - x) * uz - (pz - z) * ux) < 1 && Math.abs((px - x) * ux + (pz - z) * uz) <= THINGS[word]!.wide / 2);
    if (!here) throw new Error(`no ${word} at ${x.toFixed(1)}, ${z.toFixed(1)}`);
  }
});
