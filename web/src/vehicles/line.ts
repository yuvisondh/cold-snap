export type XZ = readonly [x: number, z: number];

export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Direction of travel, unit length. */
  dx: number;
  dz: number;
  /** Slope across the way, from right to left, where the exact ground is known. */
  tilt?: number;
}

/** Half the distance between left and right wheels, about the same for cars and buses. */
const ASIDE = 0.8;
/** Nothing on wheels leans more than this: a curb or a wall beside the lane is not part of the road. */
const STEEPEST = 0.07;

/** Where heights come from: `rough` answers for any place at once, `exact` only now and then and near the camera. */
export interface Heights {
  rough: (x: number, z: number) => number;
  exact?: (x: number, z: number) => number | null;
}

/** A smooth line on the map with heights, measured in metres from its start. */
export class Line {
  readonly length: number;
  private readonly count: number;
  private readonly x: Float32Array;
  private readonly z: Float32Array;
  readonly y: Float32Array;
  /** Set by `drapeLater`, with a mark for every sample whose exact height is known. */
  private heights: Heights | null = null;
  private exact: Uint8Array | null = null;
  private tilt: Float32Array | null = null;

  /** `points` are joined by a smooth curve that passes through every one of them. */
  constructor(points: readonly XZ[], readonly step = 2, curved = true) {
    const dense = curved ? smooth(points) : points.map(([x, z]) => [x, z] as XZ);
    const at = [0];
    for (let i = 1; i < dense.length; i++) at.push(at[i - 1]! + Math.hypot(dense[i]![0] - dense[i - 1]![0], dense[i]![1] - dense[i - 1]![1]));
    this.count = Math.max(2, Math.round(at.at(-1)! / step) + 1);
    this.step = at.at(-1)! / (this.count - 1);
    this.length = at.at(-1)!;
    this.x = new Float32Array(this.count);
    this.z = new Float32Array(this.count);
    this.y = new Float32Array(this.count);
    for (let i = 0, k = 1; i < this.count; i++) {
      const s = i * this.step;
      while (k < dense.length - 1 && at[k]! < s) k++;
      const t = Math.min(Math.max((s - at[k - 1]!) / (at[k]! - at[k - 1]! || 1), 0), 1);
      this.x[i] = dense[k - 1]![0] + (dense[k]![0] - dense[k - 1]![0]) * t;
      this.z[i] = dense[k - 1]![1] + (dense[k]![1] - dense[k - 1]![1]) * t;
    }
  }

  /** Sets the height at every sample from the ground, averaged over `radius` metres so wheels do not bounce. */
  drape(heightAt: (x: number, z: number) => number, radius: number, lift: number): this {
    const raw = Float32Array.from({ length: this.count }, (_, i) => heightAt(this.x[i]!, this.z[i]!));
    const reach = Math.round(radius / this.step);
    for (let i = 0; i < this.count; i++) {
      let sum = 0;
      let weight = 0;
      for (let k = -reach; k <= reach; k++) {
        const w = 1 - Math.abs(k) / (reach + 1);
        sum += raw[Math.min(Math.max(i + k, 0), this.count - 1)]! * w;
        weight += w;
      }
      this.y[i] = sum / weight + lift;
    }
    return this;
  }

  /** Like `drape` over the nearest samples, but looks each height up only when something drives there. */
  drapeLater(heights: Heights): this {
    this.y.fill(NaN);
    this.heights = heights;
    this.exact = new Uint8Array(this.count);
    this.tilt = new Float32Array(this.count);
    return this;
  }

  /** Makes sure that a sample has a height, and the exact one if that is known by now. */
  private look(i: number): void {
    if (this.exact![i]) return;
    const { rough, exact } = this.heights!;
    const y = exact ? this.around(i, exact) : null;
    const tilt = y === null ? null : this.across(i, exact!);
    if (y !== null && tilt !== null) {
      this.y[i] = y;
      this.tilt![i] = tilt;
      this.exact![i] = 1;
    } else if (Number.isNaN(this.y[i]!)) this.y[i] = this.around(i, rough)!;
  }

  /** Height at a sample and its neighbours, averaged, or null as soon as one is not known. */
  private around(i: number, heightAt: (x: number, z: number) => number | null): number | null {
    const [a, b] = [Math.max(i - 1, 0), Math.min(i + 1, this.count - 1)];
    const here = heightAt(this.x[i]!, this.z[i]!);
    if (here === null) return null;
    const before = heightAt(this.x[a]!, this.z[a]!);
    if (before === null) return null;
    const after = heightAt(this.x[b]!, this.z[b]!);
    return after === null ? null : (here * 2 + before + after) / 4;
  }

  /** Slope of the ground from the right wheels to the left ones at a sample, or null when not known. */
  private across(i: number, heightAt: (x: number, z: number) => number | null): number | null {
    const [a, b] = [Math.max(i - 1, 0), Math.min(i + 1, this.count - 1)];
    const dx = this.x[b]! - this.x[a]!;
    const dz = this.z[b]! - this.z[a]!;
    const k = ASIDE / (Math.sqrt(dx * dx + dz * dz) || 1);
    const left = heightAt(this.x[i]! + dz * k, this.z[i]! - dx * k);
    if (left === null) return null;
    const right = heightAt(this.x[i]! - dz * k, this.z[i]! + dx * k);
    return right === null ? null : Math.min(Math.max((left - right) / (2 * ASIDE), -STEEPEST), STEEPEST);
  }

