/** A line on the ground that can be walked along by distance. */
export class Line {
  readonly length: number;
  private readonly at: number[] = [0];
  readonly closed: boolean;

  /** `points` is x, z, x, z, ... */
  constructor(private readonly points: number[]) {
    const p = points;
    for (let i = 2; i < p.length; i += 2) this.at.push(this.at.at(-1)! + Math.hypot(p[i]! - p[i - 2]!, p[i + 1]! - p[i - 1]!));
    this.length = this.at.at(-1)!;
    this.closed = p.length > 6 && Math.hypot(p[0]! - p.at(-2)!, p[1]! - p.at(-1)!) < 0.02;
  }

  /** Distances of the corners, start and end included. */
  get corners(): readonly number[] {
    return this.at;
  }

  /** Distances no more than `step` apart, every corner included. */
  stops(step: number): number[] {
    const out: number[] = [0];
    for (let i = 1; i < this.at.length; i++) {
      const [from, to] = [this.at[i - 1]!, this.at[i]!];
      const n = Math.max(Math.ceil((to - from) / step), 1);
      if (to - from > 0.005) for (let k = 1; k <= n; k++) out.push(from + ((to - from) * k) / n);
    }
    return out;
  }

  /** Point at a distance, and the direction to the left there, lengthened at corners so that offsets keep their width. */
  spot(s: number): { x: number; z: number; lx: number; lz: number } {
    const { points: p, at } = this;
    let i = 1;
    while (i < at.length - 1 && at[i]! < s - 1e-6) i++;
    const t = (s - at[i - 1]!) / (at[i]! - at[i - 1]! || 1);
    const x = p[i * 2 - 2]! + (p[i * 2]! - p[i * 2 - 2]!) * t;
    const z = p[i * 2 - 1]! + (p[i * 2 + 1]! - p[i * 2 - 1]!) * t;
    let [lx, lz] = this.left(i);
    const last = at.length - 1;
    const other = s >= at[i]! - 1e-6 ? (i < last ? i + 1 : this.closed ? 1 : i) : s <= 1e-6 && this.closed ? last : i;
    if (other !== i) {
      const [ox, oz] = this.left(other);
      const [mx, mz] = [lx + ox, lz + oz];
      const l = Math.hypot(mx, mz) || 1;
      const stretch = Math.min(1 / Math.max((mx * lx + mz * lz) / l, 0.5), 1.6);
      [lx, lz] = [(mx / l) * stretch, (mz / l) * stretch];
    }
    return { x, z, lx, lz };
  }

  private left(i: number): [number, number] {
    const p = this.points;
    const [dx, dz] = [p[i * 2]! - p[i * 2 - 2]!, p[i * 2 + 1]! - p[i * 2 - 1]!];
    const l = Math.hypot(dx, dz) || 1;
    return [dz / l, -dx / l];
  }

  /** Nearest place on the line: distance along it and how far to the left. */
  near(x: number, z: number): { s: number; left: number; away: number } {
    const { points: p, at } = this;
    let best = { s: 0, left: 0, away: Infinity };
    for (let i = 1; i < at.length; i++) {
      const [ax, az] = [p[i * 2 - 2]!, p[i * 2 - 1]!];
      const [dx, dz] = [p[i * 2]! - ax, p[i * 2 + 1]! - az];
      const l = at[i]! - at[i - 1]!;
      if (l < 0.001) continue;
      const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (l * l), 0), 1);
      const [ex, ez] = [x - ax - dx * t, z - az - dz * t];
      const away = Math.hypot(ex, ez);
      if (away < best.away) best = { s: at[i - 1]! + t * l, left: (ex * dz - ez * dx) / l, away };
    }
    return best;
  }
}
