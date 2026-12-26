import { BufferAttribute, BufferGeometry } from "three/webgpu";

export type V3 = readonly [number, number, number];
/** Light that reaches a surface: colour of lamps and walls around it, and how much open sky it sees. */
export type Light = readonly [r: number, g: number, b: number, sky: number];
export type LightAt = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => Light;

/** Numbers of one material's triangles. The names are those of the vertex attributes. */
interface Bucket { position: number[]; normal: number[]; uv: number[]; color: number[]; indoor: number[] }
const SIZES = { position: 3, normal: 3, uv: 2, color: 4, indoor: 4 } as const;

/** Triangles of one cell, sorted by material. */
export type Baked = Map<string, Record<keyof Bucket, Float32Array>>;

/** Collects flat polygons with everything the materials need. Red stays at 0.2, which keeps rain, snow and frost away. */
export class Builder {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly light: LightAt) {}

  /** A flat, convex polygon. Its front is where its corners run counter-clockwise. */
  polygon(material: string, points: V3[], uv: (p: V3) => readonly [number, number], dirt = 0, edge = 0, random = 0.5): void {
    const [a, b] = [points[0]!, points[1]!];
    let [nx, ny, nz] = [0, 0, 0];
    for (let i = 2; i < points.length; i++) {
      const c = points[i]!;
      nx += (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      ny += (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      nz += (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    }
    const size = Math.hypot(nx, ny, nz);
    if (size < 1e-8) return;
    [nx, ny, nz] = [nx / size, ny / size, nz / size];
    let bucket = this.buckets.get(material);
    if (!bucket) this.buckets.set(material, (bucket = { position: [], normal: [], uv: [], color: [], indoor: [] }));
    const spots = points.map((p) => ({ p, uv: uv(p), light: this.light(p[0], p[1], p[2], nx, ny, nz) }));
    for (let i = 2; i < spots.length; i++) {
      for (const { p, uv, light } of [spots[0]!, spots[i - 1]!, spots[i]!]) {
        bucket.position.push(...p);
        bucket.normal.push(nx, ny, nz);
        bucket.uv.push(...uv);
        bucket.color.push(0.2, edge, dirt, random);
        bucket.indoor.push(...light);
      }
    }
  }

  /** An upright rectangle from (x1, z1) to (x2, z2), seen from its left side. Heights may differ at the two ends. */
  upright(material: string, x1: number, z1: number, x2: number, z2: number, low: [number, number], high: [number, number], from = 0, dirt = 0, edge = 0): void {
    const m = Math.hypot(x2 - x1, z2 - z1);
    this.polygon(material, [[x1, low[0], z1], [x2, low[1], z2], [x2, high[1], z2], [x1, high[0], z1]],
      ([x, y, z]) => [from + ((x - x1) * (x2 - x1) + (z - z1) * (z2 - z1)) / m, y], dirt, edge);
  }

  done(): Baked {
    return new Map([...this.buckets].map(([name, b]) => [name, {
      position: new Float32Array(b.position), normal: new Float32Array(b.normal), uv: new Float32Array(b.uv),
      color: new Float32Array(b.color), indoor: new Float32Array(b.indoor),
    }]));
  }
}

/** Puts the triangles of several cells into one geometry. */
export function join(parts: Record<keyof Bucket, Float32Array>[]): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, size] of Object.entries(SIZES) as [keyof Bucket, number][]) {
    const all = new Float32Array(parts.reduce((sum, p) => sum + p[name].length, 0));
    let at = 0;
    for (const p of parts) {
      all.set(p[name], at);
      at += p[name].length;
    }
    geometry.setAttribute(name, new BufferAttribute(all, size));
  }
  return geometry;
}
