import type { Building } from "../world/buildings";

interface Roof { minX: number; maxX: number; minZ: number; maxZ: number; top: number; id: string; outline: [number, number, number][] }

const CELL = 16;
const cellOf = (v: number) => Math.floor(v / CELL);
const key = (cx: number, cz: number) => (cx + 512) * 1024 + cz + 512;

/** Finds which City building is above a point. Used for "am I indoors" and for flying clear of roofs. */
export class Roofs {
  private readonly cells = new Map<number, Roof[]>();

  constructor(buildings: Building[]) {
    for (const { id, faces } of buildings) {
      for (const outline of faces) {
        // Walls have next to no area seen from above.
        if (planArea(outline) < 0.5) continue;
        const xs = outline.map((p) => p[0]);
        const zs = outline.map((p) => p[2]);
        const roof = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), top: Math.max(...outline.map((p) => p[1])), id, outline };
        for (let cx = cellOf(roof.minX); cx <= cellOf(roof.maxX); cx++) {
          for (let cz = cellOf(roof.minZ); cz <= cellOf(roof.maxZ); cz++) {
            const list = this.cells.get(key(cx, cz));
            if (list) list.push(roof);
            else this.cells.set(key(cx, cz), [roof]);
          }
        }
      }
    }
  }

  /** The highest roof straight above, or null in the open. */
  at(x: number, z: number): { id: string; top: number } | null {
    let found: Roof | null = null;
    for (const roof of this.cells.get(key(cellOf(x), cellOf(z))) ?? []) {
      if (x < roof.minX || x > roof.maxX || z < roof.minZ || z > roof.maxZ) continue;
      if ((!found || roof.top > found.top) && contains(roof.outline, x, z)) found = roof;
    }
    return found;
  }

  /** The highest roof touching the square of half-width `radius` around a point, or -Infinity. */
  highest(x: number, z: number, radius: number): number {
    let top = -Infinity;
    for (let cx = cellOf(x - radius); cx <= cellOf(x + radius); cx++) {
      for (let cz = cellOf(z - radius); cz <= cellOf(z + radius); cz++) {
        for (const roof of this.cells.get(key(cx, cz)) ?? []) {
          if (roof.top > top && roof.minX < x + radius && roof.maxX > x - radius && roof.minZ < z + radius && roof.maxZ > z - radius) top = roof.top;
        }
      }
    }
    return top;
  }
}

function planArea(outline: [number, number, number][]): number {
  return Math.abs(outline.reduce((sum, [x, , z], i) => {
    const [nx, , nz] = outline[(i + 1) % outline.length]!;
    return sum + x * nz - nx * z;
  }, 0) / 2);
}

function contains(outline: [number, number, number][], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [ax, , az] = outline[i]!;
    const [bx, , bz] = outline[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}
