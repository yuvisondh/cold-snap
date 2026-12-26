import { BufferAttribute, BufferGeometry } from "three/webgpu";

/** Signed distance to a surface: negative inside, positive outside. */
export type Field = (x: number, y: number, z: number) => number;

/** Two shapes melted together over about `soft`: the distance to both, and how much of it belongs to the second, 0 to 1. */
export function melt(a: number, b: number, soft: number): [distance: number, second: number] {
  const h = Math.min(Math.max(0.5 + (0.5 * (a - b)) / soft, 0), 1);
  return [a * (1 - h) + b * h - soft * h * (1 - h), h];
}

/** What is inside both shapes, with the edge between them rounded over about `soft`. */
export const carve = (a: number, b: number, soft: number): number => -melt(-a, -b, soft)[0];

/** The surface of a field inside a box, as a mesh of squares about `step` wide ("surface nets": one corner per cell the surface passes). */
export function surface(field: Field, from: readonly [number, number, number], to: readonly [number, number, number], step: number): BufferGeometry {
  const size = from.map((low, i) => Math.ceil((to[i]! - low) / step) + 1) as [number, number, number];
  const [nx, ny, nz] = size;
  const jump = [1, nx, nx * ny] as const;
  const at = (i: number, j: number, k: number) => i + j * nx + k * nx * ny;
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) values[at(i, j, k)] = field(from[0] + i * step, from[1] + j * step, from[2] + k * step);

  const corner = new Int32Array(values.length).fill(-1);
  const points: number[] = [];
  const normals: number[] = [];
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const sum = [0, 0, 0];
        let crossings = 0;
        for (let axis = 0; axis < 3; axis++) {
          for (let side = 0; side < 4; side++) {
            const start = [0, 0, 0];
            start[(axis + 1) % 3] = side & 1;
            start[(axis + 2) % 3] = side >> 1;
            const index = at(i + start[0]!, j + start[1]!, k + start[2]!);
            const [a, b] = [values[index]!, values[index + jump[axis]!]!];
            if (a < 0 === b < 0) continue;
            start[axis] = a / (a - b);
            for (let d = 0; d < 3; d++) sum[d]! += start[d]!;
            crossings++;
          }
        }
        if (!crossings) continue;
        const p = [i, j, k].map((c, d) => from[d]! + (c + sum[d]! / crossings) * step) as [number, number, number];
        corner[at(i, j, k)] = points.length / 3;
        points.push(...p);
        const e = step * 0.4;
        const slope = [0, 1, 2].map((d) => {
          const [more, less] = [[...p], [...p]] as [typeof p, typeof p];
          more[d]! += e, (less[d]! -= e);
          return field(...more) - field(...less);
        });
        const long = Math.hypot(...slope) || 1;
        normals.push(...slope.map((s) => s / long));
      }
    }
  }

  const index: number[] = [];
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const here = at(i, j, k);
        for (let axis = 0; axis < 3; axis++) {
          const inside = values[here]! < 0;
          if (inside === values[here + jump[axis]!]! < 0) continue;
          const [u, v] = [jump[(axis + 1) % 3]!, jump[(axis + 2) % 3]!];
          const [a, b, c, d] = [corner[here - u - v]!, corner[here - v]!, corner[here]!, corner[here - u]!];
          index.push(...(inside ? [a, b, c, a, c, d] : [a, c, b, a, d, c]));
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(Float32Array.from(points), 3));
  geometry.setAttribute("normal", new BufferAttribute(Float32Array.from(normals), 3));
  geometry.setIndex(index);
  return geometry;
}
