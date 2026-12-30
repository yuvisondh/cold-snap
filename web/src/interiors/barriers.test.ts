import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { Barriers } from "./barriers";
import { Edge, heightOf, type Plan } from "./plan";

/** Two rooms of 4 by 4 m side by side with a door of 1 m between them, and a tunnel 5 m below. */
const rooms = {
  pieces: [
    { place: "A", kind: "floor", h: 2.8, y: 0, rings: [[0, 0, 4, 0, 4, 4, 0, 4]] },
    { place: "A", kind: "floor", h: 2.8, y: 0, rings: [[4, 0, 8, 0, 8, 4, 4, 4]] },
    { place: null, kind: "floor", h: 2.4, y: -5, rings: [[0, 0, 8, 0, 8, 1.5, 0, 1.5]] },
  ],
  walls: [
    [0, 4, 0, 4, 1.5, Edge.Inner], [0, 4, 1.5, 4, 2.5, Edge.Header], [0, 4, 2.5, 4, 4, Edge.Inner],
    [0, 0, 0, 8, 0, Edge.Outer], [1, 8, 0, 8, 4, Edge.Outer], [2, 0, 1.5, 8, 1.5, Edge.Inner],
  ],
} as unknown as Plan;

test("a wall between two rooms is found, its door is open", () => {
  const { between } = new Barriers(rooms);
  expect(between(3.9, 1, 4.1, 1, 0)).toMatchObject({ x1: 4, z1: 0, z2: 1.5, y1: 0, h: 2.8 });
  expect(between(4.1, 1, 3.9, 1, 0)).not.toBeNull();
  expect(between(3.9, 2, 4.1, 2, 0)).toBeNull();
  expect(between(1, 1, 3, 3, 0)).toBeNull();
});

test("the first of several walls is the answer", () => {
  expect(new Barriers(rooms).between(1, 1, 9, 1, 0)).toMatchObject({ x1: 4 });
  expect(new Barriers(rooms).between(9, 1, 1, 1, 0)).toMatchObject({ x1: 8 });
});

test("a step that ends on a wall cannot go on through it, and corners are shut", () => {
  const { between } = new Barriers(rooms);
  expect(between(3.9, 1, 4, 1, 0) ?? between(4, 1, 4.1, 1, 0)).not.toBeNull();
  expect(between(4.1, 1, 4, 1, 0) ?? between(4, 1, 3.9, 1, 0)).not.toBeNull();
  expect(between(7.9, 0.1, 8.1, -0.1, 0)).not.toBeNull();
});

test("walls of another floor, steps and lintels stop nobody", () => {
  const { between } = new Barriers(rooms);
  expect(between(1, 1, 1, 2, 0)).toBeNull();
  expect(between(1, 1, 1, 2, -5)).not.toBeNull();
});

test("walls near a place are listed once each", () => {
  const { near } = new Barriers(rooms);
  expect(near(3.5, 1, 0, 0.6)).toHaveLength(1);
  expect(near(4, 1, 0, 9)).toHaveLength(4);
  expect(near(2, 3, 0, 1)).toHaveLength(0);
});

test("every solid wall of the campus stands in the way of whoever walks at it", () => {
  const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
  const { between } = new Barriers(plan);
  const open: string[] = [];
  for (const [i, x1, z1, x2, z2, kind] of plan.walls) {
    const m = Math.hypot(x2 - x1, z2 - z1);
    if (kind === Edge.Step || kind === Edge.Header || m < 0.01) continue;
    for (const s of [0.02, 0.5, 0.98]) {
      const [x, z, nx, nz] = [x1 + (x2 - x1) * s, z1 + (z2 - z1) * s, (-(z2 - z1) / m) * 0.05, ((x2 - x1) / m) * 0.05];
      const y = heightOf(plan.pieces[i]!, x, z);
      if (!between(x + nx, z + nz, x - nx, z - nz, y) || !between(x - nx, z - nz, x + nx, z + nz, y)) open.push(`${x.toFixed(2)}, ${z.toFixed(2)} at ${y}`);
    }
  }
  expect(open).toEqual([]);
});
