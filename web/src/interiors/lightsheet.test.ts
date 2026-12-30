import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { terrain } from "../player/walkers.testkit";
import { SHADE, whole, type V3 } from "./build";
import { BRIGHT, SIDE } from "./lightsheet";
import { Floors, type Plan } from "./plan";
import type { Sheet } from "./sheet";
import { Shell } from "./shell";

const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
const floors = new Floors(plan.pieces);
const shell = new Shell(plan, floors, { ground: (x, z) => terrain.heightAt(x, z), names: new Map(), simple: true, slush: () => 1 });
const frames = Array.from({ length: 60 }, () => [0, 0, 1, 1] as const);
shell.sheet = { exit: frames[0], screens: frames, posters: frames } as unknown as Sheet;
const picture = () => (shell.lights.texture.image as { data: Uint8Array }).data;

/** Lamps that the page finds in the picture, as a square root, blended between four values as the graphics chip does. */
function found(u: number, v: number): number {
  const [x, y] = [u, v].map((share) => Math.max((share / 65535) * SIDE - 0.5, 0)) as [number, number];
  // Shares are rounded, so a place in the first column can come out a hair before it.
  const [c, r] = [Math.floor(x + 0.005), Math.floor(y + 0.005)];
  const [s, t] = [Math.max(x - c, 0), Math.max(y - r, 0)];
  const at = (i: number, j: number) => picture()[((r + j) * SIDE + c + i) * 4]! / 255;
  return ((at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) + (at(0, 1) * (1 - s) + at(1, 1) * s) * t) * Math.sqrt(BRIGHT);
}

const cells: string[] = [];
for (let c = -80; c < 60; c++) for (let r = -60; r < 70; r++) if (shell.has(`${c},${r}`)) cells.push(`${c},${r}`);

test("everywhere on floors, ceilings and walls the picture gives about the light worked out for that place", { timeout: 60_000 }, () => {
  const off: number[] = [];
  let k = 0;
  for (const name of cells) {
    for (const [family, part] of whole(shell.make("shell", name))) {
      if (family === SHADE || family === "light") continue;
      for (let i = 0; i < part.index.length; i += 3) {
        const corners = [...part.index.subarray(i, i + 3)] as [number, number, number];
        const [a, b, c] = corners.map((n) => [...part.position.subarray(n * 3, n * 3 + 3)]) as unknown as [V3, V3, V3];
        const [e, f] = [b, c].map((p) => p.map((v, j) => v - a[j]!)) as unknown as [V3, V3];
        const area = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
        // Small things on walls get less light on purpose.
        if ((part.tint[corners[0] * 4 + 3]! >> 2) / 63 < 0.99) continue;
        const n = [...part.normal.subarray(corners[0] * 3, corners[0] * 3 + 3)] as unknown as V3;
        // One place for about every 4 m2, spread evenly.
        for (let left = area / 4 + ((++k * 0.7549) % 1); left >= 1; left--) {
          let [s, t] = [(++k * 0.618) % 1, (k * 0.5698) % 1] as [number, number];
          if (s + t > 1) [s, t] = [1 - s, 1 - t];
          const mix = (from: ArrayLike<number>, size: number, j: number) => from[corners[0] * size + j]! * (1 - s - t) + from[corners[1] * size + j]! * s + from[corners[2] * size + j]! * t;
          const [x, y, z] = [0, 1, 2].map((j) => mix(part.position, 3, j)) as [number, number, number];
          const own = Math.min(shell.light.values(x + n[0] * 0.05, y, z + n[2] * 0.05, ...n)[0], BRIGHT);
          off.push(Math.abs(found(mix(part.sheet, 2, 0), mix(part.sheet, 2, 1)) - Math.sqrt(own)));
        }
      }
    }
  }
  off.sort((a, b) => a - b);
  const [middle, most] = [0.5, 0.95].map((share) => off[Math.floor(off.length * share)]!) as [number, number];
  console.log(`${off.length} places; off by ${middle.toFixed(3)} in the middle, ${most.toFixed(3)} at 95 %, picture used to ${((shell.lights.used / SIDE ** 2) * 100).toFixed(0)} %`);
  expect(off.length).toBeGreaterThan(10_000);
  expect(most).toBeLessThan(0.13);
});

test("all rooms of the campus fit into the picture", () => {
  expect(cells.length).toBeGreaterThan(700);
  expect(shell.lights.used).toBeLessThan(SIDE * SIDE);
});

test("a hall with glass in its roof is light up to the top, by day and by night", () => {
  for (const place of ["ICT", "AD"]) {
    const i = plan.pieces.findIndex((p) => p.place === place && p.use === "atrium");
    const { y, h } = plan.pieces[i]!;
    for (const [n, x1, z1, x2, z2] of plan.walls) {
      const m = Math.hypot(x2 - x1, z2 - z1);
      if (n !== i || m < 2) continue;
      const [lamps, sky] = shell.light.values((x1 + x2) / 2, y! + h * 0.75, (z1 + z2) / 2, -(z2 - z1) / m, 0, (x2 - x1) / m);
      expect(lamps).toBeGreaterThan(0.25);
      expect(sky).toBeGreaterThan(0.1);
    }
  }
});
