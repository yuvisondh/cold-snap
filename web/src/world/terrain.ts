import { BufferAttribute, BufferGeometry } from "three/webgpu";
import meta from "../../../data/city/terrain.json";

/** Campus ground heights in world metres, from the City's 2 m elevation grid. */
export class Terrain {
  constructor(private readonly samples: Uint16Array) {
    if (samples.length !== meta.cols * meta.rows) throw new Error("Terrain file has the wrong size");
  }

  private cell(col: number, row: number): number {
    const c = Math.min(Math.max(col, 0), meta.cols - 1);
    const r = Math.min(Math.max(row, 0), meta.rows - 1);
    return this.samples[r * meta.cols + c]! * meta.scale + meta.base;
  }

  /** Smoothly interpolated height. Points off the grid use the nearest edge. */
  heightAt(x: number, z: number): number {
    const col = (x - meta.x) / meta.cell;
    const row = (z - meta.z) / meta.cell;
    const c = Math.floor(col);
    const r = Math.floor(row);
    const u = col - c;
    const v = row - r;
    const north = this.cell(c, r) * (1 - u) + this.cell(c + 1, r) * u;
    const south = this.cell(c, r + 1) * (1 - u) + this.cell(c + 1, r + 1) * u;
    return north * (1 - v) + south * v;
  }

  /** Grid mesh over a rectangle. Cells whose centre is inside `hole` are left out. */
  geometry(area: Rect, step: number, hole?: Rect): BufferGeometry {
    const cols = Math.round((area.maxX - area.minX) / step) + 1;
    const rows = Math.round((area.maxZ - area.minZ) / step) + 1;
    const position = new Float32Array(cols * rows * 3);
    for (let r = 0, i = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = area.minX + c * step;
        const z = area.minZ + r * step;
        position[i++] = x;
        position[i++] = this.heightAt(x, z);
        position[i++] = z;
      }
    }
    const index: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const x = area.minX + (c + 0.5) * step;
        const z = area.minZ + (r + 0.5) * step;
        if (hole && x > hole.minX && x < hole.maxX && z > hole.minZ && z < hole.maxZ) continue;
        const a = r * cols + c;
        index.push(a, a + cols, a + 1, a + 1, a + cols, a + cols + 1);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(position, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
  }
}

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
