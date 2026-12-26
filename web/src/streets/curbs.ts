import { seeded } from "../world/random";
import { kerb, type Heights } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";

/** x, z, left x, left z, share of full height, distance along, 1 when a far copy needs this point. */
const STRIDE = 7;

type P3 = [number, number, number];

/** Concrete curb stones with their gutter, along every curb line of the City's roads. */
export class Curbs {
  /** Runs of points, by chunk. */
  private readonly runs = new Map<string, number[][]>();

  constructor(curbs: number[][], private readonly heights: Heights, chunkOf: (x: number, z: number) => string) {
    for (const row of curbs) {
      const points: number[] = [];
      const share: number[] = [];
      for (let i = 0; i < row.length; i += 3) {
        points.push(row[i]!, row[i + 1]!);
        share.push(row[i + 2]!);
      }
      const line = new Line(points);
      if (line.length < 0.4) continue;
      const corners = line.corners;
      let run: number[] = [];
      let chunk = "";
      let corner = 0;
      let last = -9;
      for (const s of line.stops(1)) {
        while (corner < corners.length - 2 && corners[corner + 1]! <= s) corner++;
        const span = corners[corner + 1]! - corners[corner]! || 1;
        const t = Math.min((s - corners[corner]!) / span, 1);
        const { x, z, lx, lz } = line.spot(s);
        const keep = t < 1e-6 || t > 1 - 1e-6 || s - last > 5.5;
        if (keep) last = s;
        const point = [x, z, lx, lz, share[corner]! * (1 - t) + share[corner + 1]! * t, s, keep ? 1 : 0];
        const name = chunkOf(x, z);
        if (name !== chunk) {
          // The next chunk starts with this point too, so neighbours meet.
          if (run.length) run.push(...point.slice(0, 6), 1);
          run = [...point.slice(0, 6), 1];
          const list = this.runs.get(name) ?? [];
          list.push(run);
          this.runs.set(name, list);
          chunk = name;
        } else run.push(...point);
      }
      if (run.length) run[run.length - 1] = 1;
    }
  }

  build(chunk: string, shape: Shape): void {
    for (const run of this.runs.get(chunk) ?? []) if (run.length > STRIDE) shape.near ? this.close(run, shape) : this.far(run, shape);
  }

  private far(run: number[], shape: Shape): void {
    const rings: P3[][] = [];
    const along: number[] = [];
    for (let i = 0; i < run.length; i += STRIDE) {
      if (!run[i + 6]) continue;
      const [x, z, lx, lz, share] = run.slice(i, i + 5) as [number, number, number, number, number];
      const base = this.heights.base(x, z);
      const curb = 0.5 + 0.5 * share;
      const top = base + kerb(-0.15, curb) + 0.012;
      const at = (t: number, y: number): P3 => [x - lx * t, y, z - lz * t];
      rings.push([at(0.03, base + kerb(0.05, curb) - 0.06), at(-0.03, top), at(-0.16, top), at(-0.165, top - 0.12)]);
      along.push(run[i + 5]!);
    }
    shape.use("kerb", "#a9a398", { dirt: 0.15 }).sweep(rings, along, (_, lane) => [0.1, lane ? 0.12 : 0.4, lane ? 1 : 0.94]);
  }

  private close(run: number[], shape: Shape): void {
    const random = seeded(Math.floor(run[0]! * 131 + run[1]! * 977));
    const rings: P3[][] = [];
    const along: number[] = [];
    const marks: { dirt: number; light: number }[] = [];
    let light = 1;
    let stain = 0;

    const ring = (i: number, t: number, bite: number, gap: boolean) => {
      const j = Math.min(i + STRIDE, run.length - STRIDE);
      const mix = (k: number) => run[i + k]! + (run[j + k]! - run[i + k]!) * t;
      const [x, z, lx, lz] = [mix(0), mix(1), mix(2), mix(3)];
      const spot = (o: number) => [x - lx * o, z - lz * o] as const;
      const road = this.heights.ground(...spot(0.06), false);
      const edge = this.heights.ground(...spot(0.32), false) + 0.004;
      const top = Math.max(this.heights.ground(...spot(-0.17), false) + 0.01, road + 0.012);
      const back = top + 0.002;
      const h = top - road;
      const inwards = gap ? 0.007 : 0;
      const at = (o: number, y: number): P3 => [x - lx * o, y, z - lz * o];
      const low = Math.min(edge, road + 0.006);
      rings.push([
        at(0.32, edge - 0.004), at(0.3, edge - inwards * 0.6), at(0.05, low - inwards * 0.6), at(0.012 - inwards, road + 0.02 + h * 0.03),
        at(-0.01 - inwards - bite * 0.4, road + h * 0.76 - bite * 0.5), at(-0.02 - inwards - bite, road + h * 0.93 - bite * 0.45 - inwards),
        at(-0.042 - inwards - bite, top - inwards), at(-0.15, back - inwards), at(-0.155, back - 0.1),
      ]);
      const s = mix(5);
      along.push(s);
      marks.push({ dirt: gap ? 0.95 : stain, light: gap ? 0.45 : light });
    };

    for (let i = 0; i < run.length - STRIDE; i += STRIDE) {
      const [s0, s1] = [run[i + 5]!, run[i + STRIDE + 5]!];
      const long = s1 - s0;
      if (long <= 0) continue;
      ring(i, 0, random() * 0.004, false);
      // Stones are cast in 3 m lengths with an open joint.
      const joint = Math.ceil(s0 / 3 + 1e-6) * 3;
      const chip = random() < 0.16 ? s0 + random() * long : -1;
      const extra: [number, number, boolean][] = [];
      if (joint > s0 + 0.02 && joint < s1 - 0.02) extra.push([joint - 0.006, 0, false], [joint - 0.003, 0, true], [joint + 0.003, 0, true], [joint + 0.006, 0, false]);
      if (chip > s0 + 0.12 && chip < s1 - 0.12 && Math.abs(chip - joint) > 0.15) {
        const deep = 0.012 + random() * 0.03;
        extra.push([chip - 0.08, 0, false], [chip - 0.035, deep, false], [chip + 0.02, deep * 0.8, false], [chip + 0.07, 0, false]);
      }
      extra.sort((p, q) => p[0] - q[0]);
      for (const [s, bite, gap] of extra) {
        if (gap && s > joint) {
          light = 0.93 + random() * 0.14;
          stain = 0.05 + random() * 0.18;
        }
        ring(i, (s - s0) / long, bite, gap);
      }
    }
    ring(run.length - STRIDE, 0, 0, false);
    const wear = [0, 0.15, 0.1, 0.1, 0.5, 0.85, 0.4, 0.05];
    const dirt = [0.7, 0.5, 0.75, 0.45, 0.3, 0.18, 0.08, 0.3];
    shape.use("kerb", "#aea89d").sweep(rings, along, (r, lane) => [wear[lane]!, dirt[lane]! + marks[r]!.dirt, marks[r]!.light * (lane < 3 ? 0.9 : 1)]);
  }
}