  /** Position at `s` metres. Beyond either end the line goes straight on. */
  at(s: number, out: Pose = { x: 0, y: 0, z: 0, dx: 0, dz: 1 }): Pose {
    const f = s / this.step;
    const i = Math.min(Math.max(Math.floor(f), 0), this.count - 2) | 0;
    if (this.heights) {
      this.look(i);
      this.look(i + 1);
    }
    const t = Math.min(Math.max(f - i, 0), 1);
    out.y = this.y[i]! + (this.y[i + 1]! - this.y[i]!) * t;
    out.tilt = this.tilt ? this.tilt[i]! + (this.tilt[i + 1]! - this.tilt[i]!) * t : 0;
    return this.on(s, out);
  }

  /** Like `at`, but leaves the height alone, which costs far less. For everything that only needs the map. */
  on(s: number, out: Pose): Pose {
    const f = s / this.step;
    const i = Math.min(Math.max(Math.floor(f), 0), this.count - 2) | 0;
    const t = f - i;
    const dx = this.x[i + 1]! - this.x[i]!;
    const dz = this.z[i + 1]! - this.z[i]!;
    const length = Math.sqrt(dx * dx + dz * dz) || 1;
    out.x = this.x[i]! + dx * t;
    out.z = this.z[i]! + dz * t;
    out.dx = dx / length;
    out.dz = dz / length;
    return out;
  }

  /** Metres along the line nearest to a point, and how far away the point is. */
  nearest(x: number, z: number, from = 0, to = this.length): { s: number; distance: number } {
    let best = Infinity;
    let s = 0;
    const first = Math.max(0, Math.floor(from / this.step));
    const last = Math.min(this.count - 2, Math.ceil(to / this.step));
    for (let i = first; i <= last; i++) {
      const dx = this.x[i + 1]! - this.x[i]!;
      const dz = this.z[i + 1]! - this.z[i]!;
      const t = Math.min(Math.max(((x - this.x[i]!) * dx + (z - this.z[i]!) * dz) / (dx * dx + dz * dz || 1), 0), 1);
      const d = (this.x[i]! + dx * t - x) ** 2 + (this.z[i]! + dz * t - z) ** 2;
      if (d < best) {
        best = d;
        s = (i + t) * this.step;
      }
    }
    return { s, distance: Math.sqrt(best) };
  }
}

/** Points about 1.5 m apart on a centripetal Catmull-Rom curve, which never loops or overshoots. */
function smooth(points: readonly XZ[]): XZ[] {
  const p = points.filter((q, i) => i === 0 || Math.hypot(q[0] - points[i - 1]![0], q[1] - points[i - 1]![1]) > 0.05);
  if (p.length < 3) return p;
  const before: XZ = [2 * p[0]![0] - p[1]![0], 2 * p[0]![1] - p[1]![1]];
  const after: XZ = [2 * p.at(-1)![0] - p.at(-2)![0], 2 * p.at(-1)![1] - p.at(-2)![1]];
  const all = [before, ...p, after];
  const out: XZ[] = [p[0]!];
  const knot = (a: XZ, b: XZ) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-3;
  for (let i = 1; i < all.length - 2; i++) {
    const [a, b, c, d] = [all[i - 1]!, all[i]!, all[i + 1]!, all[i + 2]!];
    const [t1, t2, t3] = [knot(a, b), knot(b, c), knot(c, d)];
    const steps = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 1.5));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const at = (axis: 0 | 1) => {
        const m1 = t2 * ((b[axis] - a[axis]) / t1 - (c[axis] - a[axis]) / (t1 + t2) + (c[axis] - b[axis]) / t2);
        const m2 = t2 * ((c[axis] - b[axis]) / t2 - (d[axis] - b[axis]) / (t2 + t3) + (d[axis] - c[axis]) / t3);
        return (2 * t ** 3 - 3 * t ** 2 + 1) * b[axis] + (t ** 3 - 2 * t ** 2 + t) * m1 + (3 * t ** 2 - 2 * t ** 3) * c[axis] + (t ** 3 - t ** 2) * m2;
      };
      out.push([at(0), at(1)]);
    }
  }
  return out;
}

/** Joins pieces that share an end point, in travel order. */
export function chain(pieces: readonly (readonly XZ[])[]): XZ[] {
  const key = (p: XZ) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  const ends = new Set(pieces.map((piece) => key(piece.at(-1)!)));
  let next = pieces.find((piece) => !ends.has(key(piece[0]!)));
  const out: XZ[] = [];
  while (next) {
    out.push(...(out.length ? next.slice(1) : next));
    const end = key(next.at(-1)!);
    next = pieces.find((piece) => key(piece[0]!) === end);
  }
  return out;
}

/** Compass degrees, clockwise from north, for a direction on the map. */
export const compass = (dx: number, dz: number) => ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
