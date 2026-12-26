import { Spot, type Builder, type Surface, type UV, type V3, type XZ } from "./build";
import { contains, type Door, type Piece } from "./plan";
import type { Block } from "./solids";

/** Building measures: metres along and across from the building's own corner. */
export interface Frame { to(p: V3): UV; back(u: number, v: number): XZ }

const PAD: Surface = ["fabric", 0x2456a4];
const BOARD: Surface = ["plastic", 0xf1f2f0];
const ICE: Surface = ["ice", 0xe9f1f5];
const LATTICE: Surface = ["concrete", 0xb9b3a7];
const DUCT: Surface = ["paint", 0x6b3fa0];
/** Metres between crossings of the roof beams. */
const CROSSING = 6;

/** The speed skating hall: a white oval with blue pads around it, two hockey rinks inside, a lattice of beams and one purple air duct. */
export class Rink {
  private readonly middle: UV;
  private readonly half: UV;
  /** Corners of the ice, the pads around it, and the boards of both rinks. */
  private readonly oval: UV[];
  private readonly walls: { from: UV; to: UV; tall: number; surface: Surface }[] = [];

  constructor(private readonly hall: Piece, private readonly frame: Frame, doors: Door[]) {
    const corners: UV[] = [];
    const ring = hall.rings[0]!;
    for (let i = 0; i < ring.length; i += 2) corners.push(frame.to([ring[i]!, 0, ring[i + 1]!]));
    const [us, vs] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
    this.middle = [(u0 + u1) / 2, (v0 + v1) / 2];
    this.half = [(u1 - u0) / 2, (v1 - v0) / 2];
    // Long side first, whatever way the building's grid runs.
    const [a, b] = [this.half[0] - 5, this.half[1] - 5];
    this.oval = this.round(0, 0, a, b, Math.min(a, b) - 1, 10);

    // One way through the pads, where the doors are closest.
    const near = (p: UV, q: UV) => {
      const [x, z] = frame.back((p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
      return Math.min(...doors.filter((d) => d.place === hall.place).map((d) => Math.hypot(d.x - x, d.z - z)));
    };
    const fence = (loop: UV[], tall: number, surface: Surface) => {
      const parts = loop.flatMap((p, i) => {
        const q = loop[(i + 1) % loop.length]!;
        const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2.4));
        return Array.from({ length: n }, (_, k): [UV, UV] => [
          [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n],
          [p[0] + ((q[0] - p[0]) * (k + 1)) / n, p[1] + ((q[1] - p[1]) * (k + 1)) / n],
        ]);
      });
      const gate = parts.reduce((best, part) => (near(...part) < near(...best) ? part : best));
      for (const part of parts) if (part !== gate) this.walls.push({ from: part[0], to: part[1], tall, surface });
    };
    fence(this.oval, 1, PAD);
    const along = a > b;
    for (const side of [-1, 1]) {
      const [long, short] = [Math.max(a, b), Math.min(a, b)];
      const shift = side * (long - short * 0.35) * 0.45;
      const [p, q] = [(long - short * 0.35) * 0.42, short - 9];
      fence(along ? this.round(shift, 0, p, q, 6, 4) : this.round(0, shift, q, p, 6, 4), 1.1, BOARD);
    }
  }

