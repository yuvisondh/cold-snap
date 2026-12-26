import openings from "../../../data/osm/openings.json";

type V3 = [number, number, number];
/** A hole in an upright wall: from `u0` to `u1` metres along it, from `low` to `high` in world height. */
export interface Hole { u0: number; u1: number; low: number; high: number }

/** Where doors and indoor walks (data/osm/openings.json) go through a wall that runs `width` metres from `start` along `(dx, dz)`. */
export function holesIn([x, , z]: V3, dx: number, dz: number, width: number): Hole[] {
  const holes: Hole[] = [];
  for (const o of openings) {
    const [px, pz] = [x - o.x, z - o.z];
    if (Math.abs(px) > width + 20 || Math.abs(pz) > width + 20) continue;
    let [u0, u1] = [0, width];
    // The box is `width` wide across its direction and `depth` deep along it: keep what lies between both pairs of sides.
    for (const [ax, az, half] of [[o.az, -o.ax, o.width / 2], [o.ax, o.az, o.depth / 2]] as const) {
      const [from, step] = [px * ax + pz * az, dx * ax + dz * az];
      if (Math.abs(step) < 1e-6) {
        if (Math.abs(from) >= half) u1 = -1;
        continue;
      }
      const [a, b] = [(-half - from) / step, (half - from) / step];
      u0 = Math.max(u0, Math.min(a, b));
      u1 = Math.min(u1, Math.max(a, b));
    }
    if (u1 - u0 > 0.01) holes.push({ u0, u1, low: o.y + 0.03, high: o.y + o.height });
  }
  return holes;
}

/** A wall outline without its holes, as outlines beside, over and under them. `along` tells how far a point is along the wall. */
export function without(outline: V3[], holes: Hole[], along: (p: V3) => number): V3[][] {
  let pieces = [outline];
  for (const { u0, u1, low, high } of holes) {
    pieces = pieces.flatMap((piece) => {
      const out: V3[][] = [];
      let rest = piece;
      for (const past of [(p: V3) => u0 - along(p), (p: V3) => along(p) - u1, (p: V3) => low - p[1], (p: V3) => p[1] - high]) {
        out.push(half(rest, past));
        rest = half(rest, (p) => -past(p));
      }
      return rest.length > 2 ? out.filter((p) => p.length > 2) : [piece];
    });
  }
  return pieces;
}

/** The part of an outline where `past` is positive. */
function half(outline: V3[], past: (p: V3) => number): V3[] {
  const out: V3[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const [s, t] = [past(a), past(b)];
    if (s >= 0) out.push(a);
    if ((s > 0 && t < 0) || (s < 0 && t > 0)) out.push(a.map((v, k) => v + ((b[k]! - v) * s) / (s - t)) as V3);
  });
  return out.some((p) => past(p) > 1e-4) ? out : [];
}
