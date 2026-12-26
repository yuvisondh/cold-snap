import type { Mesh } from "three/webgpu";
import type { Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";
import { block } from "./steps";

type P3 = [number, number, number];

/** A straight piece of retaining wall or fence, no longer than 24 m. */
interface Piece {
  kind: string;
  line: Line;
  from: number;
  to: number;
}

const TALL: Record<string, number> = { chain_link: 1.8, metal: 1.8, wire: 1.2, railing: 1.05 };

/** Retaining walls and fences from the map. */
export class Barriers {
  private readonly pieces = new Map<string, Piece[]>();
  private readonly all: Piece[] = [];

  constructor({ walls, fences }: Pick<MappedStreets, "walls" | "fences">, private readonly heights: Pick<Heights, "base">, chunkOf: (x: number, z: number) => string) {
    for (const { p, k } of [...walls, ...fences]) {
      const line = new Line(p);
      const stops = line.stops(24);
      stops.slice(1).forEach((to, i) => {
        const from = stops[i]!;
        if (to - from < 0.15) return;
        const { x, z } = line.spot((from + to) / 2);
        const piece = { kind: k, line, from, to };
        this.pieces.set(chunkOf(x, z), [...(this.pieces.get(chunkOf(x, z)) ?? []), piece]);
        this.all.push(piece);
      });
    }
  }

  /** Lowest and highest ground close to a wall. */
  private sides(line: Line, s: number): [number, number] {
    const q = line.spot(s);
    const ground = [-0.9, 0, 0.9].map((o) => this.heights.base(q.x + q.lx * o, q.z + q.lz * o));
    return [Math.min(...ground), Math.max(...ground)];
  }

  /** Wall tops run level for a panel and step down with the ground. */
  private top(line: Line, from: number, to: number): number {
    const [a, b, c] = [from, (from + to) / 2, to].map((s) => this.sides(line, s));
    return Math.max(Math.max(a![1], b![1], c![1]) + 0.12, (a![0] + c![0]) / 2 + 0.5);
  }

  build(chunk: string, shape: Shape): void {
    for (const piece of this.pieces.get(chunk) ?? []) piece.kind === "wall" ? this.wall(piece, shape) : this.fence(piece, shape);
  }

  private wall({ line, from, to }: Piece, shape: Shape): void {
    const panels = Math.max(Math.round((to - from) / 3), 1);
    const long = (to - from) / panels;
    for (let i = 0; i < panels; i++) {
      const [s0, s1] = [from + i * long, from + (i + 1) * long];
      const top = this.top(line, s0, s1);
      const low = Math.min(this.sides(line, s0)[0], this.sides(line, s1)[0]) - 0.3;
      const gap = shape.near ? 0.008 : 0;
      const rings = [s0 + gap, s1 - gap].map((s) => {
        const q = line.spot(s);
        const at = (o: number, y: number): P3 => [q.x + q.lx * o, y, q.z + q.lz * o];
        return [at(-0.15, low), at(-0.15, top - 0.015), at(-0.135, top), at(0.135, top), at(0.15, top - 0.015), at(0.15, low)];
      });
      const light = 0.93 + shape.chance() * 0.12;
      shape.use("concrete", "#a59f93").sweep(rings, [s0 + gap, s1 - gap], (_, lane) => [lane === 1 || lane === 3 ? 0.8 : 0.1, lane === 0 || lane === 4 ? 0.35 : 0.2, light]);
      shape.at().face(rings[0]!).face([...rings[1]!].reverse());
    }
  }

  private fence({ kind, line, from, to }: Piece, shape: Shape): void {
    const tall = TALL[kind] ?? 1.2;
    const chain = kind === "chain_link";
    const posts = Math.max(Math.round((to - from) / (chain ? 3 : 2)), 1);
    const steel = kind === "railing" ? ["#2a1614", 0.45, 0.3] as const : chain ? ["#9da1a2", 0.45, 0.65] as const : ["#232628", 0.5, 0.35] as const;
    const spots = Array.from({ length: posts + 1 }, (_, i) => {
      const q = line.spot(from + ((to - from) * i) / posts);
      return [q.x, this.heights.base(q.x, q.z), q.z] as P3;
    });
    const up = ([x, y, z]: P3, h: number): P3 => [x, y + h, z];
    shape.use("tinted", steel[0], { rough: steel[1], metal: steel[2], dirt: 0.12 }).at();
    for (const p of spots) shape.tube([up(p, -0.1), up(p, tall)], chain ? 0.028 : 0.022, 7);
    if (kind === "wire") {
      for (const h of [0.35, 0.7, 1.05]) shape.tube(spots.map((p) => up(p, h)), 0.004, 3);
      return;
    }
    shape.tube(spots.map((p) => up(p, tall)), 0.022, 7);
    if (chain) {
      shape.use("fence", "#9da1a2").at();
      spots.slice(1).forEach((b, i) => {
        const a = spots[i]!;
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const uv = [[i * l, 0], [(i + 1) * l, 0], [(i + 1) * l, tall], [i * l, tall]] as const;
        const quad = [up(a, 0.03), up(b, 0.03), up(b, tall), up(a, tall)];
        shape.face(quad, uv).face([...quad].reverse(), [...uv].reverse());
      });
      return;
    }
    shape.tube(spots.map((p) => up(p, 0.12)), 0.014, 5);
    if (!shape.near) return;
    // Upright bars, 11 cm apart.
    spots.slice(1).forEach((b, i) => {
      const a = spots[i]!;
      const bars = Math.max(Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.115), 1);
      for (let k = 1; k < bars; k++) {
        const p = a.map((v, q) => v + ((b[q]! - v) * k) / bars) as P3;
        shape.tube([up(p, 0.12), up(p, tall)], 0.007, 4);
      }
    });
  }

  solids(): Mesh[] {
    return this.all.map(({ kind, line, from, to }) => {
      const [a, b] = [line.spot(from), line.spot(to)];
      const low = Math.min(this.sides(line, from)[0], this.sides(line, to)[0]) - 0.2;
      const high = kind === "wall" ? this.top(line, from, to) : Math.max(this.sides(line, from)[1], this.sides(line, to)[1]) + (TALL[kind] ?? 1.2);
      return block(a.x, a.z, b.x, b.z, kind === "wall" ? 0.3 : 0.08, low, high);
    });
  }
}
