import type { Building } from "../world/buildings";
import type { Rect, Terrain } from "../world/terrain";

/** Stored where nothing is built. */
const NOTHING = -100;

/**
 * A coarse height map of the campus: the highest thing rain or snow would land on in every cell.
 * Anything below that top is under a roof. Cells a roof only touches count as covered,
 * so nothing falls inside a wall line.
 */
export class Cover {
  readonly cols: number;
  readonly rows: number;
  /** Highest roof in each cell, or -100 without one. */
  readonly roof: Float32Array;
  /** Cells of 2 m for the slower things: ground height, and how buildings bend the wind. */
  readonly wide = 2;
  readonly wideCols: number;
  readonly wideRows: number;
  /** Taken at the corners of cells, where the terrain's own 2 m samples are, so blending between them is exact. */
  readonly ground: Float32Array;
  /** x and z away from the nearest walls, up to 1 long: strongest at corners and wall feet, gone about 15 m away. */
  readonly push: Float32Array;

  constructor(private readonly terrain: Pick<Terrain, "heightAt">, buildings: Building[], readonly area: Rect, readonly cell: number) {
    this.cols = Math.round((area.maxX - area.minX) / cell);
    this.rows = Math.round((area.maxZ - area.minZ) / cell);
    this.roof = new Float32Array(this.cols * this.rows).fill(NOTHING);
    for (const { faces } of buildings) for (const face of faces) this.addFace(face);

    this.wideCols = Math.round((area.maxX - area.minX) / this.wide);
    this.wideRows = Math.round((area.maxZ - area.minZ) / this.wide);
    this.ground = new Float32Array(this.wideCols * this.wideRows);
    for (let row = 0, i = 0; row < this.wideRows; row++) {
      for (let col = 0; col < this.wideCols; col++) this.ground[i++] = terrain.heightAt(area.minX + col * this.wide, area.minZ + row * this.wide);
    }
    this.push = this.windPush();
  }

  /** Height of the highest surface at a point: a roof, or the ground. */
  topAt(x: number, z: number): number {
    const col = Math.min(Math.max(Math.floor((x - this.area.minX) / this.cell), 0), this.cols - 1);
    const row = Math.min(Math.max(Math.floor((z - this.area.minZ) / this.cell), 0), this.rows - 1);
    return Math.max(this.roof[row * this.cols + col]!, this.terrain.heightAt(x, z));
  }

  /** Raises every cell the outline touches to the face's highest point there. Works for concave outlines. */
  addFace(face: readonly (readonly [number, number, number])[]): void {
    const { cell, cols, rows, area, roof } = this;
    const lift = (col: number, row: number, y: number) => {
      if (col < 0 || row < 0 || col >= cols || row >= rows) return;
      const i = row * cols + col;
      if (y > roof[i]!) roof[i] = y;
    };
    // Edges first: they catch walls and the cells a roof only touches.
    for (let i = 0; i < face.length; i++) {
      const [ax, ay, az] = face[i]!;
      const [bx, by, bz] = face[(i + 1) % face.length]!;
      const [col, row] = [Math.floor((ax - area.minX) / cell), Math.floor((az - area.minZ) / cell)];
      if (col === Math.floor((bx - area.minX) / cell) && row === Math.floor((bz - area.minZ) / cell)) {
        lift(col, row, Math.max(ay, by));
        continue;
      }
      // Cut the edge at every grid line it crosses; each piece then lies in one cell.
      const cuts = [0, 1];
      for (const [from, to, origin] of [[ax, bx, area.minX], [az, bz, area.minZ]] as const) {
        const [low, high] = [Math.min(from, to), Math.max(from, to)];
        for (let line = Math.ceil((low - origin) / cell); origin + line * cell < high; line++) cuts.push((origin + line * cell - from) / (to - from));
      }
      cuts.sort((p, q) => p - q);
      for (let c = 0; c + 1 < cuts.length; c++) {
        const t = (cuts[c]! + cuts[c + 1]!) / 2;
        const y = Math.max(ay + (by - ay) * cuts[c]!, ay + (by - ay) * cuts[c + 1]!);
        lift(Math.floor((ax + (bx - ax) * t - area.minX) / cell), Math.floor((az + (bz - az) * t - area.minZ) / cell), y);
      }
    }
    // Then the inside, one row of cells at a time, on the face's plane.
    const plane = planeOf(face);
    if (!plane) return;
    const zs = face.map((p) => p[2]);
    const first = Math.max(Math.floor((Math.min(...zs) - area.minZ) / cell), 0);
    const last = Math.min(Math.floor((Math.max(...zs) - area.minZ) / cell), rows - 1);
    const highest = Math.max(...face.map((p) => p[1]));
    for (let row = first; row <= last; row++) {
      const z = area.minZ + (row + 0.5) * cell;
      const crossings: number[] = [];
      for (let i = 0; i < face.length; i++) {
        const [ax, , az] = face[i]!;
        const [bx, , bz] = face[(i + 1) % face.length]!;
        if (az > z !== bz > z) crossings.push(ax + ((z - az) / (bz - az)) * (bx - ax));
      }
      crossings.sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const from = Math.floor((crossings[i]! - area.minX) / cell);
        const to = Math.floor((crossings[i + 1]! - area.minX) / cell);
        for (let col = from; col <= to; col++) lift(col, row, Math.min(plane(area.minX + (col + 0.5) * cell, z), highest));
      }
    }
  }

  private windPush(): Float32Array {
    const { wideCols: cols, wideRows: rows, wide, cell, ground, roof } = this;
    const skip = Math.round(wide / cell);
    let near = new Float32Array(cols * rows);
    for (let row = 0, i = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++, i++) near[i] = Math.min(Math.max((roof[row * skip * this.cols + col * skip]! - ground[i]! - 2) / 4, 0), 1);
    }
    // How built-up the surroundings are, by two passes of a running average.
    const reach = Math.round(5 / wide);
    for (let pass = 0; pass < 2; pass++) {
      near = average(near, cols, rows, 1, cols, reach);
      near = average(near, rows, cols, cols, 1, reach);
    }
    const push = new Float32Array(cols * rows * 2);
    for (let row = 1; row < rows - 1; row++) {
      for (let col = 1; col < cols - 1; col++) {
        const i = row * cols + col;
        const x = (near[i - 1]! - near[i + 1]!) * reach;
        const z = (near[i - cols]! - near[i + cols]!) * reach;
        const size = Math.max(Math.hypot(x, z), 1);
        push[i * 2] = x / size;
        push[i * 2 + 1] = z / size;
      }
    }
    return push;
  }
}

