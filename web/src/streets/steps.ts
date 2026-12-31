import { block, type Block } from "./blocks";
import { tileKey, type Heights, type MappedStreets } from "./heights";
import { Line } from "./lines";
import { FALL, LEAST, railing } from "./ramps";
import type { Shape } from "./shape";

const CHEEK = 0.22;
const TREAD = 0.32;
/** The top step reaches this far over the walk, where the ground still dips towards the steps. */
const LIP = 0.3;
/** Metres at both ends of a ramp over which it turns to lie flush in the ground, which may tilt sideways there. */
const MEET = 1;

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
  private readonly cells = new Map<number, Stair[]>();

  constructor(rows: MappedStreets["steps"], private readonly heights: Pick<Heights, "base" | "ground" | "deep">) {
    // A ramp may come out on a landing of steps, so it is laid after them.
    for (const { p, w, n, ramp } of [...rows.filter((row) => !row.ramp), ...rows.filter((row) => row.ramp)]) {
      let line = new Line(p);
      const level = (l: Line, end: boolean) => {
        if (ramp) return this.out(l, end ? l.length : 0, 0, 0, this.bare);
        const { x, z, lx, lz } = l.spot(end ? l.length : 0);
        // Left is (dz, -dx), so forwards is (-lz, lx).
        const out = end ? 0.35 : -0.35;
        const [ex, ez] = [x - lz * out, z + lx * out];
        return this.bare(ex, ez);
      };
      let [bottom, top] = [level(line, false), level(line, true)];
      if (top < bottom) {
        line = new Line(p.flatMap((_, i) => (i % 2 ? [] : [p[p.length - 2 - i]!, p[p.length - 1 - i]!])));
        [bottom, top] = [top, bottom];
      }
      // Ground that lies higher at the end than beyond it would come through the top step.
      if (!ramp) top = Math.max(top, this.bare(line.spot(line.length).x, line.spot(line.length).z)) + 0.012;
      const rise = top - bottom;
      if (ramp) {
        if (rise > 0.2) this.slopes.push(this.add(sloping(line, w / 2, bottom, top)));
        if (rise > 0.2) this.open(this.slopes.at(-1)!);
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
    for (let c = Math.floor((Math.min(...xs) - 1) / 8); c <= Math.floor((Math.max(...xs) + 1) / 8); c++) {
      for (let r = Math.floor((Math.min(...zs) - 1) / 8); r <= Math.floor((Math.max(...zs) + 1) / 8); r++) {
        this.cells.set(tileKey(c, r), [...(this.cells.get(tileKey(c, r)) ?? []), stair]);
      }
    }
    return stair;
  }

  /** Height of the steps at a point, or null beside them. */
  heightAt = (x: number, z: number): number | null => {
    const on = this.treadAt(x, z);
    if (on) return level(on.stair, on.s, on.tread) + this.meet(on.stair, on.s, on.left, this.bare);
    // Top steps and both ends of a ramp reach over the ground, which is pressed down a little beyond them.
    for (const { line, half, slope, treads } of this.cells.get(tileKey(Math.floor(x / 8), Math.floor(z / 8))) ?? []) {
      const { s, left, away } = line.near(x, z);
      const over = Math.sqrt(Math.max(away * away - left * left, 0));
      const up = s > line.length - 1e-6;
      if (Math.abs(left) > half || over > LIP || !(up || (slope && s < 1e-6))) continue;
      if (slope) return this.out(line, up ? line.length : 0, left, over, this.bare);
      const top = treads.at(-1)![2];
      return top + ((this.out(line, line.length, left, LIP, this.bare) - top) * over) / LIP;
    }
    return null;
  };

  /** Height of the ground where nothing is pressed down for steps. */
  private readonly bare = (x: number, z: number): number => this.heights.base(x, z) - this.heights.deep(x, z);

  /** What a ramp comes out on, `over` metres past one end and `o` metres beside its middle: a landing of steps, or the `ground`. */
  private out(line: Line, end: number, o: number, over: number, ground: (x: number, z: number) => number): number {
    const { x, z, lx, lz } = line.spot(end);
    const d = end ? over : -over;
    return this.landing(line, end, o) ?? ground(x + lx * o - lz * d, z + lz * o + lx * d);
  }

  /** Height of the landing of steps that a ramp comes out on, or null where it ends on the ground. */
  private landing(line: Line, end: number, o: number): number | null {
    const { x, z, lx, lz } = line.spot(end);
    const d = end ? LIP : -LIP;
    const on = this.treadAt(x + lx * o - lz * d, z + lz * o + lx * d);
    return on && !on.stair.slope ? on.tread[2] : null;
  }

  /** What a ramp rises or falls beside its middle, so that its ends lie flush over their whole width. */
  private meet({ line, slope }: Stair, s: number, o: number, ground: (x: number, z: number) => number): number {
    const end = s < line.length / 2 ? 0 : line.length;
    const near = 1 - Math.abs(s - end) / MEET;
    return slope && near > 0 ? near * (this.out(line, end, o, 0, ground) - read(slope, end)) : 0;
  }

  /** Where a ramp comes out beside the upper end of steps, their side wall stops at its mouth. */
  private open({ line, half }: Stair): void {
    for (const end of [0, line.length]) for (const { line: other, half: wide, cheeks } of this.stairs) {
      const q = line.spot(end);
      const mouth = [half, -half].map((o) => other.near(q.x + q.lx * o, q.z + q.lz * o)).sort((a, b) => a.s - b.s);
      const { s, left, away } = mouth[0]!;
      if (mouth[1]!.s < other.length - 0.01 || Math.abs(Math.abs(left) - away) > 0.01 || away > wide + CHEEK + 0.1) continue;
      const wall = cheeks[left > 0 ? 0 : 1];
      const after = wall.findIndex(([at]) => at >= s);
      if (after > 0) wall.splice(after, Infinity, [s, read(wall, s)]);
    }
  }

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
    for (const stair of this.cells.get(tileKey(Math.floor(x / 8), Math.floor(z / 8))) ?? []) {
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
    if (!on) return 0;
    const { line, half, cheeks, slope } = on.stair;
    // Where a ramp comes out on a landing no wall hides the ground, so it is pressed down from one to the other.
    const mouth = slope ? this.landing(line, line.length, on.left) !== null : on.s > cheeks[on.left > 0 ? 0 : 1].at(-1)![0];
    if (Math.abs(on.left) > half + (mouth && !slope ? CHEEK : 0.12) || on.s < 0.12 || on.s > line.length - (mouth && slope ? 0 : 0.12)) return 0;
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
      const on = Math.min(Math.max(s, 0), line.length);
      const q = line.spot(on);
      const over = s - on;
      return [q.x + q.lx * side - q.lz * over, y, q.z + q.lz * side + q.lx * over];
    };
    /** Ground behind the top step, for every line across. The lip runs out into it, up or down. */
    const across = [-half, -half * 0.33, half * 0.33, half];
    const brim = across.map((side) => {
      const ground = (x: number, z: number) => this.heights.ground(x, z, false);
      const [x, , z] = point(line.length + LIP, side, 0);
      return stair.slope ? this.out(line, line.length, side, LIP, ground) : ground(x, z) + 0.004;
    });
    // The lowest riser goes down to the ground, which may fall away sideways.
    let below = Math.min(bottom, ...across.map((side) => {
      const [x, , z] = point(0, side, 0);
      return this.heights.ground(x, z, false) - 0.04;
    }));
    if (stair.slope) this.roll(stair, shape, across, point);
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
      const high = top + this.meet(stair, line.length, sign * half, this.bare);
      const lip = [[0, high - 0.3], [LIP, brim[sign < 0 ? 0 : 3]! - 0.3], [LIP, brim[sign < 0 ? 0 : 3]!], [0, high]].map(([d, y]) => point(line.length + d!, sign * half, y!));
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
      if (stair.slope) continue; // The rails of a wheelchair ramp are in web/src/dressing, on both sides.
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
  private roll(stair: Stair, shape: Shape, across: number[], point: (s: number, side: number, y: number) => P3): void {
    const { line, half, slope } = stair;
    const { length } = line;
    const ground = (x: number, z: number) => this.heights.ground(x, z, false);
    // At both ends the plate follows the ground closely, or paving would come through it in patches.
    const fine = Array.from({ length: 13 }, (_, i) => -half + (half * i) / 6);
    const rests = line.corners.slice(1, -1);
    const joints = shape.near ? Array.from({ length: Math.floor(length / 3) }, (_, i) => (i + 1) * 3).filter((s) => s < length - 1 && rests.every((c) => Math.abs(c - s) > 1.2)) : [];
    // Metres along, metres below the surface, shade.
    const rows: [number, number, number][] = [
      [-LIP, 0.15, 0.75], [-LIP, 0, 1], [-LIP / 2, 0, 1],
      ...[...slope!.map(([s]) => s), 0.1, 0.25, 0.5, MEET, length - MEET, ...joints.flatMap((s) => [s - 0.007, s - 0.006, s + 0.006, s + 0.007])].sort((a, b) => a - b)
        .map((s): [number, number, number] => [s, 0, joints.some((j) => Math.abs(j - s) < 0.0065) ? 0.45 : 1]),
      [length + LIP / 2, 0, 1], [length + LIP, 0, 1], [length + LIP, 0.15, 0.7],
    ];
    const at = (s: number, o: number, under: number): P3 => {
      const over = Math.max(-s, s - length);
      // The plates at both ends run out 1.5 mm above what lies there. A little way up the paving, not pressed down yet, may rise faster than the ramp.
      const y = over > 0 ? this.out(line, s < 0 ? 0 : length, o, over, ground) + 0.004 - (0.0025 * over) / LIP : read(slope!, s) + this.meet(stair, s, o, ground) + (s > 0.05 && s < 0.3 ? 0.007 : 0.004);
      return point(s, o, y - under);
    };
    const [foot, top] = [rows.findIndex(([s]) => s === MEET), rows.findLastIndex(([s]) => s === length - MEET)];
    for (const [from, to, lanes] of [[0, foot, fine], [foot, top, across], [top, rows.length - 1, fine]] as const) {
      const part = rows.slice(from, to + 1);
      // The long part reaches a little under both others, so that no crack opens between their points.
      if (from && to === top) part.splice(0, 0, [MEET - 0.01, 0.001, 1]), part.push([length - MEET + 0.01, 0.001, 1]);
      shape.use("concrete", "#aaa497").sweep(
        part.map(([s, under]) => lanes.map((o) => at(s, o, under))), part.map(([s, under]) => s + under),
        (r, lane) => [Math.abs((lanes[lane]! + lanes[lane + 1]!) / 2) < half * 0.33 ? 0.35 : 0.1, from + r === 0 ? 0.75 : 0.18, part[r]![2]],
      );
    }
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
    for (const { line, half, treads, bottom, cheeks } of [...this.stairs, ...this.slopes]) {
      line.corners.slice(1).forEach((to, i) => {
        const from = line.corners[i]!;
        const a = line.spot(from);
        const high = treads.find(([, end]) => end >= to - 0.01)?.[2] ?? treads.at(-1)![2];
        for (const side of [1, -1]) {
          const o = side * (half + CHEEK / 2);
          const b = line.spot(Math.max(from, Math.min(to, cheeks[side > 0 ? 0 : 1].at(-1)![0] + 0.05)));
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
