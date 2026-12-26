import { Builder, type Baked, type LightAt, type V3 } from "./build";
import { boxOf, Edge, heightOf, type Floors, type Piece, type Plan, type Wall } from "./plan";
import { triangles } from "./solids";

/** Metres per cell. Cells near the person are drawn. */
export const CELL = 16;
const RISER = 0.165;
const FLOOR = "terrazzo";
const WALL = "paint#d9d4c6";
const BASE = "rubber#3a3a3c";
const CEILING = "ceiling";
const LAMP = "light#fff1d8";
const TREAD = "terrazzo#8f8a80";
const FRAME = "metal#8d9094";

export const cellOf = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

/** Makes the rooms of one cell at a time. */
export class Shell {
  /** Pieces, walls and doors by cell. */
  private readonly cells = new Map<string, { pieces: number[]; walls: Wall[]; doors: number[] }>();
  /** Where floor patterns begin and which way they run, one per building. */
  private readonly grids = new Map<string | null, { x: number; z: number; ux: number; uz: number }>();

  constructor(private readonly plan: Plan, private readonly floors: Floors, private readonly light: LightAt) {
    const longest = new Map<string | null, number>();
    for (const w of plan.walls) {
      const [i, x1, z1, x2, z2] = w;
      this.cell((x1 + x2) / 2, (z1 + z2) / 2).walls.push(w);
      const { place } = plan.pieces[i]!;
      const m = Math.hypot(x2 - x1, z2 - z1);
      if (m > (longest.get(place) ?? 0)) {
        longest.set(place, m);
        this.grids.set(place, { x: x1, z: z1, ux: (x2 - x1) / m, uz: (z2 - z1) / m });
      }
    }
    plan.pieces.forEach(({ rings }, i) => {
      const [minX, maxX, minZ, maxZ] = boxOf(rings[0]!);
      for (let x = Math.floor(minX / CELL); x <= Math.floor(maxX / CELL); x++) {
        for (let z = Math.floor(minZ / CELL); z <= Math.floor(maxZ / CELL); z++) this.cell((x + 0.5) * CELL, (z + 0.5) * CELL).pieces.push(i);
      }
    });
    plan.doors.forEach((d, i) => this.cell(d.x, d.z).doors.push(i));
  }

  private cell(x: number, z: number) {
    const name = cellOf(x, z);
    let cell = this.cells.get(name);
    if (!cell) this.cells.set(name, (cell = { pieces: [], walls: [], doors: [] }));
    return cell;
  }

  has(name: string): boolean {
    return this.cells.has(name);
  }

  make(name: string): Baked {
    const { pieces, walls, doors } = this.cells.get(name)!;
    const [column, row] = name.split(",").map(Number) as [number, number];
    const build = new Builder(this.light);
    for (const i of pieces) this.room(build, this.plan.pieces[i]!, [column * CELL, (column + 1) * CELL, row * CELL, (row + 1) * CELL]);
    for (const w of walls) this.wall(build, w);
    for (const i of doors) this.door(build, i);
    return build.done();
  }

  private room(build: Builder, piece: Piece, [minX, maxX, minZ, maxZ]: [number, number, number, number]): void {
    const { x: ox, z: oz, ux, uz } = this.grids.get(piece.place)!;
    const grid = ([x, , z]: V3) => [(x - ox) * ux + (z - oz) * uz, (z - oz) * ux - (x - ox) * uz] as const;
    const back = ([u, v]: readonly [number, number]) => [ox + u * ux - v * uz, oz + u * uz + v * ux] as const;
    const inCell = (area: Flat) => clip(clip(clip(clip(area, 1, 0, minX), -1, 0, -maxX), 0, 1, minZ), 0, -1, -maxZ);
    for (const triangle of triangles(piece)) {
      const area = inCell(triangle);
      if (area.length < 3) continue;
      build.polygon(CEILING, area.map(([x, z]): V3 => [x, heightOf(piece, x, z) + piece.h, z]), grid);
      if (piece.kind === "stairs") this.steps(build, piece, area, grid);
      else build.polygon(FLOOR, area.toReversed().map(([x, z]): V3 => [x, heightOf(piece, x, z), z]), grid);
    }

    // Lamps sit in the ceiling grid, one panel of 0.61 by 1.22 m about every four metres.
    if (piece.kind === "stairs" || piece.kind === "ramp") return;
    const [x0, x1, z0, z1] = boxOf(piece.rings[0]!);
    const corners = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(([x, z]) => grid([x!, 0, z!]));
    const T = 0.61;
    const range = (k: 0 | 1, step: number) => {
      const all = corners.map((c) => c[k]);
      return [Math.floor(Math.min(...all) / step), Math.ceil(Math.max(...all) / step)] as const;
    };
    const [a0, a1] = range(0, 6 * T);
    const [b0, b1] = range(1, 6 * T);
    for (let a = a0; a <= a1; a++) {
      for (let b = b0; b <= b1; b++) {
        const [u, v] = [a * 6 * T, b * 6 * T];
        const [x, z] = back([u + T, v + T / 2]);
        if (x < minX || x >= maxX || z < minZ || z >= maxZ) continue;
        const spots = [[u, v], [u + 2 * T, v], [u + 2 * T, v + T], [u, v + T]].map((p) => back(p as [number, number]));
        const y = piece.y! + piece.h;
        if (spots.every(([sx, sz]) => this.plan.pieces[this.floors.under(sx, sz, piece.y!)] === piece)) {
          build.polygon(LAMP, spots.map(([sx, sz]): V3 => [sx, y - 0.012, sz]), grid);
        }
      }
    }
  }

