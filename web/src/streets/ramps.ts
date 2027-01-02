import { block, type Block } from "./blocks";
import type { Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
import type { Shape } from "./shape";

type P3 = [number, number, number];

/** Sides lower than this are slopes, not walls. */
export const LEAST = 0.4;
/** People may fall from walls higher than this, so a railing stands on them. */
export const FALL = 0.6;
const THICK = 0.3;
/** How far the frame of a roller door stands before the end of its way, and the door behind the face of the frame. The ground breaks off at that end, with small teeth before it, and the door has to hide them. */
const FRAME = 0.8;
const REVEAL = 0.25;
/** Length of the slope at an open end. */
const OUT = 0.8;

interface Ramp {
  line: Line;
  half: number;
  row: MappedStreets["ramps"][number];
  box: [number, number, number, number];
  /** High ground behind the end. */
  closed: boolean;
  /** The line with a run-out before its start and behind an open end. */
  whole: Line;
}

/** Roads and courts cut into the ground, with upright concrete walls. The ground around them is level with the wall tops. */
export class Ramps {
  private readonly ramps: Ramp[];

  constructor(rows: MappedStreets["ramps"], private readonly heights: Pick<Heights, "base">, private readonly chunkOf: (x: number, z: number) => string) {
    this.ramps = rows.map((row) => {
      const [xs, zs] = [0, 1].map((k) => row.p.filter((_, i) => i % 2 === k)) as [number[], number[]];
      const half = row.w / 2;
      const line = new Line(row.p);
      const end = line.spot(line.length);
      const closed = !row.track && heights.base(end.x - end.lz * 0.7, end.z + end.lx * 0.7) - row.f.at(-1)! >= LEAST;
      const start = line.spot(0);
      const whole = new Line([start.x + start.lz * OUT, start.z - start.lx * OUT, ...row.p, ...(closed ? [] : [end.x - end.lz * OUT, end.z + end.lx * OUT])]);
      return { line, half, row, closed, whole, box: [Math.min(...xs) - half - 1, Math.min(...zs) - half - 1, Math.max(...xs) + half + 1, Math.max(...zs) + half + 1] };
    });
  }

  /** Outlines around all ramps: x and z from, x and z to. */
  get boxes(): readonly (readonly [number, number, number, number])[] {
    return this.ramps.map((r) => r.box);
  }

  /** Metres from the terrain down to the floor of a ramp, 0 beside it. */
  depth = (x: number, z: number): number => {
    for (const ramp of this.ramps) {
      const [x0, z0, x1, z1] = ramp.box;
      if (x < x0 || x > x1 || z < z0 || z > z1) continue;
      const { s, left, away } = ramp.whole.near(x, z);
      if (away > ramp.half + 0.1 || Math.abs(Math.abs(left) - away) > 0.02) continue;
      // Open ends run out into the ground without a step.
      const open = Math.min(s, ramp.closed ? s : ramp.whole.length - s, OUT) / OUT;
      const on = Math.min(Math.max(s - OUT, 0), ramp.line.length);
      const deep = Math.max(this.heights.base(x, z) - this.floor(ramp, on, left), 0);
      // Beyond the end of its walls the high ground beside a ramp stays.
      return on === s - OUT || deep < FALL ? deep * open : 0;
    }
    return 0;
  };

  /** A side without a wall keeps its height, and the floor slopes towards it. Where a wall begins, that slope runs out while the wall grows to 0.6 m. */
  private floor({ line, half, row }: Ramp, s: number, left: number): number {
    const [f, l, r] = [row.f, row.l, row.r].map((list) => along(line, list, s)) as [number, number, number];
    const side = (rim: number) => f + (rim - f < LEAST ? rim - f : Math.max(3 * LEAST - 2 * (rim - f), 0));
    return side(r) + (side(l) - side(r)) * Math.min(Math.max((left + half) / (2 * half), 0), 1);
  }

  /** Stretches with a wall: side (1 left, -1 right), from, to. */
  private walls({ line, row }: Ramp): [number, number, number][] {
    const out: [number, number, number][] = [];
    for (const side of [1, -1]) {
      const rim = side > 0 ? row.l : row.r;
      for (let i = 1; i < rim.length; i++) {
        if (Math.max(rim[i - 1]! - row.f[i - 1]!, rim[i]! - row.f[i]!) < LEAST) continue;
        out.push([side, line.corners[i - 1]!, line.corners[i]!]);
      }
    }
    return out;
  }

  /** Lower edge of every wall: x and z from, x and z to, with the high ground on the left. The ground mesh breaks exactly there. */
  fronts(): [number, number, number, number][] {
    const out: [number, number, number, number][] = [];
    for (const ramp of this.ramps) {
      const { line, half } = ramp;
      const at = (s: number, side: number): [number, number] => { const q = line.spot(s); return [q.x + q.lx * side * half, q.z + q.lz * side * half]; };
      const runs: [number, number, number][] = [];
      for (const [side, from, to] of this.walls(ramp)) {
        const last = runs.at(-1);
        const [a, b, c] = [line.spot(last?.[1] ?? 0), line.spot(from), line.spot(to)];
        const bend = Math.abs((b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x)) / Math.hypot(b.x - a.x, b.z - a.z) / Math.hypot(c.x - b.x, c.z - b.z);
        if (last && last[0] === side && last[2] === from && bend < 0.01) last[2] = to;
        else runs.push([side, from, to]);
      }
      for (const [side, from, to] of runs) out.push(side > 0 ? [...at(from, side), ...at(to, side)] : [...at(to, side), ...at(from, side)]);
      if (ramp.closed) out.push([...at(line.length, 1), ...at(line.length, -1)]);
    }
    return out;
  }

  /** Wall top and floor beside a wall. */
  private edge(ramp: Ramp, side: number, s: number): { x: number; z: number; lx: number; lz: number; top: number; floor: number } {
    const q = ramp.line.spot(s);
    const o = side * (ramp.half + THICK / 2);
    const [x, z] = [q.x + q.lx * o, q.z + q.lz * o];
    const outer = [0.3, 0.8].map((d) => this.heights.base(x + q.lx * side * d, z + q.lz * side * d));
    const floor = this.floor(ramp, s, side * ramp.half);
    return { x, z, lx: q.lx * side, lz: q.lz * side, top: Math.max(...outer, floor) + 0.14, floor };
  }

  build(chunk: string, shape: Shape): void {
    for (const ramp of this.ramps) {
      const { x, z } = ramp.line.spot(ramp.line.length / 2);
      if (this.chunkOf(x, z) !== chunk) continue;
      for (const [side, from, to] of this.walls(ramp)) {
        if (ramp.row.track) this.guard(ramp, side, from, to, shape);
        else this.wall(ramp, side, from, to, shape);
      }
      if (ramp.row.end) this.portal(ramp, shape);
      if (ramp.row.track) this.mouth(ramp, shape);
    }
  }

  private wall(ramp: Ramp, side: number, from: number, to: number, shape: Shape): void {
    const gap = shape.near ? 0.008 : 0;
    const ends = [from + gap, to - gap].map((s) => this.edge(ramp, side, s));
    const rings = ends.map(({ x, z, lx, lz, top, floor }) => {
      const at = (o: number, y: number): P3 => [x + lx * o, y, z + lz * o];
      const h = THICK / 2;
      const ring = [at(-h, floor - 0.4), at(-h, top - 0.13), at(-h - 0.03, top - 0.12), at(-h - 0.03, top - 0.012), at(-h - 0.018, top), at(h, top), at(h, floor - 0.4)];
      return side > 0 ? ring : ring.reverse();
    });
    const light = 0.92 + shape.chance() * 0.12;
    const lanes = side > 0 ? [0, 1, 2, 3, 4, 5] : [5, 4, 3, 2, 1, 0];
    shape.use("concrete", "#a59f93").sweep(rings, [from + gap, to - gap], (_, lane) => {
      const k = lanes[lane] ?? 5;
      return [k === 3 ? 0.8 : 0.1, k === 0 ? 0.45 : k === 1 ? 0.7 : 0.2, light];
    });
    shape.at().face(rings[0]!).face([...rings[1]!].reverse());
    this.guard(ramp, side, from, to, shape);
  }

  /** The railing on a wall. */
  private guard(ramp: Ramp, side: number, from: number, to: number, shape: Shape): void {
    const ends = [from, to].map((s) => this.edge(ramp, side, s));
    if (Math.max(...ends.map((e) => e.top - e.floor)) < FALL) return;
    const [a, b] = ends.map(({ x, z, top }): P3 => [x, top, z]) as [P3, P3];
    railing(a, b, shape);
  }

  /** Where the railway goes on below ground: a concrete wall across the cutting with a dark opening for both tracks. */
  private mouth({ line, half, row }: Ramp, shape: Shape): void {
    const q = line.spot(line.length);
    const [low, top] = [row.f.at(-1)! - 0.4, Math.max(row.l.at(-1)!, row.r.at(-1)!) + 1];
    // Seen from the start of the line, faces look towards it.
    const at = (right: number, y: number, on: number): P3 => [q.x - q.lx * right - q.lz * on, y, q.z - q.lz * right + q.lx * on];
    const plate = (l0: number, l1: number, y0: number, y1: number, on: number) => shape.face([at(l0, y0, on), at(l1, y0, on), at(l1, y1, on), at(l0, y1, on)]);
    const [wide, high] = [half - 0.6, top - 1.3];
    shape.at().use("concrete", "#a59f93", { dirt: 0.35 });
    plate(-half - 4, -wide, low, top, 0);
    plate(wide, half + 4, low, top, 0);
    plate(-wide, wide, high, top, 0);
    shape.use("concrete", "#aaa497", { wear: 0.5 });
    const [out, foot] = [half + 4, top - 1.6];
    shape.face([at(-out, top, 0), at(out, top, 0), at(out, top, 0.4), at(-out, top, 0.4)]);
    // Its back and both ends show from the road behind it.
    shape.face([at(out, foot, 0.4), at(-out, foot, 0.4), at(-out, top, 0.4), at(out, top, 0.4)]);
    shape.face([at(out, foot, 0), at(out, foot, 0.4), at(out, top, 0.4), at(out, top, 0)]);
    shape.face([at(-out, foot, 0.4), at(-out, foot, 0), at(-out, top, 0), at(-out, top, 0.4)]);
    // Larger than the opening, so that no light comes in around it.
    shape.use("tinted", "#050505");
    plate(-wide - 0.5, wide + 0.5, low, top - 0.05, 0.3);
  }

  /** Top of the concrete over a roller door, just above the side walls, which it crosses. */
  private lid(ramp: Ramp): number {
    return Math.max(...[1, -1].map((side) => this.edge(ramp, side, ramp.line.length).top)) + 0.02;
  }

  /** The end of a road that goes on below ground: a concrete frame around a ribbed roller door. */
  private portal(ramp: Ramp, shape: Shape): void {
    const { line, half } = ramp;
    const q = line.spot(line.length);
    const [ox, oz] = [q.lz, -q.lx]; // out of the ground, against the way down
    const top = this.lid(ramp);
    const floor = this.floor(ramp, line.length, 0);
    const at = (right: number, y: number, out: number): P3 => [q.x - q.lx * right + ox * (out + FRAME), y, q.z - q.lz * right + oz * (out + FRAME)];
    const wide = Math.min(half - 0.9, 2.6);
    const high = Math.min(floor + 2.9, top - 0.5);
    const plate = (l0: number, l1: number, y0: number, y1: number, out: number) => shape.face([at(l0, y0, out), at(l1, y0, out), at(l1, y1, out), at(l0, y1, out)]);
    shape.at().use("concrete", "#a59f93", { dirt: 0.35 });
    plate(-half - THICK, -wide, floor - 0.4, top, 0);
    plate(wide, half + THICK, floor - 0.4, top, 0);
    plate(-wide, wide, high, top, 0);
    shape.use("concrete", "#aaa497", { wear: 0.5 });
    const back = -FRAME - THICK;
    shape.face([at(-half - THICK, top, 0), at(half + THICK, top, 0), at(half + THICK, top, back), at(-half - THICK, top, back)]);
    shape.use("concrete", "#8f8a80", { dirt: 0.5 });
    shape.face([at(-wide, high, 0), at(-wide, floor - 0.1, 0), at(-wide, floor - 0.1, -REVEAL), at(-wide, high, -REVEAL)]);
    shape.face([at(wide, floor - 0.1, 0), at(wide, high, 0), at(wide, high, -REVEAL), at(wide, floor - 0.1, -REVEAL)]);
    shape.face([at(wide, high, 0), at(-wide, high, 0), at(-wide, high, -REVEAL), at(wide, high, -REVEAL)]);
    if (!ramp.row.house) railing(at(-half - THICK, top, back + THICK / 2), at(half + THICK, top, back + THICK / 2), shape);
    // Slats of the door.
    const slats = shape.near ? 24 : 1;
    const step = (high - floor + 0.1) / slats;
    for (let i = 0; i < slats; i++) {
      const y = floor - 0.1 + i * step;
      shape.use("tinted", "#8b9094", { dirt: 0.25 + 0.4 * (1 - i / slats) });
      shape.face([at(-wide, y, 0.02 - REVEAL), at(wide, y, 0.02 - REVEAL), at(wide, y + step, -REVEAL), at(-wide, y + step, -REVEAL)]);
    }
  }

  solids(): Block[] {
    const out = this.ramps.flatMap((ramp) => this.walls(ramp).map(([side, from, to]) => {
      const [a, b] = [this.edge(ramp, side, from), this.edge(ramp, side, to)];
      const top = Math.max(a.top, b.top);
      return block(a.x, a.z, b.x, b.z, THICK, Math.min(a.floor, b.floor) - 0.3, top - Math.min(a.floor, b.floor) > FALL ? top + 1 : top);
    }));
    for (const ramp of this.ramps) {
      const { line, half, row } = ramp;
      if (!row.end) continue;
      const q = line.spot(line.length), top = this.lid(ramp), side = half + THICK;
      /** Across the whole way, between two distances behind its end. */
      const across = (from: number, to: number, high: number) => {
        const [x, z] = [q.x - (q.lz * (from + to)) / 2, q.z + (q.lx * (from + to)) / 2];
        out.push(block(x + q.lx * side, z + q.lz * side, x - q.lx * side, z - q.lz * side, to - from, row.f.at(-1)! - 0.3, high));
      };
      // All of what is drawn carries: from the face of the door to behind the railing, which stands where the high ground begins.
      across(-FRAME, THICK, top);
      if (!row.house) across(0, THICK, top + 1);
    }
    return out;
  }
}

/** Railing of round steel on a wall top: a post every two metres, a handrail and a bar at half height. */
export function railing(a: P3, b: P3, shape: Shape): void {
  const post = (t: number, y: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + y, a[2] + (b[2] - a[2]) * t];
  shape.use("tinted", "#6d7276", { wear: 0.3 });
  for (const y of [0.98, 0.52]) shape.tube([post(0, y), post(1, y)], 0.021, shape.near ? 6 : 4);
  if (!shape.near) return;
  const n = Math.max(Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 2), 1);
  for (let i = 0; i < n; i++) shape.tube([post((i + 0.5) / n, -0.02), post((i + 0.5) / n, 0.98)], 0.021, 6);
}

/** A list with one value per corner of a line, read at a distance along it. */
function along(line: Line, values: number[], s: number): number {
  const at = line.corners;
  let i = 1;
  while (i < at.length - 1 && at[i]! < s) i++;
  const t = Math.min(Math.max((s - at[i - 1]!) / (at[i]! - at[i - 1]! || 1), 0), 1);
  return values[i - 1]! + (values[i]! - values[i - 1]!) * t;
}
