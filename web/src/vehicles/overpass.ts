import { Builder, type Look, type V3 } from "./mesh";
import type { XZ } from "./line";
import { Matrix4 } from "three/webgpu";

/*
 * 32 Avenue NW over Crowchild Trail. The City's elevation grid only knows the ground below it, so the two
 * decks run straight between the banks. Ends and lane counts are from OpenStreetMap (ways 4628800 and 23457824);
 * thickness, piers and parapets are guesses.
 */
const DECKS: { from: XZ; to: XZ; half: number; lanes: number }[] = [
  { from: [218.16, -530.81], to: [277.2, -595.03], half: 7, lanes: 3 },
  { from: [267.37, -603.41], to: [209.95, -541.47], half: 5.25, lanes: 2 },
];
/** The deck reaches this far past the mapped ends, onto the banks. */
const REACH = 9;

type HeightAt = (x: number, z: number) => number;

const spans = DECKS.map(({ from, to, half, lanes }) => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return { from, half, lanes, length, dx: (to[0] - from[0]) / length, dz: (to[1] - from[1]) / length };
});

/** Height of roads that use the bridge: the deck on it, which hangs from `heightAt` at both ends, and `beside` elsewhere. */
export function onDeck(heightAt: HeightAt): HeightAt;
export function onDeck<T>(heightAt: HeightAt, beside: (x: number, z: number) => T): (x: number, z: number) => number | T;
export function onDeck(heightAt: HeightAt, beside: (x: number, z: number) => unknown = heightAt) {
  const ends = spans.map((s) => [-REACH, s.length + REACH].map((t) => heightAt(s.from[0] + s.dx * t, s.from[1] + s.dz * t)) as [number, number]);
  return (x: number, z: number) => {
    // Asked hundreds of times per frame, so it makes no lists.
    for (let i = 0; i < spans.length; i++) {
      const s = spans[i]!;
      const ox = x - s.from[0];
      const oz = z - s.from[1];
      const t = ox * s.dx + oz * s.dz;
      if (t < -REACH || t > s.length + REACH || Math.abs(ox * -s.dz + oz * s.dx) > s.half + 1) continue;
      const end = ends[i]!;
      return end[0] + ((end[1] - end[0]) * (t + REACH)) / (s.length + 2 * REACH);
    }
    return beside(x, z);
  };
}

const M = (tint: number, rough: number, more: Partial<Look> = {}): Look => ({ tint, rough, metal: 0, ...more });
const CONCRETE = M(0xa9a499, 0.9, { dirt: 0.4 });
const UNDERSIDE = M(0x86827a, 0.95, { open: 0.3, dirt: 0.6 });
const ROAD = M(0x4a4a4b, 0.92, { dirt: 0.3 });
const PAINT = M(0xd8d6cd, 0.7, { dirt: 0.4 });

export function buildOverpass(heightAt: HeightAt): Builder {
  const b = new Builder();
  const deck = onDeck(heightAt);
  for (const s of spans) {
    const start: XZ = [s.from[0] - s.dx * REACH, s.from[1] - s.dz * REACH];
    const total = s.length + 2 * REACH;
    const [y0, y1] = [deck(start[0] + s.dx * 0.01, start[1] + s.dz * 0.01), deck(start[0] + s.dx * (total - 0.01), start[1] + s.dz * (total - 0.01))];
    // z runs along the bridge, x to its left.
    const at = new Matrix4().makeRotationY(Math.atan2(s.dx, s.dz)).setPosition(start[0], 0, start[1]);
    const y = (z: number) => y0 + ((y1 - y0) * z) / total;
    b.within(at, () => {
      const slab = (x0: number, x1: number, low: number, high: number, look: Look, z0 = 0, z1 = total) => {
        const p = (x: number, up: number, z: number): V3 => [x, y(z) + up, z];
        b.quad(p(x0, high, z0), p(x0, high, z1), p(x1, high, z1), p(x1, high, z0), look);
        b.quad(p(x0, low, z0), p(x1, low, z0), p(x1, low, z1), p(x0, low, z1), UNDERSIDE);
        b.quad(p(x0, low, z0), p(x0, low, z1), p(x0, high, z1), p(x0, high, z0), look === ROAD ? CONCRETE : look);
        b.quad(p(x1, low, z1), p(x1, low, z0), p(x1, high, z0), p(x1, high, z1), look === ROAD ? CONCRETE : look);
      };
      slab(-s.half, s.half, -0.5, 0.015, ROAD);
      for (const x of [-s.half + 1.4, 0, s.half - 1.4]) slab(x - 0.35, x + 0.35, -1.3, -0.5, UNDERSIDE);
      for (const side of [-1, 1]) {
        slab(Math.min(side * s.half, side * (s.half - 0.35)), Math.max(side * s.half, side * (s.half - 0.35)), -0.55, 0.95, CONCRETE);
        b.tube([side * (s.half - 0.18), y(0) + 1.25, 0], [side * (s.half - 0.18), y(total) + 1.25, total], 0.04, 6, M(0x8f9496, 0.4, { metal: 0.8 }));
      }
      for (let i = 1; i < s.lanes; i++) {
        const x = (i - s.lanes / 2) * 3.5;
        for (let z = 2; z < total - 3; z += 9) slab(x - 0.06, x + 0.06, 0.015, 0.021, PAINT, z, z + 3);
      }
      // One row of piers in the median and one on each bank.
      for (const share of [0.24, 0.5, 0.76]) {
        const z = total * share;
        const ground = heightAt(start[0] + s.dx * z, start[1] + s.dz * z);
        for (const x of [-s.half + 1.6, s.half - 1.6]) b.tube([x, ground - 0.5, z], [x, y(z) - 1.3, z], 0.5, 12, CONCRETE);
        b.box([-s.half + 0.6, y(z) - 1.9, z - 0.6], [s.half - 0.6, y(z) - 1.25, z + 0.6], CONCRETE);
      }
    });
  }
  return b;
}