  /** A rectangle with round corners around a point near the middle of the hall. */
  private round(u: number, v: number, a: number, b: number, r: number, steps: number): UV[] {
    return ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const).flatMap(([s, t], corner) =>
      Array.from({ length: steps + 1 }, (_, k): UV => {
        const angle = ((corner + k / steps) * Math.PI) / 2;
        return [this.middle[0] + u + s * (a - r) + Math.cos(angle) * r, this.middle[1] + v + t * (b - r) + Math.sin(angle) * r];
      }));
  }

  /** Height of the vault: lower at the long walls. */
  roof(x: number, z: number): number {
    const [u, v] = this.frame.to([x, 0, z]);
    const across = this.half[0] < this.half[1] ? (u - this.middle[0]) / this.half[0] : (v - this.middle[1]) / this.half[1];
    return this.hall.y! + this.hall.h - 5 * Math.min(across * across, 1);
  }

  private spot(p: UV, q: UV, up = 0): Spot {
    const [a, b] = [this.frame.back(...p), this.frame.back(...q)];
    const m = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return new Spot(a[0], this.hall.y! + up, a[1], (b[0] - a[0]) / m, (b[1] - a[1]) / m);
  }

  *blocks(): Generator<Block> {
    for (const { from, to, tall } of this.walls) {
      const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
      yield { ...this.spot(from, to).moved(long / 2), wide: long, deep: 0.3, tall };
    }
  }

  draw(build: Builder, within: (x: number, z: number) => boolean): void {
    const y = this.hall.y!;
    const here = (p: UV, q: UV) => within(...this.frame.back((p[0] + q[0]) / 2, (p[1] + q[1]) / 2));
    const flat = (surface: Surface, loop: UV[], up: number) => face(build, surface, loop.map((p): V3 => {
      const [x, z] = this.frame.back(...p);
      return [x, y + up, z];
    }), [0, 1, 0]);

    // The ice, in squares of four metres.
    const [us, vs] = [this.oval.map((p) => p[0]), this.oval.map((p) => p[1])];
    for (let u = Math.min(...us); u < Math.max(...us); u += 4) {
      for (let v = Math.min(...vs); v < Math.max(...vs); v += 4) {
        if (!here([u, v], [u + 4, v + 4])) continue;
        flat(ICE, cut(cut(cut(cut(this.oval, 0, 1, u), 0, -1, -u - 4), 1, 1, v), 1, -1, -v - 4), 0.02);
      }
    }
    // Lanes, painted under the ice.
    for (const [inside, colour] of [[4, 0xc23a34], [8, 0x3c6fc0]] as const) {
      const [a, b] = [this.half[0] - 5 - inside, this.half[1] - 5 - inside];
      const [outer, inner] = [0, 0.09].map((w) => this.round(0, 0, a - w, b - w, Math.min(a, b) - 1 - w, 10)) as [UV[], UV[]];
      outer.forEach((p, i) => {
        const j = (i + 1) % outer.length;
        const n = Math.max(1, Math.round(Math.hypot(outer[j]![0] - p[0], outer[j]![1] - p[1]) / 8));
        const at = (loop: UV[], t: number): UV => [loop[i]![0] + (loop[j]![0] - loop[i]![0]) * t, loop[i]![1] + (loop[j]![1] - loop[i]![1]) * t];
        for (let k = 0; k < n; k++) {
          const quad = [at(outer, k / n), at(outer, (k + 1) / n), at(inner, (k + 1) / n), at(inner, k / n)];
          if (here(quad[0]!, quad[2]!)) flat(["paint", colour], quad, 0.024);
        }
      });
    }

    for (const { from, to, tall, surface } of this.walls) {
      if (!here(from, to)) continue;
      const s = this.spot(from, to);
      const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const deep = surface === PAD ? 0.22 : 0.05;
      s.box(build, surface, surface === PAD ? 0.02 : 0, surface === PAD ? long - 0.02 : long, 0.02, tall, -deep, deep, "fklrt");
      if (surface === BOARD) s.box(build, ["plastic", 0xe3b62b], 0, long, 0.02, 0.22, -deep - 0.005, deep + 0.005, "fk");
    }

    // Beams cross each other under the vault, as the concrete lattice of the real hall does.
    const [nu, nv] = this.half.map((h) => Math.floor(h / CROSSING)) as [number, number];
    for (let a = -nu; a < nu; a++) {
      for (let b = -nv; b <= nv; b++) {
        if ((a + b) % 2) continue;
        for (const way of [-1, 1]) {
          if (Math.abs(b + way) > nv) continue;
          const [p, q] = [[a, b], [a + 1, b + way]].map(([i, k]): V3 => {
            const [x, z] = this.frame.back(this.middle[0] + i! * CROSSING, this.middle[1] + k! * CROSSING);
            return [x, this.roof(x, z), z];
          }) as [V3, V3];
          const [x, z] = [(p[0] + q[0]) / 2, (p[2] + q[2]) / 2];
          if (within(x, z) && contains(this.hall.rings, x, z)) beam(build, LATTICE, p, q, 0.24, 0.75);
        }
      }
    }

    // The air duct runs all around over the track.
    const [a, b] = [this.half[0] - 3, this.half[1] - 3];
    const duct = this.round(0, 0, a, b, Math.min(a, b) - 2, 8);
    duct.forEach((p, i) => {
      const q = duct[(i + 1) % duct.length]!;
      const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8));
      for (let k = 0; k < n; k++) {
        const [from, to] = [k / n, (k + 1) / n].map((t): UV => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]) as [UV, UV];
        if (!here(from, to)) continue;
        const s = this.spot(from, to, 6.2);
        const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const rim = (u: number, side: number): V3 => s.at(u, Math.sin((side * Math.PI) / 4) * 0.55, Math.cos((side * Math.PI) / 4) * 0.55);
        for (let side = 0; side < 8; side++) build.polygon(DUCT, [rim(0, side), rim(long, side), rim(long, side + 1), rim(0, side + 1)], (c) => [c[0] + c[2], c[1]]);
      }
    });
  }
}

