import { block, type Block } from "./blocks";
import type { Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
import { FALL, LEAST, railing } from "./ramps";
import type { Shape } from "./shape";

const CHEEK = 0.22;
const TREAD = 0.32;
/** The top step reaches this far over the walk, where the ground still dips towards the steps. */
const LIP = 0.3;

type P3 = [number, number, number];

interface Stair {
  line: Line;
  /** Half the walking width. */
  half: number;
  /** Start, end and height of every level piece, from the bottom up. */
  treads: [number, number, number][];
  /** Where each flight starts and ends, and the heights there. */
  flights: { from: number; to: number; low: number; high: number }[];
  bottom: number;
  /** Tops of the low walls on the left and on the right: metres along the steps, height. */
  cheeks: [[number, number][], [number, number][]];
  /** Only for a ramp: metres along it and height. Its `treads` is one piece, its `flights` are the sloping parts. */
  slope?: [number, number][];
}

/** Height on a ramp, `s` metres along it. */
function read(slope: [number, number][], s: number): number {
  const i = Math.min(Math.max(slope.findIndex(([at]) => at >= s), 1), slope.length - 1);
  const [[s0, y0], [s1, y1]] = [slope[i - 1]!, slope[i]!];
  return y0 + (y1 - y0) * Math.min(Math.max((s - s0) / (s1 - s0), 0), 1);
}

/** Outdoor steps and the ramps beside them: heights from the terrain, risers of about 15 cm, and side walls. */
export class Steps {
  readonly stairs: Stair[] = [];
  readonly slopes: Stair[] = [];
  /** Outlines the ground is pressed down under. */
  readonly holes: number[][][] = [];
  private readonly cells = new Map<string, Stair[]>();

  constructor(rows: MappedStreets["steps"], private readonly heights: Pick<Heights, "base" | "ground" | "deep">) {
    for (const { p, w, n, ramp } of rows) {
      let line = new Line(p);
      const level = (l: Line, end: boolean) => {
        const { x, z, lx, lz } = l.spot(end ? l.length : 0);
        // Left is (dz, -dx), so forwards is (-lz, lx).
        const out = end ? 0.35 : -0.35;
        const [ex, ez] = [x - lz * out, z + lx * out];
        return heights.base(ex, ez) - heights.deep(ex, ez);
      };
      let [bottom, top] = [level(line, false), level(line, true)];
      if (top < bottom) {
        line = new Line(p.flatMap((_, i) => (i % 2 ? [] : [p[p.length - 2 - i]!, p[p.length - 1 - i]!])));
        [bottom, top] = [top, bottom];
      }
      top += 0.012;
      const rise = top - bottom;
      if (ramp) {
        if (rise > 0.2) this.slopes.push(this.add(sloping(line, w / 2, bottom, top)));
        continue;
      }
      const fits = Math.max(Math.floor(line.length / 0.27), 1);
      const wanted = n && rise / n > 0.11 && rise / n < 0.2 ? n : Math.round(rise / 0.152);
      const count = Math.min(wanted, fits);
      // The 2 m terrain grid hides very short flights; without a level change there is nothing to build.
      if (count < 2 || rise / count > 0.24) continue;
      const tread = Math.min(TREAD, line.length / count);
      const spare = line.length - tread * count;
      // Long stairs get landings, enough of them to stay within about half a metre of the slope.
      const groups = Math.min(Math.max(Math.min(Math.ceil(count / 7), Math.floor(spare / 1.2)), Math.ceil((spare * rise) / line.length / 0.6), 1), count);
      const treads: Stair["treads"] = [];
      const flights: Stair["flights"] = [];
      let s = 0;
      let done = 0;
      for (let g = 0; g < groups; g++) {
        const here = Math.round((count * (g + 1)) / groups) - done;
        const from = s;
        for (let i = 0; i < here; i++) {
          done++;
          const end = i === here - 1 ? s + tread + spare / groups : s + tread;
          treads.push([s, done === count ? line.length : end, bottom + (rise * done) / count]);
          s = end;
        }
        flights.push({ from, to: from + (here - 1) * tread, low: bottom + (rise * (done - here)) / count, high: bottom + (rise * done) / count });
      }
      this.stairs.push(this.add({ line, half: w / 2, treads, flights, bottom, cheeks: [[], []] }));
    }
  }

  private add(stair: Stair): Stair {
    const { line, half } = stair;
    stair.cheeks = [this.cheek(stair, 1), this.cheek(stair, -1)];
    // The ground is pressed down a little inside the outline, so its coarse edge stays hidden.
    const last = line.corners.length - 1;
    const stops = line.corners.map((c, i) => line.spot(i === 0 ? 0.25 : i === last ? line.length - 0.22 : c));
    const wide = half + CHEEK - 0.17;
    const side = (sign: number) => stops.map((q) => [q.x + q.lx * wide * sign, q.z + q.lz * wide * sign] as const);
    const ring = [...side(1), ...side(-1).reverse()];
    this.holes.push([ring.flat()]);
    const xs = ring.map((q) => q[0]);
    const zs = ring.map((q) => q[1]);
    for (let c = Math.floor(Math.min(...xs) / 8); c <= Math.floor(Math.max(...xs) / 8); c++) {
      for (let r = Math.floor(Math.min(...zs) / 8); r <= Math.floor(Math.max(...zs) / 8); r++) {
        this.cells.set(`${c},${r}`, [...(this.cells.get(`${c},${r}`) ?? []), stair]);
      }
    }
    return stair;
  }

  /** Height of the steps at a point, or null beside them. */
  heightAt = (x: number, z: number): number | null => {
    const on = this.treadAt(x, z);
    return on && level(on.stair, on.s, on.tread);
  };

  /** Metres of snow on the steps at a point, as `drift` draws it. */
  snowAt = (x: number, z: number): number => {
    const on = this.treadAt(x, z);
    if (!on || on.tread[1] >= on.stair.line.length) return 0;
    const { stair, tread, s, left } = on;
    const { high, reach } = heaped(stair, tread[0], tread[1], left);
    const back = (tread[1] - s) / reach;
    return high * (back < 0.4 ? 1 - 0.7 * back : Math.max(1 - back, 0) * 1.2);
  };

  private treadAt(x: number, z: number): { stair: Stair; tread: Stair["treads"][number]; s: number; left: number } | null {
    for (const stair of this.cells.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`) ?? []) {
      const { s, left, away } = stair.line.near(x, z);
      const beyond = (s < 1e-6 || s > stair.line.length - 1e-6) && Math.abs(Math.abs(left) - away) > 0.01;
      // At a turn the outer corner belongs to both straight pieces.
      const beside = [s - 0.01, s + 0.01].some((d) => {
        const q = stair.line.spot(d);
        return Math.abs((x - q.x) * q.lx + (z - q.z) * q.lz) > stair.half + CHEEK;
      });
      if (beyond || beside) continue;
      for (const tread of stair.treads) if (s >= tread[0] - 1e-6 && s <= tread[1] + 1e-6) return { stair, tread, s, left };
    }
    return null;
  }

  /** Metres from the terrain down to where the ground stays hidden under the steps, 0 beside them. */
  depth = (x: number, z: number): number => {
    const on = this.treadAt(x, z);
    if (!on || Math.abs(on.left) > on.stair.half + 0.12 || on.s < 0.12 || on.s > on.stair.line.length - 0.12) return 0;
    return Math.max(this.heights.base(x, z) - level(on.stair, on.s, on.tread) + 0.35, 0);
  };

  /** Outlines around all steps: x and z from, x and z to. */
  get boxes(): [number, number, number, number][] {
    return this.holes.map(([ring]) => {
      const [xs, zs] = [0, 1].map((k) => ring!.filter((_, i) => i % 2 === k)) as [number[], number[]];
      return [Math.min(...xs) - 1, Math.min(...zs) - 1, Math.max(...xs) + 1, Math.max(...zs) + 1];
    });
  }

  /** Height of the ground outside a side wall, `far` metres from it. */
  private beside({ line, half }: Stair, sign: number, s: number, far = 0.2): number {
    const q = line.spot(s);
    const o = sign * (half + CHEEK + far);
    const [x, z] = [q.x + q.lx * o, q.z + q.lz * o];
    return this.heights.base(x, z) - this.heights.deep(x, z);
  }

  /** Top of a side wall: it follows the line of the nosings, and rises where it holds back higher ground. */
  private cheek(stair: Stair, sign: number): [number, number][] {
    const { line, half, treads, flights, bottom } = stair;
    const top = treads.at(-1)![2];
    const profile: [number, number][] = stair.slope ? stair.slope.map(([s, y]) => [s, y + 0.12]) : [[0, bottom + 0.12]];
    if (!stair.slope) for (const f of flights) profile.push([Math.max(f.from, 0.02), f.low + 0.16], [f.to + 0.12, f.high + 0.16]);
    if (line.length - profile.at(-1)![0] > 0.05) profile.push([line.length, top + 0.14]);
    const nose = (s: number) => {
      const i = Math.max(profile.findIndex(([at]) => at >= s), 1);
      const [[s0, y0], [s1, y1]] = [profile[i - 1]!, profile[i]!];
      return y0 + ((y1 - y0) * (s - s0)) / (s1 - s0);
    };
    const wall = (s: number) => Math.max(nose(s), this.beside(stair, sign, s) + 0.08);
    const holds = line.stops(0.5).some((s) => wall(s) > nose(s) + 0.02);
    // On the inside of a bend, points this close to it would stand in the way of the next stretch.
    const bends = line.corners.slice(1, -1).map((c) => [c, (half + CHEEK) * Math.sqrt(Math.max(line.spot(c).lx ** 2 + line.spot(c).lz ** 2 - 1, 0))] as const);
    const clear = (s: number) => bends.every(([c, d]) => Math.abs(s - c) < 1e-6 || Math.abs(s - c) > d - 0.01);
    const between = [...line.corners.slice(1, -1), ...(holds ? line.stops(0.5).filter(clear) : [])].filter((s) => profile.every(([at]) => Math.abs(at - s) > 0.05));
    return [...profile.map(([s]) => s), ...between].sort((a, b) => a - b).map((s) => [s, holds ? wall(s) : nose(s)]);
  }

  /** Stretches of side walls that hold back ground: x and z from, x and z to, with the high ground on the left. */
  fronts(): [number, number, number, number][] {
    const out: [number, number, number, number][] = [];
    for (const stair of [...this.stairs, ...this.slopes]) {
      const { line, half } = stair;
      const tread = (s: number) => level(stair, s);
      for (const side of [1, -1]) {
        const stops = [...new Set([...line.stops(0.5), ...line.corners])].sort((a, b) => a - b);
        const at = (s: number): [number, number] => { const q = line.spot(s); return [q.x + q.lx * side * half, q.z + q.lz * side * half]; };
        let from: number | null = null;
        stops.forEach((s, i) => {
          const middle = (s + (stops[i + 1] ?? s)) / 2;
          const holds = i + 1 < stops.length && [0.2, 0.5].every((far) => this.beside(stair, side, middle, far) - tread(middle) > LEAST);
          if (from !== null && (!holds || line.corners.includes(s))) {
            out.push(side > 0 ? [...at(from), ...at(s)] : [...at(s), ...at(from)]);
            from = null;
          }
          if (holds) from ??= s;
        });
      }
    }
    return out;
  }

  build(stair: Stair, shape: Shape): void {
    const { line, half, treads, bottom } = stair;
    const point = (s: number, side: number, y: number): P3 => {
      const q = line.spot(Math.min(s, line.length));
      const over = Math.max(s - line.length, 0);
      return [q.x + q.lx * side - q.lz * over, y, q.z + q.lz * side + q.lx * over];
    };
    /** Ground behind the top step, for every line across. The lip runs out into it, up or down. */
    const across = [-half, -half * 0.33, half * 0.33, half];
    const brim = across.map((side) => {
      const [x, , z] = point(line.length + LIP, side, 0);
      return this.heights.ground(x, z, false) + 0.004;
    });
    // The lowest riser goes down to the ground, which may fall away sideways.
    let below = Math.min(bottom, ...across.map((side) => {
      const [x, , z] = point(0, side, 0);
      return this.heights.ground(x, z, false) - 0.04;
    }));
    if (stair.slope) this.roll(stair, shape, across, brim, below, point);
    for (const [from, to, y] of stair.slope ? [] : treads) {
      // Seen from above no riser shows. What tells the treads apart is the dark strip along each edge, which building codes
      // ask for, and the dirt in the corner below the next riser.
      const strip = shape.near && to - from > 0.24;
      const corner = to < line.length && to - from > 0.24 ? [to - 0.07] : [];
      const cuts = [
        from + 0.012, ...(strip ? [from + 0.03, from + 0.031, from + 0.079] : []), from + 0.08,
        ...[...line.corners.filter((c) => c > from + 0.09 && c < to - 0.02), ...corner].sort((p, q) => p - q),
        to + (to >= line.length ? 0 : 0.014),
      ];
      const light = 0.9 + shape.chance() * 0.14;
      shape.use("concrete", "#aaa497");
      // Rows from the foot of the riser over the nosing to the next riser, right to left across.
      const rows = [
        [from, below - 0.01], [from, y - 0.014], ...cuts.map((s) => [s, y] as const),
        ...(to >= line.length ? [[to + LIP, y], [to + LIP, y - 0.15]] : []),
      ] as [number, number][];
      const back = to >= line.length ? rows.length : 1 + cuts.length;
      shape.sweep(rows.map(([s, h]) => across.map((o, k) => point(s, o, s > line.length ? h - y + brim[k]! : h))), rows.map(([s, h]) => s + h), (r, lane) => [
        r === 1 || r === 2 ? 0.9 : lane === 1 ? 0.35 : 0.1, r === 0 ? 0.75 : r >= rows.length - 1 ? 0.6 : 0.18,
        light * (r === 0 ? 0.72 : strip && (r === 4 || r === 5) ? 0.55 : r >= back ? 0.7 : 1),
      ]);
      if (to < line.length) this.drift(stair, shape, from, to, y, point);
      below = y;
    }
    const top = treads.at(-1)![2];
    for (const sign of [1, -1]) {
      // Sides of the lip, for the few places where the ground beside it lies lower.
      const lip = [[0, top - 0.3], [LIP, brim[sign < 0 ? 0 : 3]! - 0.3], [LIP, brim[sign < 0 ? 0 : 3]!], [0, top]].map(([d, y]) => point(line.length + d!, sign * half, y!));
      shape.use("concrete", "#aaa497").at().face(sign < 0 ? lip : lip.reverse());
      const profile = stair.cheeks[sign > 0 ? 0 : 1];
      const inner = sign * half;
      const outer = sign * (half + CHEEK);
      const ground = line.stops(1).map((s) => { const [x, , z] = point(s, outer + sign * 0.1, 0); return this.heights.ground(x, z, false); });
      const foot = Math.min(...ground) - 0.3;
      const cut = 0.012;
      const lanes = (y: number): [number, number][] => {
        const list: [number, number][] = [[inner, Math.min(y - 0.75, foot)], [inner, y - cut], [inner + sign * cut, y], [outer - sign * cut, y], [outer, y - cut], [outer, Math.min(y - 1, foot)]];
        return sign > 0 ? list : list.reverse();
      };
      const rings = profile.map(([s, y]) => lanes(y).map(([o, h]) => point(s, o, h)));
      shape.use("concrete", "#a39d91").sweep(rings, profile.map(([s]) => s), (_, lane) => [lane === 1 || lane === 3 ? 0.8 : 0.1, lane === 0 || lane === 4 ? 0.4 : 0.15, 1]);
      for (const [end, flip] of [[rings[0]!, false], [rings.at(-1)!, true]] as const) shape.at().face(flip ? [...end].reverse() : end);
      const deep = profile.map(([s, y]) => y - level(stair, s) > FALL + 0.1);
      for (let i = 0, from = -1; i <= deep.length; i++) {
        if (deep[i] && from < 0) from = i;
        else if (!deep[i] && from >= 0) {
          const [a, b] = [profile[from]!, profile[Math.min(i, deep.length - 1)]!];
          railing(point(a[0], (inner + outer) / 2, a[1]), point(b[0], (inner + outer) / 2, b[1]), shape);
          from = -1;
        }
      }
    }
  }

  /** The surface of a ramp: slabs of three metres with dark joints, and its two short ends. */
  private roll({ line, slope }: Stair, shape: Shape, across: number[], brim: number[], below: number, point: (s: number, side: number, y: number) => P3): void {
    const { length } = line;
    const rests = line.corners.slice(1, -1);
    const joints = shape.near ? Array.from({ length: Math.floor(length / 3) }, (_, i) => (i + 1) * 3).filter((s) => s < length - 1 && rests.every((c) => Math.abs(c - s) > 1.2)) : [];
    const rows: [number, number, number][] = [
      [0, below - 0.01, 0.75],
      ...[...slope!.map(([s]) => s), ...joints.flatMap((s) => [s - 0.007, s - 0.006, s + 0.006, s + 0.007])].sort((a, b) => a - b)
        .map((s): [number, number, number] => [s, read(slope!, s), joints.some((j) => Math.abs(j - s) < 0.0065) ? 0.45 : 1]),
      [length + LIP, slope!.at(-1)![1], 1], [length + LIP, slope!.at(-1)![1] - 0.15, 0.7],
    ];
    shape.use("concrete", "#aaa497").sweep(
      rows.map(([s, y]) => across.map((o, k) => point(s, o, s > length ? y - slope!.at(-1)![1] + brim[k]! : y))), rows.map(([s, y]) => s + y),
      (r, lane) => [lane === 1 ? 0.35 : 0.1, r === 0 ? 0.75 : 0.18, rows[r]![2]],
    );
  }

  /** Snow in the corner below the next riser: deep at the sides, trodden thin where people walk. */
  private drift(stair: Stair, shape: Shape, from: number, to: number, y: number, point: (s: number, side: number, y: number) => P3): void {
    const { half } = stair;
    const stops = Math.max(Math.round((half * 2) / (shape.near ? 0.3 : 1.2)), 4);
    const across = Array.from({ length: stops + 1 }, (_, i) => -half + (half * 2 * i) / stops);
    const mark: number[] = [];
    const rings = across.map((o) => {
      const { high, reach, lying } = heaped(stair, from, to, o, shape.chance() - 0.5, shape.chance() - 0.5);
      mark.push(0.45 * (1 - lying));
      return [point(to + 0.002, o, y + high), point(to - reach * 0.4, o, y + high * 0.72), point(to - reach, o, y + 0.001)];
    });
    shape.use("snow", "#ffffff").sweep(rings, across, (ring) => [0.6 * mark[ring]!, mark[ring]!, 1]);
  }

  /** Simple blocks for walking into: one per side and straight piece. */
  solids(): Block[] {
    const out: Block[] = [];
    for (const { line, half, treads, bottom } of [...this.stairs, ...this.slopes]) {
      line.corners.slice(1).forEach((to, i) => {
        const from = line.corners[i]!;
        const [a, b] = [line.spot(from), line.spot(to)];
        const high = treads.find(([, end]) => end >= to - 0.01)?.[2] ?? treads.at(-1)![2];
        for (const side of [1, -1]) {
          const o = side * (half + CHEEK / 2);
          out.push(block(a.x + a.lx * o, a.z + a.lz * o, b.x + b.lx * o, b.z + b.lz * o, CHEEK, bottom - 0.3, high + 0.95));
        }
      });
    }
    return out;
  }
}

/** Height of steps or of a ramp, `s` metres along. */
function level({ slope, treads }: Stair, s: number, tread = treads.find(([, to]) => s <= to) ?? treads.at(-1)!): number {
  return slope ? read(slope, s) : tread[2];
}

/** A ramp from `bottom` to `top`: level where it starts, ends and turns, one even slope elsewhere. */
function sloping(line: Line, half: number, bottom: number, top: number): Stair {
  const rest = half + CHEEK;
  const last = line.corners.length - 1;
  const parts = line.corners.slice(1).map((to, i) => [line.corners[i]! + (i ? rest : 0.02), to - (i + 1 < last ? rest : 0.02)] as const).filter(([from, to]) => to > from + 0.02);
  const run = parts.reduce((sum, [from, to]) => sum + to - from, 0);
  const flights: Stair["flights"] = [];
  let y = bottom;
  for (const [from, to] of parts) {
    const high = y + ((top - bottom) * (to - from)) / run;
    flights.push({ from, to, low: y, high });
    y = high;
  }
  const turns = line.corners.slice(1, -1).map((s): [number, number] => [s, flights.findLast((f) => f.to <= s)?.high ?? bottom]);
  const slope = [[0, bottom], ...flights.flatMap((f) => [[f.from, f.low], [f.to, f.high]]), ...turns, [line.length, top]] as [number, number][];
  return { line, half, treads: [[0, line.length, top]], flights, bottom, cheeks: [[], []], slope: slope.sort((a, b) => a[0] - b[0]) };
}

/** The drift below the riser at `to`, `o` metres beside the middle: its height, how far it reaches back and 1 where nobody treads. */
function heaped({ line, half }: Stair, from: number, to: number, o: number, higher = 0, longer = 0): { high: number; reach: number; lying: number } {
  // Where the steps bend, it would fold over itself.
  const bend = Math.max(from, ...line.corners.filter((c) => c < to - 0.02));
  const side = Math.min(Math.max((Math.abs(o) - half * 0.45) / (half * 0.5), 0), 1);
  const lying = side * side * (3 - 2 * side);
  return { high: 0.014 + 0.075 * lying * (1 + higher * 0.6), reach: Math.min(to - bend, TREAD) * (0.22 + 0.72 * lying) * (0.925 + longer * 0.25), lying };
}
