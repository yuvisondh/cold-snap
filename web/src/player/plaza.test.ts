import { expect, test } from "vitest";
import floor from "../../../data/city/plaza.json";
import mapped from "../../../data/osm/streets.json";
import { Line } from "../streets/lines";
import { site } from "./site.testkit";
import type { Walker } from "./walker";

type P3 = [x: number, y: number, z: number];
const corner = (i: number) => floor.v.slice(i * 3, i * 3 + 3) as P3;

interface Spot { x: number; y: number; z: number; ox: number; oz: number }

/** Places about a metre apart along the rims of the plaza and of the terrace beside it, `inwards` metres from them, and the way out there. */
function rims(inwards: number): Spot[][] {
  const next = new Map<number, number>();
  const sides = new Set<string>();
  for (let f = 0; f < floor.i.length; f += 3) {
    const face = floor.i.slice(f, f + 3) as [number, number, number];
    const [a, b, c] = face.map(corner) as [P3, P3, P3];
    if (Math.abs((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])) < 0.02 && Math.max(a[1], b[1], c[1]) - Math.min(a[1], b[1], c[1]) > 0.5) continue; // a barrier
    face.forEach((from, k) => sides.add(`${from},${face[(k + 1) % 3]}`));
  }
  for (const side of sides) {
    const [a, b] = side.split(",").map(Number) as [number, number];
    if (!sides.has(`${b},${a}`)) next.set(a, b);
  }
  const loops: Spot[][] = [];
  while (next.size) {
    const loop: Spot[] = [];
    let a = next.keys().next().value!;
    for (let b = next.get(a); b !== undefined; b = next.get(a)) {
      next.delete(a);
      const [[x, y, z], [bx, by, bz]] = [corner(a), corner(b)];
      const length = Math.hypot(bx - x, bz - z);
      const [dx, dz] = [(bx - x) / length, (bz - z) / length];
      // The triangles face up, so with south as +z their inside lies on the left of each side.
      for (let k = 0, n = Math.max(1, Math.round(length)); k < n; k++) {
        const t = (k + 0.5) / n;
        loop.push({ x: x + (bx - x) * t + dz * inwards, y: y + (by - y) * t, z: z + (bz - z) * t - dx * inwards, ox: -dz, oz: dx });
      }
      a = b;
    }
    loops.push(loop);
  }
  return loops;
}

function go(walker: Walker, dx: number, dz: number, leap = false): void {
  const angle = (Math.round((Math.atan2(dx, -dz) / (2 * Math.PI)) * 256) + 256) % 256;
  walker.step({ angle, push: 15, pace: leap ? 2 : 0, jump: leap }, { speed: 1, sprint: true });
}

const loops = rims(0.8);
const at = (p: { x: number; z: number }) => `${p.x.toFixed(1)}, ${p.z.toFixed(1)}`;

test.each([0, 0.3])("people walk around the plaza of Murray Fraser Hall and the terrace beside it on the paving, with %f m of snow", async (snow) => {
  const { walker } = await site(snow);
  expect(loops.map((loop) => loop.length > 40)).toEqual([true, true]);
  const sunk: string[] = [];
  // In a few places the model of the Hall stands on the paving. Whoever is meant to be in its wall is put down beside it.
  const walled = new Set<string>();
  for (const way of loops.flatMap((loop) => [loop, [...loop].reverse()])) {
    way.forEach((from, i) => {
      const to = way[(i + 1) % way.length]!;
      walker.place(from.x, from.z, 0, from.y);
      if (Math.hypot(walker.x - from.x, walker.z - from.z) > 0.3) return void walled.add(at(from));
      let lowest = walker.y - from.y;
      for (let t = 0; t < 90 && Math.hypot(to.x - walker.x, to.z - walker.z) > 0.2; t++) {
        go(walker, to.x - walker.x, to.z - walker.z);
        lowest = Math.min(lowest, walker.y - Math.min(from.y, to.y));
      }
      if (lowest < -0.2) sunk.push(`${at(from)}: ${lowest.toFixed(2)} m`);
    });
  }
  if (process.env.TELL) console.log(`RUNS ${loops.flat().length} places, in a wall: ${[...walled].join("; ")}`);
  expect(sunk).toEqual([]);
  expect(walled.size).toBeLessThan(15);
}, 120_000);

/** Places every half metre along both sides of the raised walks. */
const walks = (heightAt: (x: number, z: number) => number): Spot[] => mapped.decks.flatMap(({ p, w }) => {
  const line = new Line(p);
  return Array.from({ length: Math.floor(line.length * 2) }, (_, k) => line.spot(k / 2 + 0.25)).flatMap(({ x, z, lx, lz }) => [1, -1].map((side) => {
    const [ox, oz] = [lx * side, lz * side];
    const [px, pz] = [x + ox * (w / 2 - 1.3), z + oz * (w / 2 - 1.3)];
    return { x: px, y: heightAt(px, pz), z: pz, ox, oz };
  }));
});

test.each([false, true])("nobody gets off the plaza, the terrace or the raised walk to them into the courts below, running and jumping: %s", async (leap) => {
  const { walker, heightAt } = await site(0);
  const fell: string[] = [];
  for (const p of [...loops.flat(), ...walks(heightAt)]) {
    walker.place(p.x, p.z, 0, p.y);
    for (let t = 0; t < 150; t++) go(walker, p.ox, p.oz, leap);
    if (walker.y < p.y - 0.8) fell.push(`${at(p)}: to ${at(walker)}, ${(walker.y - p.y).toFixed(2)} m`);
  }
  expect(fell).toEqual([]);
}, 120_000);