  /** Treads at half height above and below the smooth slope that feet follow, so a foot never sinks in far. */
  private steps(build: Builder, piece: Piece, area: Flat, grid: (p: V3) => readonly [number, number]): void {
    const [ax, az, ay, bx, bz, by] = piece.slope!;
    const run = Math.hypot(bx - ax, bz - az);
    const [dx, dz] = [(bx - ax) / run, (bz - az) / run];
    const count = Math.max(1, Math.round(Math.abs(by - ay) / RISER));
    const at = ([x, z]: XZ) => (((x - ax) * dx + (z - az) * dz) / run) * count + 0.5;
    const first = Math.max(0, Math.floor(Math.min(...area.map(at)) + 1e-6));
    const last = Math.min(count, Math.ceil(Math.max(...area.map(at)) - 1e-6) - 1);
    for (let k = first; k <= last; k++) {
      const s = ax * dx + az * dz;
      const [from, to] = [s + ((k - 0.5) / count) * run, s + ((k + 0.5) / count) * run];
      const tread = clip(clip(area, dx, dz, from), -dx, -dz, -to);
      const y = ay + ((by - ay) * k) / count;
      if (tread.length > 2) build.polygon(TREAD, tread.toReversed().map(([x, z]): V3 => [x, y, z]), grid, 0, 0.4);
      if (!k) continue;
      const edge = area.flatMap((p, i) => {
        const q = area[(i + 1) % area.length]!;
        const [d, e] = [p[0] * dx + p[1] * dz - from, q[0] * dx + q[1] * dz - from];
        return d < 0 === e < 0 ? [] : [[p[0] + ((q[0] - p[0]) * d) / (d - e), p[1] + ((q[1] - p[1]) * d) / (d - e)] as XZ];
      });
      if (edge.length < 2) continue;
      const below = y - (by - ay) / count;
      // The front of a step looks down the stairs.
      let [p, q] = edge as [XZ, XZ];
      const looks = (-(q[1] - p[1]) * dx + (q[0] - p[0]) * dz) * (by - ay);
      if (looks > 0) [p, q] = [q, p];
      build.upright(TREAD, p[0], p[1], q[0], q[1], [Math.min(y, below), Math.min(y, below)], [Math.max(y, below), Math.max(y, below)], 0, 0.15);
    }
  }

  private wall(build: Builder, [i, x1, z1, x2, z2, kind]: Wall): void {
    const piece = this.plan.pieces[i]!;
    const low: [number, number] = [heightOf(piece, x1, z1), heightOf(piece, x2, z2)];
    const high: [number, number] = [low[0] + piece.h, low[1] + piece.h];
    if (kind === Edge.Step || kind === Edge.Header) {
      // Out of the room is where the higher floor lies.
      const m = Math.hypot(x2 - x1, z2 - z1);
      const [ox, oz] = [((z2 - z1) / m) * 0.03, (-(x2 - x1) / m) * 0.03];
      const next = this.plan.pieces[this.floors.under((x1 + x2) / 2 + ox, (z1 + z2) / 2 + oz, (low[0] + low[1]) / 2)];
      if (!next) return;
      const up: [number, number] = [heightOf(next, x1 + ox, z1 + oz), heightOf(next, x2 + ox, z2 + oz)];
      if (kind === Edge.Step) build.upright(TREAD, x1, z1, x2, z2, low, up);
      else build.upright(WALL, x1, z1, x2, z2, [up[0] + next.h, up[1] + next.h], high);
      return;
    }
    const drop = piece.kind === "stairs" ? RISER : 0;
    const base: [number, number] = [low[0] + 0.1, low[1] + 0.1];
    build.upright(WALL, x1, z1, x2, z2, base, high);
    build.upright(BASE, x1, z1, x2, z2, [low[0] - drop, low[1] - drop], base);
  }

  /** A frame around the way out. */
  private door(build: Builder, i: number): void {
    const { x, y, z, ax, az } = this.plan.doors[i]!;
    const at = (side: number, out: number): XZ => [x - az * side + ax * out, z + ax * side + az * out];
    const box = (s0: number, s1: number, o0: number, o1: number, y0: number, y1: number) => {
      const c = [at(s0, o0), at(s1, o0), at(s1, o1), at(s0, o1)] as const;
      for (let k = 0; k < 4; k++) build.upright(FRAME, ...c[k]!, ...c[(k + 1) % 4]!, [y0, y0], [y1, y1]);
      build.polygon(FRAME, c.map((p): V3 => [p[0], y0, p[1]]), (p) => [p[0], p[2]]);
    };
    box(-1.25, -1.17, -0.06, 0.06, y, y + 2.4);
    box(1.17, 1.25, -0.06, 0.06, y, y + 2.4);
    box(-1.25, 1.25, -0.06, 0.06, y + 2.3, y + 2.8);
  }
}

type XZ = readonly [number, number];
type Flat = XZ[];

/** Keeps the part of a convex area where x * nx + z * nz is at least `least`. */
function clip(area: Flat, nx: number, nz: number, least: number): Flat {
  const out: Flat = [];
  area.forEach((p, i) => {
    const q = area[(i + 1) % area.length]!;
    const d = p[0] * nx + p[1] * nz - least;
    const e = q[0] * nx + q[1] * nz - least;
    if (d >= 0) out.push(p);
    if (d < 0 !== e < 0) out.push([p[0] + ((q[0] - p[0]) * d) / (d - e), p[1] + ((q[1] - p[1]) * d) / (d - e)]);
  });
  return out;
}
