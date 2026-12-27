import type { BufferGeometry } from "three/webgpu";
import meta from "../../../data/distance/shape.json";
import type { Piece } from "./arc";

/** How the ground lies beyond campus, for what follows it: the land at the campus edge, and fences. */

/** What follows the ground stays this close to it. */
const CLOSE = 0.1;

/** Shares of the way from 0 to 1 at which a straight line over the ground needs a point to stay close to it. */
export function bends(ground: (share: number) => number, metres: number, from = 0, to = 1): number[] {
  const [y0, y1] = [ground(from), ground(to)];
  // Four looks a metre: the ground has a height every 2 m, with kinks between.
  const steps = Math.ceil((to - from) * metres * 4);
  let [worst, where] = [CLOSE, 0];
  for (let i = 1; i < steps; i++) {
    const share = from + ((to - from) * i) / steps;
    const off = Math.abs(ground(share) - y0 - ((y1 - y0) * i) / steps);
    if (off > worst) [worst, where] = [off, share];
  }
  return where ? [...bends(ground, metres, from, where), where, ...bends(ground, metres, where, to)] : [];
}

/** Height of the ground as it is drawn: the campus inside its rectangle, the triangles of the land beyond. To be used before arc.ts puts those in another order. */
export function drawnHeight(land: BufferGeometry, spokes: Float32Array, campusHeight: (x: number, z: number) => number): (x: number, z: number) => number {
  const [[cx, cz], [hx, hz]] = [meta.middle, meta.half] as [[number, number], [number, number]];
  const [at, order, pieces] = [land.getAttribute("position").array, land.index!.array, land.userData.pieces as Piece[]];
  const turn = (angle: number) => (angle - spokes[0]! + 4 * Math.PI) % (2 * Math.PI);
  const turns = Array.from(spokes, turn);
  let height = 0;
  /** Sets the height in the plane of a triangle. Below 0 the point lies outside it. */
  const inside = (i: number, x: number, z: number): number => {
    const a = order[i]! * 3, b = order[i + 1]! * 3, c = order[i + 2]! * 3;
    const ux = at[a]! - at[c]!, uz = at[a + 2]! - at[c + 2]!, vx = at[b]! - at[c]!, vz = at[b + 2]! - at[c + 2]!;
    const px = x - at[c]!, pz = z - at[c + 2]!, area = ux * vz - uz * vx;
    const u = (px * vz - pz * vx) / area, v = (ux * pz - uz * px) / area;
    height = u * at[a + 1]! + v * at[b + 1]! + (1 - u - v) * at[c + 1]!;
    return Math.min(u, v, 1 - u - v);
  };
  let last = 0;
  return (x, z) => {
    if (Math.abs(x - cx) <= hx && Math.abs(z - cz) <= hz) return campusHeight(x, z);
    // Along a fence most points lie in the same triangle as the one before.
    if (inside(last, x, z) >= 0) return height;
    const angle = turn(Math.atan2(x - cx, cz - z));
    // The first pieces of the land are the sectors from each spoke to the next.
    let [low, high] = [0, turns.length];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (turns[middle]! <= angle) low = middle;
      else high = middle;
    }
    let best = -Infinity;
    for (let i = pieces[low]!.from; i < pieces[low]!.to && best < 0; i += 3) {
      const here = inside(i, x, z);
      if (here > best) [best, last] = [here, i];
    }
    // On the line between two sectors rounding may put a point outside all triangles by a hair.
    inside(last, x, z);
    return height;
  };
}
