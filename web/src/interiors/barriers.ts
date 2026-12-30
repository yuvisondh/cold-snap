import { Edge, heightOf, type Plan } from "./plan";
import { corners, type Block } from "./solids";

/** A solid wall of the plan, with the height of its foot at both ends. For a side of a piece of furniture `thing` has all four corners. */
export interface Barrier { x1: number; z1: number; y1: number; x2: number; z2: number; y2: number; h: number; thing?: [x: number, z: number][] }

/** The part of a person that walls stop, in metres above the feet: what lies lower is a step, what hangs higher is over the head. */
const LOW = 0.35;
const TALL = 1.75;
/** Metres past the ends of a wall that still count, so that nobody slips through a corner. */
const CORNER = 0.002;
const CELL = 4;
const key = (column: number, row: number) => column * 100_000 + row;

/** Tells which wall or piece of furniture stands between two places. Exact, and without the physics that stops people. */
export class Barriers {
  private readonly cells = new Map<number, Barrier[]>();

  constructor({ pieces, walls }: Plan, things: Iterable<Block> = []) {
    for (const [i, x1, z1, x2, z2, kind] of walls) {
      if (kind === Edge.Step || kind === Edge.Header) continue;
      const piece = pieces[i]!;
      this.add({ x1, z1, y1: heightOf(piece, x1, z1), x2, z2, y2: heightOf(piece, x2, z2), h: piece.h });
    }
    for (const block of things) {
      // Turned round, so that the room lies on the same side as along a wall.
      const ring = corners(block).reverse();
      ring.forEach(([x1, z1], k) => {
        const [x2, z2] = ring[(k + 1) % 4]!;
        this.add({ x1, z1, y1: block.y, x2, z2, y2: block.y, h: block.tall, thing: ring });
      });
    }
  }

  private add(wall: Barrier): void {
    const { x1, z1, x2, z2 } = wall;
    for (let c = Math.floor((Math.min(x1, x2) - CORNER) / CELL); c <= Math.floor((Math.max(x1, x2) + CORNER) / CELL); c++) {
      for (let r = Math.floor((Math.min(z1, z2) - CORNER) / CELL); r <= Math.floor((Math.max(z1, z2) + CORNER) / CELL); r++) {
        const list = this.cells.get(key(c, r));
        if (list) list.push(wall);
        else this.cells.set(key(c, r), [wall]);
      }
    }
  }

  /** The first wall across the straight way from (x1, z1) to (x2, z2) for a person whose feet are at height y, or null. Furniture only counts when `things` is set. */
  between = (x1: number, z1: number, x2: number, z2: number, y: number, things = false): Barrier | null => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    let first: Barrier | null = null;
    let least = Infinity;
    for (let c = Math.floor(Math.min(x1, x2) / CELL); c <= Math.floor(Math.max(x1, x2) / CELL); c++) {
      for (let r = Math.floor(Math.min(z1, z2) / CELL); r <= Math.floor(Math.max(z1, z2) / CELL); r++) {
        const list = this.cells.get(key(c, r));
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const w = list[k]!;
          if (w.thing && !things) continue;
          const ex = w.x2 - w.x1;
          const ez = w.z2 - w.z1;
          // On which side of the wall both places lie. Exactly on it counts as one side, so two steps cannot meet there and miss it.
          const before = ex * (z1 - w.z1) - ez * (x1 - w.x1);
          const after = ex * (z2 - w.z1) - ez * (x2 - w.x1);
          if (before < 0 === after < 0) continue;
          const t = before / (before - after);
          if (t >= least) continue;
          const m = Math.sqrt(ex * ex + ez * ez);
          const along = ((x1 + dx * t - w.x1) * ex + (z1 + dz * t - w.z1) * ez) / m;
          if (along < -CORNER || along > m + CORNER) continue;
          const foot = w.y1 + ((w.y2 - w.y1) * along) / m;
          if (foot >= y + TALL || foot + w.h <= y + LOW) continue;
          least = t;
          first = w;
        }
      }
    }
    return first;
  };

  /** The walls within `reach` metres of a place, without furniture, for a person whose feet are at height y. */
  near = (x: number, z: number, y: number, reach: number): Barrier[] => {
    const found = new Set<Barrier>();
    for (let c = Math.floor((x - reach) / CELL); c <= Math.floor((x + reach) / CELL); c++) {
      for (let r = Math.floor((z - reach) / CELL); r <= Math.floor((z + reach) / CELL); r++) {
        for (const w of this.cells.get(key(c, r)) ?? []) {
          if (w.thing) continue;
          const [ex, ez] = [w.x2 - w.x1, w.z2 - w.z1];
          const t = Math.min(Math.max(((x - w.x1) * ex + (z - w.z1) * ez) / (ex * ex + ez * ez || 1), 0), 1);
          const foot = w.y1 + (w.y2 - w.y1) * t;
          if (foot < y + TALL && foot + w.h > y + LOW && Math.hypot(w.x1 + ex * t - x, w.z1 + ez * t - z) <= reach) found.add(w);
        }
      }
    }
    return [...found];
  };
}
