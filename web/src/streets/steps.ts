import { block, type Block } from "./blocks";
import type { Heights, MappedStreets } from "./heights";
import { Line } from "./lines";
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
}

/** Outdoor steps: heights from the terrain, risers of about 15 cm, and side walls. */
export class Steps {
  readonly stairs: Stair[] = [];
  /** Outlines the ground is pressed down under. */
  readonly holes: number[][][] = [];
  private readonly cells = new Map<string, Stair[]>();

  constructor(rows: MappedStreets["steps"], private readonly heights: Pick<Heights, "base" | "ground" | "deep">) {
    for (const { p, w, n } of rows) {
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
      const stair: Stair = { line, half: w / 2, treads, flights, bottom };
      this.stairs.push(stair);
      // The ground is pressed down a little inside the outline, so its coarse edge stays hidden.
      const last = line.corners.length - 1;
      const stops = line.corners.map((c, i) => line.spot(i === 0 ? 0.15 : i === last ? line.length - 0.12 : c));
      const wide = w / 2 + CHEEK - 0.07;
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
    }
  }

  /** Height of the steps at a point, or null beside them. */
  heightAt = (x: number, z: number): number | null => {
    if (!this.cells.size) return null;
    for (const stair of this.cells.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`) ?? []) {
      const { s, left, away } = stair.line.near(x, z);
      const beyond = (s < 1e-6 || s > stair.line.length - 1e-6) && Math.abs(Math.abs(left) - away) > 0.01;
      // At a turn the outer corner belongs to both straight pieces.
      const beside = [s - 0.01, s + 0.01].some((d) => {
        const q = stair.line.spot(d);
        return Math.abs((x - q.x) * q.lx + (z - q.z) * q.lz) > stair.half + CHEEK;
      });
      if (beyond || beside) continue;
      for (const [from, to, y] of stair.treads) if (s >= from - 1e-6 && s <= to + 1e-6) return y;
    }
    return null;
  };

  build(stair: Stair, shape: Shape): void {
    const { line, half, treads, flights, bottom } = stair;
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
    for (const [from, to, y] of treads) {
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
      // Low walls at both sides, following the line of the nosings.
      const profile: [number, number][] = [[0, bottom + 0.12]];
      for (const f of flights) profile.push([Math.max(f.from, 0.02), f.low + 0.16], [f.to + 0.12, f.high + 0.16]);
      for (const c of line.corners.slice(1, -1)) {
        const i = profile.findIndex(([s]) => s > c);
        if (i > 0 && c - profile[i - 1]![0] > 0.05) {
          const [[s0, y0], [s1, y1]] = [profile[i - 1]!, profile[i]!];
          profile.splice(i, 0, [c, y0 + ((y1 - y0) * (c - s0)) / (s1 - s0)]);
        }
      }
      if (line.length - profile.at(-1)![0] > 0.05) profile.push([line.length, top + 0.14]);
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
    }
  }

  /** Snow in the corner below the next riser: deep at the sides, trodden thin where people walk. */
  private drift({ line, half }: Stair, shape: Shape, from: number, to: number, y: number, point: (s: number, side: number, y: number) => P3): void {
    const stops = Math.max(Math.round((half * 2) / (shape.near ? 0.3 : 1.2)), 4);
    // Where the steps bend, it would fold over itself.
    const bend = Math.max(from, ...line.corners.filter((c) => c < to - 0.02));
    const deep = Math.min(to - bend, TREAD);
    const across = Array.from({ length: stops + 1 }, (_, i) => -half + (half * 2 * i) / stops);
    const mark: number[] = [];
    const rings = across.map((o) => {
      const side = Math.min(Math.max((Math.abs(o) - half * 0.45) / (half * 0.5), 0), 1);
      const lying = side * side * (3 - 2 * side);
      mark.push(0.45 * (1 - lying));
      const high = 0.014 + 0.075 * lying * (0.7 + shape.chance() * 0.6);
      const reach = deep * (0.22 + 0.72 * lying) * (0.8 + shape.chance() * 0.25);
      return [point(to + 0.002, o, y + high), point(to - reach * 0.4, o, y + high * 0.72), point(to - reach, o, y + 0.001)];
    });
    shape.use("snow", "#ffffff").sweep(rings, across, (ring) => [0.6 * mark[ring]!, mark[ring]!, 1]);
  }

  /** Simple blocks for walking into: one per side and straight piece. */
  solids(): Block[] {
    const out: Block[] = [];
    for (const { line, half, treads, bottom } of this.stairs) {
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