/** Keeps the part of a convex area where coordinate `axis` times `sign` is at least `least`. */
function cut(area: UV[], axis: 0 | 1, sign: number, least: number): UV[] {
  return area.flatMap((p, i) => {
    const q = area[(i + 1) % area.length]!;
    const [d, e] = [p[axis] * sign - least, q[axis] * sign - least];
    const out: UV[] = d >= 0 ? [p] : [];
    if (d < 0 !== e < 0) out.push([p[0] + ((q[0] - p[0]) * d) / (d - e), p[1] + ((q[1] - p[1]) * d) / (d - e)]);
    return out;
  });
}

/** A flat area seen from the side that `toward` points to. */
function face(build: Builder, surface: Surface, points: V3[], toward: V3): void {
  if (points.length < 3) return;
  const [n, m] = [[0, 0, 0], points.length];
  for (let i = 0; i < m; i++) {
    const [p, q] = [points[i]!, points[(i + 1) % m]!];
    n[0]! += (p[1] - q[1]) * (p[2] + q[2]);
    n[1]! += (p[2] - q[2]) * (p[0] + q[0]);
    n[2]! += (p[0] - q[0]) * (p[1] + q[1]);
  }
  const front = n[0]! * toward[0] + n[1]! * toward[1] + n[2]! * toward[2] > 0;
  build.polygon(surface, front ? points : points.toReversed(), (p) => (Math.abs(toward[1]) > 0.7 ? [p[0], p[2]] : [p[0] + p[2], p[1]]));
}

/** A beam that hangs `deep` under the line from p to q. */
function beam(build: Builder, surface: Surface, p: V3, q: V3, half: number, deep: number): void {
  const m = Math.hypot(q[0] - p[0], q[2] - p[2]);
  const [sx, sz] = [(-(q[2] - p[2]) / m) * half, ((q[0] - p[0]) / m) * half];
  const at = (c: V3, side: number, down: number): V3 => [c[0] + sx * side, c[1] - down, c[2] + sz * side];
  face(build, surface, [at(p, -1, deep), at(q, -1, deep), at(q, 1, deep), at(p, 1, deep)], [0, -1, 0]);
  for (const side of [-1, 1]) face(build, surface, [at(p, side, 0), at(q, side, 0), at(q, side, deep), at(p, side, deep)], [sx * side, 0, sz * side]);
}
