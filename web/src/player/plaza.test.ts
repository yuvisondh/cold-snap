import { expect, test } from "vitest";
import floor from "../../../data/city/plaza.json";
import { site } from "./site.testkit";
import type { Walker } from "./walker";

type P3 = [x: number, y: number, z: number];
const corner = (i: number) => floor.v.slice(i * 3, i * 3 + 3) as P3;

/** Places about a metre apart along the plaza's rim, `inwards` metres from it, and the way out there. */
function rim(inwards: number): { x: number; y: number; z: number; ox: number; oz: number }[] {
  const next = new Map<number, number>();
  const sides = new Set<string>();
  for (let i = 0; i < floor.i.length; i++) sides.add(`${floor.i[i]},${floor.i[i % 3 === 2 ? i - 2 : i + 1]}`);
  for (const side of sides) {
    const [a, b] = side.split(",").map(Number) as [number, number];
    if (!sides.has(`${b},${a}`)) next.set(a, b);
  }
  const out = [];
  const first = next.keys().next().value!;
  let a = first;
  do {
    const [[x, y, z], [bx, by, bz]] = [corner(a), corner(next.get(a)!)];
    const length = Math.hypot(bx - x, bz - z);
    const [dx, dz] = [(bx - x) / length, (bz - z) / length];
    // The triangles face up, so with south as +z their inside lies on the left of each side.
    for (let k = 0, n = Math.max(1, Math.round(length)); k < n; k++) {
      const t = (k + 0.5) / n;
      out.push({ x: x + (bx - x) * t + dz * inwards, y: y + (by - y) * t, z: z + (bz - z) * t - dx * inwards, ox: -dz, oz: dx });
    }
    a = next.get(a)!;
  } while (a !== first);
  return out;
}

function go(walker: Walker, dx: number, dz: number): void {
  const angle = (Math.round((Math.atan2(dx, -dz) / (2 * Math.PI)) * 256) + 256) % 256;
  walker.step({ angle, push: 15, pace: 0, jump: false }, { speed: 1, sprint: true });
}

const line = rim(0.8);
const at = (p: { x: number; z: number }) => `${p.x.toFixed(1)}, ${p.z.toFixed(1)}`;

test.each([0, 0.3])("people walk around the plaza of Murray Fraser Hall on its paving, with %f m of snow", async (snow) => {
  const { walker } = await site(snow);
  expect(line.length).toBeGreaterThan(140);
  const sunk: string[] = [];
  for (const way of [line, [...line].reverse()]) {
    way.forEach((from, i) => {
      const to = way[(i + 1) % way.length]!;
      walker.place(from.x, from.z, 0, from.y);
      let lowest = walker.y - from.y;
      for (let t = 0; t < 90 && Math.hypot(to.x - walker.x, to.z - walker.z) > 0.2; t++) {
        go(walker, to.x - walker.x, to.z - walker.z);
        lowest = Math.min(lowest, walker.y - Math.min(from.y, to.y));
      }
      if (lowest < -0.2) sunk.push(`${at(from)}: ${lowest.toFixed(2)} m`);
    });
  }
  expect(sunk).toEqual([]);
}, 120_000);

test("nobody walks off the plaza into the sunken courts", async () => {
  const { walker } = await site(0);
  const fell: string[] = [];
  for (const p of line) {
    walker.place(p.x, p.z, 0, p.y);
    for (let t = 0; t < 150; t++) go(walker, p.ox, p.oz);
    if (walker.y < p.y - 0.8) fell.push(`${at(p)}: to ${at(walker)}, ${(walker.y - p.y).toFixed(2)} m`);
  }
  expect(fell).toEqual([]);
}, 120_000);
