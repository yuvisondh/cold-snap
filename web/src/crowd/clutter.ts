import type { World } from "../world/world";
import type { KindAt } from "./ways";

/** Seen from above: its middle, half its width and depth, and the direction of its width. */
interface Thing { x: number; z: number; wide: number; deep: number; dx: number; dz: number }

/** Metres of the squares in which things are looked up, and the furthest that `near` can be asked for. */
const SQUARE = 2;
const FURTHEST = 1.5;
const squareOf = (x: number, z: number) => (Math.floor(x / SQUARE) + 4096) * 8192 + Math.floor(z / SQUARE) + 4096;

/** What stands on the ground, such as benches, bicycle racks and bins: nobody walks through it or stands in it. */
export class Clutter {
  private readonly squares = new Map<number, Thing[]>();
  private known = 0;

  constructor(private readonly things: World["clutter"], private readonly bare: KindAt) {}

  /** Takes in what was added since the last call. True when there was something. */
  grown(): boolean {
    if (this.known === this.things.length) return false;
    for (; this.known < this.things.length; this.known++) {
      const [x, z, wide, deep, turn] = this.things[this.known]!;
      const thing = { x, z, wide, deep, dx: Math.cos(turn), dz: -Math.sin(turn) };
      const far = Math.hypot(wide, deep) + FURTHEST;
      for (let c = Math.floor((x - far) / SQUARE); c * SQUARE <= x + far; c++) for (let r = Math.floor((z - far) / SQUARE); r * SQUARE <= z + far; r++) {
        const square = squareOf(c * SQUARE, r * SQUARE);
        if (!this.squares.get(square)?.push(thing)) this.squares.set(square, [thing]);
      }
    }
    return true;
  }

  /** The kind of ground, where things count as walls. */
  readonly kindAt: KindAt = (x, z) => (this.near(x, z, 0) ? "building" : this.bare(x, z));

  /** Whether something stands less than `more` metres away. */
  readonly near = (x: number, z: number, more: number): boolean => {
    const here = this.squares.get(squareOf(x, z));
    if (!here) return false;
    for (let i = 0; i < here.length; i++) {
      const thing = here[i]!;
      const { dx, dz } = thing;
      const ox = x - thing.x, oz = z - thing.z;
      const beside = Math.max(Math.abs(ox * dx + oz * dz) - thing.wide, 0), before = Math.max(Math.abs(oz * dx - ox * dz) - thing.deep, 0);
      if (beside * beside + before * before <= more * more) return true;
    }
    return false;
  };
}
