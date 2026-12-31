import { lineOf, type PathsFile } from "../nav/graph";
import type { Block } from "./solids";

/** Furniture keeps this far off the middle of a line that people walk along: a visitor's body, 0.28 m, and a hand. */
export const FREE = 0.38;
const CELL = 4;
const key = (column: number, row: number) => column * 100_000 + row;

/** One straight part of a mapped line, with the heights of the floors at the ends of the whole line. */
interface Part { x1: number; z1: number; x2: number; z2: number; low: number; high: number }

/** The lines of the walking map indoors, to ask what stands on them. */
export class Lines {
  private readonly cells = new Map<number, Part[]>();

  constructor({ nodes, edges }: Pick<PathsFile, "nodes" | "edges">) {
    for (const edge of edges) {
      if (edge.in === undefined || edge.shut || edge.on === "elevator") continue;
      const ends = [nodes[edge.a]!.y, nodes[edge.b]!.y].filter((y) => y !== undefined);
      if (!ends.length) continue;
      const [low, high] = [Math.min(...ends), Math.max(...ends)];
      const line = lineOf(nodes, edge);
      for (let k = 1; k < line.length; k++) {
        const [[x1, z1], [x2, z2]] = [line[k - 1]!, line[k]!];
        for (let c = Math.floor((Math.min(x1, x2) - FREE) / CELL); c <= Math.floor((Math.max(x1, x2) + FREE) / CELL); c++) {
          for (let r = Math.floor((Math.min(z1, z2) - FREE) / CELL); r <= Math.floor((Math.max(z1, z2) + FREE) / CELL); r++) {
            const list = this.cells.get(key(c, r));
            const part = { x1, z1, x2, z2, low, high };
            if (list) list.push(part);
            else this.cells.set(key(c, r), [part]);
          }
        }
      }
    }
  }

  /** Whether something stands in the way of people who walk along a line, or at the end of one. */
  meets(block: Block): boolean {
    const [half, deep] = [block.wide / 2, block.deep / 2];
    const reach = Math.hypot(half, deep);
    for (let c = Math.floor((block.x - reach) / CELL); c <= Math.floor((block.x + reach) / CELL); c++) {
      for (let r = Math.floor((block.z - reach) / CELL); r <= Math.floor((block.z + reach) / CELL); r++) {
        for (const p of this.cells.get(key(c, r)) ?? []) {
          if (block.y < p.low - 1 || block.y > p.high + 1) continue;
          const seen = (x: number, z: number): [number, number] => [(x - block.x) * block.ux + (z - block.z) * block.uz, (z - block.z) * block.ux - (x - block.x) * block.uz];
          if (apart(seen(p.x1, p.z1), seen(p.x2, p.z2), half, deep) < FREE) return true;
        }
      }
    }
    return false;
  }
}

/** Metres between a straight line and a box around the origin. */
function apart([ax, az]: [number, number], [bx, bz]: [number, number], half: number, deep: number): number {
  const [dx, dz] = [bx - ax, bz - az];
  // The part of the line that lies within the box.
  let [from, to] = [0, 1];
  for (const [p, d, size] of [[ax, dx, half], [az, dz, deep]] as const) {
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(p) > size) from = 2;
      continue;
    }
    const [s, t] = [(-size - p) / d, (size - p) / d];
    [from, to] = [Math.max(from, Math.min(s, t)), Math.min(to, Math.max(s, t))];
  }
  if (from <= to) return 0;
  const outside = (x: number, z: number) => Math.hypot(Math.max(Math.abs(x) - half, 0), Math.max(Math.abs(z) - deep, 0));
  let least = Math.min(outside(ax, az), outside(bx, bz));
  for (const [x, z] of [[-half, -deep], [half, -deep], [half, deep], [-half, deep]] as const) {
    const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0), 1);
    least = Math.min(least, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return least;
}
