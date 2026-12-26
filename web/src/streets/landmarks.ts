import { Mesh } from "three/webgpu";
import type { Heights } from "./heights";
import type { Shape } from "./shape";
import { block } from "./steps";

type P3 = [number, number, number];

/**
 * The red arch over University Drive and the address wall beside it. Size, colour and feet come
 * from openly licensed photos; feet are moved off the City's road and walk outlines where the
 * two disagree. The place of the wall is a guess.
 */
const FEET = [[11, 310], [53, 311]] as const;
const SPAN = 41;
const TOP = 8;
const RED = "#d8322c";
/** Middle of the wall, before it looks for a free lawn; it faces south, towards 24 Avenue. */
const WALL = [66, 322] as const;
const LONG = 12;

export class Landmarks {
  private readonly feet: P3[];
  private readonly wall: P3 | null;

  constructor(private readonly heights: Heights, private readonly chunkOf: (x: number, z: number) => string) {
    this.feet = FEET.map(([x, z]) => this.lawn(x, z, [[-1.6, 0], [1.6, 0], [0, 1.1], [0, -1.1]], 7) ?? [x, heights.base(x, z), z]);
    this.wall = this.lawn(...WALL, [-0.5, -0.25, 0, 0.25, 0.5].map((t) => [t * LONG, 0]), 14);
  }

  /** Four flags in a row behind the wall. */
  flags(): { k: string; x: number; z: number; h: number; c: string }[] {
    if (!this.wall) return [];
    const [x, , z] = this.wall;
    return [-4.5, -1.5, 1.5, 4.5].map((dx, i) => ({ k: "flagpole", x: x + dx, z: z - 2.2, h: 90, c: i === 1 ? "blue" : "red" }));
  }

  /** Nearest spot where all `points` around it are grass, clear of roads, walks and walls. */
  private lawn(x: number, z: number, points: number[][], reach: number): P3 | null {
    for (let d = 0; d <= reach; d += 0.5) {
      for (let k = 0; k < (d ? 16 : 1); k++) {
        const [px, pz] = [x + Math.cos(k * 0.3927) * d, z + Math.sin(k * 0.3927) * d];
        const free = points.every(([dx, dz]) => {
          const s = this.heights.sample(px + dx!, pz + dz!);
          return s.low < -0.7 && s.clear < -0.3 && s.wall > 1;
        });
        if (free) return [px, this.heights.base(px, pz), pz];
      }
    }
    return null;
  }

  solids(): Mesh[] {
    const out = this.feet.map(([x, y, z]) => block(x - 1.5, z, x + 1.5, z, 2, y - 0.5, y + 1.5));
    if (this.wall) out.push(block(this.wall[0] - LONG / 2, this.wall[2], this.wall[0] + LONG / 2, this.wall[2], 0.4, this.wall[1] - 0.5, this.wall[1] + 1.7));
    return out;
  }

  build(chunk: string, shape: Shape): void {
    const [a, b] = this.feet as [P3, P3];
    if (this.chunkOf((a[0] + b[0]) / 2, (a[2] + b[2]) / 2) === chunk) this.arch(shape, a, b);
    if (this.wall && this.chunkOf(this.wall[0], this.wall[2]) === chunk) this.address(shape, this.wall);
  }

  private arch(s: Shape, a: P3, b: P3): void {
    for (const [x, y, z] of [a, b]) s.use("concrete", "#a39d93", { dirt: 0.3 }).at(x, y - 0.4, z).box(3, 1.9, 2, 0.04);
    const pieces = s.near ? 40 : 20;
    const long = Math.hypot(b[0] - a[0], b[2] - a[2]);
    // Left of the way from a to b.
    const [lx, lz] = [(b[2] - a[2]) / long, -(b[0] - a[0]) / long];
    const start = Math.max((long - SPAN) / 2, 0);
    for (const side of [-1, 1]) {
      const rings: P3[][] = [];
      const along: number[] = [];
      for (let i = 0; i <= pieces; i++) {
        const t = (start + ((long - start * 2) * i) / pieces) / long;
        const bow = 1 - (2 * (i / pieces) - 1) ** 2;
        const [x, z] = [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t];
        const y = a[1] + (b[1] - a[1]) * t + 1.2 + (TOP - 1.2) * bow;
        // Apart at the feet, one band from a third of the way up.
        const apart = 0.19 + 0.56 * Math.max(1 - bow / 0.55, 0) ** 1.3;
        const half = 0.18;
        const ring = [[half, 0.45], [-half, 0.45], [-half, -0.45], [half, -0.45], [half, 0.45]] as const;
        rings.push(ring.map(([o, up]) => [x - lx * (o + side * apart), y + up, z - lz * (o + side * apart)] as P3));
        along.push(t * long);
      }
      s.use("tinted", RED, { rough: 0.42, dirt: 0.08 }).sweep(rings, along, (_, lane) => [0, lane === 0 ? 0.2 : 0.06, 1]);
    }
  }

  private address(s: Shape, [x, y, z]: P3): void {
    const half = LONG / 2;
    const outline: [number, number][] = [[-half, -0.4], [half, -0.4], [half, 1.2], [-half, 2.2]];
    s.use("tinted", "#17181a", { rough: 0.35, dirt: 0.12 }).at(x, y, z + 0.2).sheet(outline, 0.4);
    if (!s.near) for (const [dx, h] of [[-half, 2.2], [half, 1.2]] as const) s.at(x + dx, y - 0.4, z).box(0.02, h + 0.4, 0.4);
    s.use("tinted", "#e9e9e5", { rough: 0.4 }).at(x - half + 0.8, y + 0.62, z + 0.204).text("2500 University Drive NW", 0.4, "left", 0.15);
  }
}