/** Running average along lines of `length` cells spaced `step` apart; lines start `between` apart. */
export function average(from: Float32Array<ArrayBuffer>, length: number, lines: number, step: number, between: number, reach: number): Float32Array<ArrayBuffer> {
  const to = new Float32Array(from.length);
  const width = 2 * reach + 1;
  for (let line = 0; line < lines; line++) {
    const start = line * between;
    const at = (i: number) => from[start + Math.min(Math.max(i, 0), length - 1) * step]!;
    let sum = 0;
    for (let i = -reach; i <= reach; i++) sum += at(i);
    for (let i = 0; i < length; i++) {
      to[start + i * step] = sum / width;
      sum += at(i + reach + 1) - at(i - reach);
    }
  }
  return to;
}

/** Height at x, z on a face's plane, or null for walls. */
function planeOf(face: readonly (readonly [number, number, number])[]): ((x: number, z: number) => number) | null {
  let [nx, ny, nz, cx, cy, cz] = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < face.length; i++) {
    const [ax, ay, az] = face[i]!;
    const [bx, by, bz] = face[(i + 1) % face.length]!;
    nx += (ay - by) * (az + bz), ny += (az - bz) * (ax + bx), nz += (ax - bx) * (ay + by);
    cx += ax / face.length, cy += ay / face.length, cz += az / face.length;
  }
  if (Math.abs(ny) < 0.05 * Math.hypot(nx, ny, nz) || ny === 0) return null;
  return (x, z) => cy - (nx * (x - cx) + nz * (z - cz)) / ny;
}

/** A roof edge water can drip from, and the ground below its middle. */
export interface Eave {
  ax: number; az: number; bx: number; bz: number;
  y: number;
  bottom: number;
}

/** Level upper edges of walls, 2.3 to 24 m above what is below. Drops from higher up blow away before they land. */
export function eaves(buildings: Building[], cover: Cover): Eave[] {
  const found: Eave[] = [];
  for (const { faces } of buildings) {
    for (const face of faces) {
      if (planeOf(face)) continue;
      const highest = Math.max(...face.map((p) => p[1]));
      for (let i = 0; i < face.length; i++) {
        const [ax, ay, az] = face[i]!;
        const [bx, by, bz] = face[(i + 1) % face.length]!;
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 1 || Math.abs(ay - by) > 0.4 || highest - ay > 0.4) continue;
        // The open side is whichever is lower a step away from the wall.
        const [ox, oz] = [((bz - az) / length) * 1.6, (-(bx - ax) / length) * 1.6];
        const [mx, mz] = [(ax + bx) / 2, (az + bz) / 2];
        const [left, right] = [cover.topAt(mx + ox, mz + oz), cover.topAt(mx - ox, mz - oz)];
        const bottom = Math.min(left, right);
        if (Math.min(ay, by) - bottom < 2.3 || ay - bottom > 24) continue;
        // Drops fall just clear of the wall.
        const side = (left < right ? 0.12 : -0.12) / 1.6;
        found.push({ ax: ax + ox * side, az: az + oz * side, bx: bx + ox * side, bz: bz + oz * side, y: Math.min(ay, by), bottom });
      }
    }
  }
  return found;
}
