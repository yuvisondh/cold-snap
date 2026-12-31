import type { Building } from "../world/buildings";
import type { Rect } from "../world/terrain";

/** What stands still and shapes the sound of a place. Made once, in the worker, and sent to the page. */
export interface Fixed {
  area: Rect;
  cols: number;
  rows: number;
  /** Crown area in m² per cell of CELL metres: broad leaves, and needles. */
  leafy: Float32Array;
  needles: Float32Array;
  /** Doors of buildings: x, y, z of each. */
  doors: Float32Array;
  /** Crowchild Trail: x, z of points no more than 20 m apart. */
  trail: Float32Array;
}

const CELL = 16;
/** Cells looked at in each direction, about 70 m. */
const REACH = 4;
const NEEDLES = ["spruce", "bluespruce", "pine", "juniper"];

interface Files {
  trees: { kinds: string[]; rows: number[][] };
  indoor: { doors: { x: number; y: number; z: number }[] };
  roads: { kind: string; points: [number, number][] }[];
}

export function survey({ trees, indoor, roads }: Files, area: Rect): Fixed {
  const [cols, rows] = [Math.ceil((area.maxX - area.minX) / CELL), Math.ceil((area.maxZ - area.minZ) / CELL)];
  const [leafy, needles] = [new Float32Array(cols * rows), new Float32Array(cols * rows)];
  const reed = trees.kinds.indexOf("reed");
  for (const [x, z, kind, height, spread] of trees.rows as [number, number, number, number, number][]) {
    const [col, row] = [Math.floor((x - area.minX) / CELL), Math.floor((z - area.minZ) / CELL)];
    // Reeds and boulders are the last two kinds.
    if (kind < 0 || kind >= reed || col < 0 || row < 0 || col >= cols || row >= rows) continue;
    (NEEDLES.includes(trees.kinds[kind]!) ? needles : leafy)[row * cols + col]! += Math.PI * spread * spread * Math.min(height / 8, 1);
  }
  const trail: number[] = [];
  for (const { kind, points } of roads) {
    if (kind !== "motorway") continue;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      const count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 20);
      for (let k = 0; k < count; k++) trail.push(a[0] + ((b[0] - a[0]) * k) / count, a[1] + ((b[1] - a[1]) * k) / count);
    }
  }
  return { area, cols, rows, leafy, needles, doors: Float32Array.from(indoor.doors.flatMap((d) => [d.x, d.y, d.z])), trail: Float32Array.from(trail) };
}

/** Kinds of building use where people stay and talk, with their weight. */
const LIVELY: Record<string, number> = { MSC: 1, MH: 0.7, TFDL: 0.8, HNSC: 0.5, DC: 0.5, SS: 0.35, ST: 0.35, KNA: 0.4, ICT: 0.3, ENG: 0.3, EDC: 0.3, SH: 0.3, CHC: 0.2 };

/** Answers what is near a point. `look` fills the fields; nothing is made anew while walking. */
export class Around {
  /** How much foliage is near: 1 is a grown tree 5 m away. The sides run from -1 on the west to 1 on the east, then south. */
  leafy = 0;
  needles = 0;
  greenEast = 0;
  greenSouth = 0;
  /** 0 in the open, 1 at the foot of a tower. */
  tower = 0;
  /** Metres to Crowchild Trail, and the direction to it. */
  trail = Infinity;
  trailEast = 0;
  trailSouth = 0;
  /** 0 to about 1.5: how close the places are where people gather. */
  lively = 0;
  /** Null until the worker has read the maps. */
  fixed: Fixed | null = null;
  private readonly towers: { x: number; z: number; w: number; d: number; tall: number }[] = [];
  private readonly spots: { x: number; z: number; weight: number }[];

  constructor(buildings: Building[], places: { id: string; x: number; z: number }[]) {
    for (const { faces } of buildings) {
      let [x0, x1, y0, y1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
      for (const face of faces) for (const [x, y, z] of face) x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y), z0 = Math.min(z0, z), z1 = Math.max(z1, z);
      if (y1 - y0 > 20) this.towers.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: (x1 - x0) / 2, d: (z1 - z0) / 2, tall: Math.min((y1 - y0) / 45, 1.2) });
    }
    this.spots = places.filter((p) => LIVELY[p.id]).map((p) => ({ x: p.x, z: p.z, weight: LIVELY[p.id]! }));
  }

  look(x: number, z: number): void {
    let tower = 0;
    for (const t of this.towers) {
      const away = Math.hypot(Math.max(Math.abs(x - t.x) - t.w, 0), Math.max(Math.abs(z - t.z) - t.d, 0));
      tower = Math.max(tower, t.tall * Math.exp(-((away / 28) ** 2)));
    }
    this.tower = Math.min(tower, 1);
    let lively = 0;
    for (const s of this.spots) lively += s.weight * Math.exp(-Math.hypot(x - s.x, z - s.z) / 45);
    this.lively = lively;
    if (this.fixed) this.lookFar(this.fixed, x, z);
  }

  private lookFar({ area, cols, rows, leafy, needles, trail }: Fixed, x: number, z: number): void {
    const [col, row] = [Math.floor((x - area.minX) / CELL), Math.floor((z - area.minZ) / CELL)];
    let [a, b, east, south] = [0, 0, 0, 0];
    for (let r = Math.max(row - REACH, 0); r <= Math.min(row + REACH, rows - 1); r++) {
      for (let c = Math.max(col - REACH, 0); c <= Math.min(col + REACH, cols - 1); c++) {
        const [dx, dz] = [area.minX + (c + 0.5) * CELL - x, area.minZ + (r + 0.5) * CELL - z];
        // A cell is a crowd of crowns, so it never comes closer than 6 m.
        const share = 1 / (dx * dx + dz * dz + 36) / 0.65;
        const [l, n] = [leafy[r * cols + c]! * share, needles[r * cols + c]! * share];
        a += l, b += n;
        const far = Math.hypot(dx, dz) + 8;
        east += ((l + n) * dx) / far, south += ((l + n) * dz) / far;
      }
    }
    [this.leafy, this.needles] = [a, b];
    [this.greenEast, this.greenSouth] = a + b > 0 ? [east / (a + b), south / (a + b)] : [0, 0];
    let [best, bx, bz] = [Infinity, 0, 0];
    for (let i = 0; i < trail.length; i += 2) {
      const d = (trail[i]! - x) ** 2 + (trail[i + 1]! - z) ** 2;
      if (d < best) [best, bx, bz] = [d, trail[i]! - x, trail[i + 1]! - z];
    }
    this.trail = Math.sqrt(best);
    [this.trailEast, this.trailSouth] = [bx / (this.trail + 15), bz / (this.trail + 15)];
  }

  get doors(): Float32Array {
    return this.fixed?.doors ?? NONE;
  }
}

const NONE = new Float32Array(0);
