import { block, type Block } from "./blocks";
import type { Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";

type P3 = [number, number, number];

/** A straight piece of retaining wall, no longer than 24 m. */
interface Piece {
  line: Line;
  from: number;
  to: number;
}

/** Retaining walls from the map. */
export class Walls {
  private readonly pieces = new Map<string, Piece[]>();
  private readonly all: Piece[] = [];

  constructor(walls: MappedStreets["walls"], private readonly heights: Pick<Heights, "base">, chunkOf: (x: number, z: number) => string) {
    for (const { p } of walls) {
      const line = new Line(p);
      const stops = line.stops(24);
      stops.slice(1).forEach((to, i) => {
        const from = stops[i]!;
        if (to - from < 0.15) return;
        const { x, z } = line.spot((from + to) / 2);
        const piece = { line, from, to };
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
    for (const piece of this.pieces.get(chunk) ?? []) this.wall(piece, shape);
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

  solids(): Block[] {
    return this.all.map(({ line, from, to }) => {
      const [a, b] = [line.spot(from), line.spot(to)];
      const low = Math.min(this.sides(line, from)[0], this.sides(line, to)[0]) - 0.2;
      return block(a.x, a.z, b.x, b.z, 0.3, low, this.top(line, from, to));
    });
  }
}
