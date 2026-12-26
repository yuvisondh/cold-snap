import type { Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";

type P3 = [number, number, number];

const RIM = 0.34;
/** The timber stands this much proud of the paving, all of it over the water. */
const PROUD = 0.06;

interface Pool {
  /** Closed outline with the water on its right. */
  line: Line;
  ring: number[];
  y: number;
  box: [number, number, number, number];
}

/** Ponds between the paving: still water, upright walls and a timber rim. No ground is drawn inside them. */
export class Pools {
  private readonly pools: Pool[];

  constructor(rows: MappedStreets["pools"], private readonly heights: Pick<Heights, "base">, private readonly chunkOf: (x: number, z: number) => string) {
    this.pools = rows.map(({ p, y }) => {
      const points = p.flatMap((_, i) => (i % 2 ? [] : [[p[i]!, p[i + 1]!] as const]));
      const area = points.reduce((sum, [x, z], i) => { const [u, v] = points[(i + 1) % points.length]!; return sum + x * v - u * z; }, 0);
      const ring = (area > 0 ? points : [...points].reverse()).flat();
      const [xs, zs] = [points.map((q) => q[0]), points.map((q) => q[1])];
      return { ring, y, line: new Line([...ring, ring[0]!, ring[1]!]), box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] };
    });
  }

  /** Height of the water or ice, or null beside it. */
  heightAt = (x: number, z: number): number | null => {
    for (const { ring, y, box } of this.pools) {
      if (x < box[0] || z < box[1] || x > box[2] || z > box[3]) continue;
      let inside = false;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
        if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
      }
      if (inside) return y;
    }
    return null;
  };

  build(chunk: string, shape: Shape): void {
    for (const { line, ring, y, box } of this.pools) {
      if (this.chunkOf((box[0] + box[2]) / 2, (box[1] + box[3]) / 2) !== chunk) continue;
      // The sheet is drawn standing up, so lay it down: its y is then -z.
      const flat = ring.flatMap((_, i) => (i % 2 ? [] : [[ring[i]!, -ring[i + 1]!] as const]));
      shape.use("water", "#2c3a36").at(0, y, 0, 0, -Math.PI / 2).sheet(flat, 0);
      const stops = line.stops(shape.near ? 1 : 6);
      const rings = stops.map((s) => {
        const q = line.spot(s);
        const at = (o: number, h: number): P3 => [q.x + q.lx * o, h, q.z + q.lz * o];
        const top = this.heights.base(q.x, q.z) + PROUD;
        return { rim: [at(-RIM, top - 0.16), at(-RIM, top - 0.012), at(0.012 - RIM, top), at(-0.012, top), at(0, top - 0.012), at(0, top - 0.3)], wall: [at(0, y - 0.35), at(0, top - 0.02)] };
      });
      shape.use("wood", "#8b8375").sweep(rings.map((r) => r.rim), stops, (_, lane) => [lane === 1 || lane === 3 ? 0.7 : 0.25, 0.25, 1]);
      // Darker and slimy towards the water.
      shape.use("concrete", "#6f6a5f").sweep(rings.map((r) => r.wall), stops, () => [0.2, 0.7, 0.9]);
    }
    shape.at();
  }
}
