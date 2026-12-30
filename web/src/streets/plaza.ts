import { BufferAttribute, BufferGeometry } from "three";
import floor from "../../../data/city/plaza.json";
import { tileKey, type Heights } from "./heights";

/** Where the floor lies higher than this above the ground, a storey or a court is below it, with people of its own. */
const STOREY = 0.5;
/** Side of the squares that sort the faces, in metres. */
const SQUARE = 4;

/** Paving of the plaza over the lower storey of Murray Fraser Hall. The building's model draws it, and the ground lies up to 4 m below. */
export class Plaza {
  private readonly squares = new Map<number, number[]>();

  constructor(private readonly heights: Pick<Heights, "base">) {
    const { v, i } = floor;
    for (let f = 0; f < i.length; f += 3) {
      const [xs, zs] = [0, 2].map((k) => [0, 1, 2].map((n) => v[i[f + n]! * 3 + k]!)) as [number[], number[]];
      for (let c = Math.floor(Math.min(...xs) / SQUARE); c <= Math.max(...xs) / SQUARE; c++) {
        for (let r = Math.floor(Math.min(...zs) / SQUARE); r <= Math.max(...zs) / SQUARE; r++) {
          const key = tileKey(c, r);
          this.squares.set(key, [...(this.squares.get(key) ?? []), f]);
        }
      }
    }
  }

  /** Height of the paving, or null beside it and where people below it walk on the ground. */
  heightAt = (x: number, z: number): number | null => {
    const { v, i } = floor;
    for (const f of this.squares.get(tileKey(Math.floor(x / SQUARE), Math.floor(z / SQUARE))) ?? []) {
      const [a, b, c] = [i[f]! * 3, i[f + 1]! * 3, i[f + 2]! * 3];
      const [ax, az, bx, bz] = [v[a]! - v[c]!, v[a + 2]! - v[c + 2]!, v[b]! - v[c]!, v[b + 2]! - v[c + 2]!];
      const area = ax * bz - az * bx;
      if (Math.abs(area) < 1e-6) continue; // upright
      const [px, pz] = [x - v[c]!, z - v[c + 2]!];
      const [s, t] = [(px * bz - pz * bx) / area, (ax * pz - az * px) / area];
      if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
      const y = s * v[a + 1]! + t * v[b + 1]! + (1 - s - t) * v[c + 1]!;
      return y - this.heights.base(x, z) < STOREY ? y : null;
    }
    return null;
  };
}

/** The same faces for people to stand on, whatever lies below. */
export function plazaGeometry(): BufferGeometry {
  return new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(floor.v), 3)).setIndex(floor.i);
}
