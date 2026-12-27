import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from "three/webgpu";

export type V3 = [x: number, y: number, z: number];

/** What a face looks like. `tint` is written as sRGB hex and stored linear. */
export interface Look {
  tint: number;
  rough: number;
  metal: number;
  /** Lamp group (0 headlights, 1 brake, 2 interior, 3 signs) and strength 0 to 1. */
  lamp?: [group: number, strength: number];
  /** 1 where the vehicle's own paint colour replaces the tint. */
  paint?: number;
  /** 0 in deep corners, 1 under open sky. */
  open?: number;
  dirt?: number;
  /** How far this face slides when doors open: on the right and on the left side of the vehicle. Number plates use it too. */
  slide?: [right: number, left: number];
}

/** `open` of everything inside a vehicle: the most that still keeps snow and rain off. */
export const INDOORS = 0.2;

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const byte = (v: number) => Math.round(Math.min(Math.max(v, 0), 1) * 255);

/** Collects faces and turns them into one geometry, in the attribute layout of the "tinted" and "vehicle" looks. */
export class Builder {
  private position: number[] = [];
  private normal: number[] = [];
  private looks: Look[] = [];
  private index: number[] = [];
  private seen = new Map<string, number>();
  private readonly matrix = new Matrix4();
  private readonly p = new Vector3();
  private readonly n = new Vector3();

  get triangles(): number {
    return this.index.length / 3;
  }

  /** A second builder that goes on from here. */
  copy(): Builder {
    const other = new Builder();
    [other.position, other.normal, other.looks, other.index, other.seen] = [this.position.slice(), this.normal.slice(), this.looks.slice(), this.index.slice(), new Map(this.seen)];
    return other;
  }

  /** Everything added inside `add` is moved by the matrix. */
  within(matrix: Matrix4, add: () => void): void {
    const before = this.matrix.clone();
    this.matrix.multiply(matrix);
    add();
    this.matrix.copy(before);
  }

  private vertex(position: V3, normal: V3, look: Look): number {
    this.p.set(...position).applyMatrix4(this.matrix);
    this.n.set(...normal).transformDirection(this.matrix);
    const { p, n } = this;
    const key = `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)},${Math.round(n.x * 100)},${Math.round(n.y * 100)},${Math.round(n.z * 100)},${lookKey(look)}`;
    const known = this.seen.get(key);
    if (known !== undefined) return known;
    const i = this.looks.length;
    this.position.push(p.x, p.y, p.z);
    this.normal.push(n.x, n.y, n.z);
    this.looks.push(look);
    this.seen.set(key, i);
    return i;
  }

  /**
   * A gently bent pane: at(0, 0) is its lower left corner seen from outside, columns run right and rows up. `clean` gives how far
   * a point lies outside what the wipers sweep, in metres; the look's `dirt` carries it, 0.5 on the edge and 1 where no wiper comes.
   */
  screen(columns: number, rows: number, at: (u: number, v: number) => V3, look: Look, clean: (p: V3) => number): void {
    const shades = Array.from({ length: 9 }, (_, i): Look => ({ ...look, dirt: i / 8 }));
    const points = Array.from({ length: (columns + 1) * (rows + 1) }, (_, i) => at((i % (columns + 1)) / columns, Math.floor(i / (columns + 1)) / rows));
    const shade = points.map((p) => shades[Math.round(Math.min(Math.max(0.5 + clean(p) * 2, 0), 1) * 8)]!);
    const point = (k: number, j: number) => points[Math.min(Math.max(j, 0), rows) * (columns + 1) + Math.min(Math.max(k, 0), columns)]!;
    const normals = points.map((_, i) => {
      const [k, j] = [i % (columns + 1), Math.floor(i / (columns + 1))];
      const [l, r, d, u] = [point(k - 1, j), point(k + 1, j), point(k, j - 1), point(k, j + 1)];
      return faceNormal([0, 0, 0], [r[0] - l[0], r[1] - l[1], r[2] - l[2]], [u[0] - d[0], u[1] - d[1], u[2] - d[2]])!;
    });
    const corner = (i: number) => this.vertex(points[i]!, normals[i]!, shade[i]!);
    for (let j = 0; j < rows; j++) for (let k = 0; k < columns; k++) {
      const [a, b, c, d] = [0, 1, columns + 2, columns + 1].map((n) => corner(j * (columns + 1) + k + n)) as [number, number, number, number];
      this.index.push(a, b, c, a, c, d);
    }
  }

  triangle(a: V3, b: V3, c: V3, look: Look, normals?: [V3, V3, V3]): void {
    const flat = faceNormal(a, b, c);
    if (!flat) return;
    const [na, nb, nc] = normals ?? [flat, flat, flat];
    this.index.push(this.vertex(a, na, look), this.vertex(b, nb, look), this.vertex(c, nc, look));
  }

  /** Corners anticlockwise when seen from the front. */
  quad(a: V3, b: V3, c: V3, d: V3, look: Look, normals?: [V3, V3, V3, V3]): void {
    this.triangle(a, b, c, look, normals && [normals[0], normals[1], normals[2]]);
    this.triangle(a, c, d, look, normals && [normals[0], normals[2], normals[3]]);
  }

  /** `skip` leaves out faces by letter: x X y Y z Z for the low and high side of each axis. */
  box([x0, y0, z0]: V3, [x1, y1, z1]: V3, look: Look, skip = ""): void {
    const has = (side: string) => !skip.includes(side);
    if (has("x")) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], look);
    if (has("X")) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], look);
    if (has("y")) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], look);
    if (has("Y")) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], look);
    if (has("z")) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], look);
    if (has("Z")) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], look);
  }

  /** Round bar between two points. The ends are closed only when `caps` is set. */
  tube(from: V3, to: V3, radius: number, sides: number, look: Look, caps = false, radiusTo = radius): void {
    const axis = new Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]).normalize();
    const side = Math.abs(axis.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const u = side.clone().cross(axis).normalize();
    const w = axis.clone().cross(u);
    const ring = (centre: V3, r: number, k: number): [V3, V3] => {
      const t = (k / sides) * Math.PI * 2;
      const d: V3 = [u.x * Math.cos(t) + w.x * Math.sin(t), u.y * Math.cos(t) + w.y * Math.sin(t), u.z * Math.cos(t) + w.z * Math.sin(t)];
      return [[centre[0] + d[0] * r, centre[1] + d[1] * r, centre[2] + d[2] * r], d];
    };
    for (let k = 0; k < sides; k++) {
      const [a, na] = ring(from, radius, k);
      const [b, nb] = ring(from, radius, k + 1);
      const [c, nc] = ring(to, radiusTo, k + 1);
      const [d, nd] = ring(to, radiusTo, k);
      this.quad(a, b, c, d, look, [na, nb, nc, nd]);
      if (caps) {
        this.triangle(from, b, a, look);
        this.triangle(to, d, c, look);
      }
    }
  }

  /**
   * A curved sheet of cells between grid points. Neighbouring faces that bend less than about 40 degrees (`crease` is
   * the cosine) are shaded as one smooth surface. `look` returns null for openings. `mirror` adds the other side (x to -x).
   */
  sheet(columns: number, rows: number, at: (k: number, j: number) => V3, look: (k: number, j: number, mirrored: boolean) => Look | null, mirror = false, crease = 0.76): void {
    const points = Array.from({ length: columns * rows }, (_, i) => at(i % columns, Math.floor(i / columns)));
    const point = (k: number, j: number) => points[j * columns + k]!;
    /** Both triangles of a cell that is twisted by more than about 18 degrees. */
    const twisted = new Map<V3, [V3, V3]>();
    const normals = Array.from({ length: (columns - 1) * (rows - 1) }, (_, i) => {
      const k = i % (columns - 1);
      const j = Math.floor(i / (columns - 1));
      const [a, b, c, d] = [point(k, j), point(k + 1, j), point(k + 1, j + 1), point(k, j + 1)];
      const [lower, upper] = [faceNormal(a, b, c), faceNormal(a, c, d)];
      if (!lower || !upper || lower[0] * upper[0] + lower[1] * upper[1] + lower[2] * upper[2] > 0.95) return upper ?? lower ?? ([0, 1, 0] as V3);
      const middle = faceNormal([0, 0, 0], [c[0] - a[0], c[1] - a[1], c[2] - a[2]], [d[0] - b[0], d[1] - b[1], d[2] - b[2]]) ?? upper;
      twisted.set(middle, [lower, upper]);
      return middle;
    });
    const face = (k: number, j: number) => (k < 0 || j < 0 || k >= columns - 1 || j >= rows - 1 ? undefined : normals[j * (columns - 1) + k]);
    const smooth = (own: V3, k: number, j: number, cell = own): V3 => {
      const sum: V3 = [0, 0, 0];
      for (const other of [face(k - 1, j - 1), face(k, j - 1), face(k - 1, j), face(k, j)]) {
        const n = other === cell ? own : other;
        if (n && n[0] * own[0] + n[1] * own[1] + n[2] * own[2] > crease) for (const i of [0, 1, 2]) sum[i]! += n[i]!;
      }
      // On the centre line the mirrored half joins in: the sideways parts cancel out.
      if (mirror && point(k, j)[0] === 0 && 1 - 2 * own[0] * own[0] > crease) sum[0] = 0;
      const length = Math.hypot(...sum) || 1;
      return [sum[0] / length, sum[1] / length, sum[2] / length];
    };
    const flip = ([x, y, z]: V3): V3 => [-x, y, z];
    for (let j = 0; j < rows - 1; j++) {
      for (let k = 0; k < columns - 1; k++) {
        const own = face(k, j)!;
        const corners = [[k, j], [k + 1, j], [k + 1, j + 1], [k, j + 1]] as const;
        const [a, b, c, d] = corners.map(([q, r]) => point(q, r)) as [V3, V3, V3, V3];
        const right = look(k, j, false);
        const left = mirror && look(k, j, true);
        const halves = twisted.get(own);
        if (halves) {
          // One direction for both would light the half that is in sight like the half that turns away.
          for (const [half, order] of [[halves[0], [0, 1, 2]], [halves[1], [0, 2, 3]]] as const) {
            const [p, q, r] = order.map((i) => [a, b, c, d][i]!) as [V3, V3, V3];
            const [np, nq, nr] = order.map((i) => smooth(half, ...corners[i]!, own)) as [V3, V3, V3];
            if (right) this.triangle(p, q, r, right, [np, nq, nr]);
            if (left) this.triangle(flip(q), flip(p), flip(r), left, [flip(nq), flip(np), flip(nr)]);
          }
          continue;
        }
        const [na, nb, nc, nd] = corners.map(([q, r]) => smooth(own, q, r)) as [V3, V3, V3, V3];
        if (right) this.quad(a, b, c, d, right, [na, nb, nc, nd]);
        if (left) this.quad(flip(b), flip(a), flip(d), flip(c), left, [flip(nb), flip(na), flip(nd), flip(nc)]);
      }
    }
  }

  /** A round lamp on a curved front: `at` gives the point of the front at a distance sideways and up from the lamp's middle. */
  disc(at: (dx: number, dy: number) => V3, radius: number, look: Look): void {
    const rim = (i: number) => at(Math.cos((i / 12) * Math.PI * 2) * radius, Math.sin((i / 12) * Math.PI * 2) * radius);
    const flat = faceNormal(rim(0), rim(4), rim(8))!;
    for (let i = 1; i < 11; i++) this.triangle(rim(0), rim(i), rim(i + 1), look, [flat, flat, flat]);
  }

  /** A wiper at rest along the foot of a windscreen: an arm, and the blade on its outer half. `at` gives a point on the pane. */
  wiper(w: Wiper, at: (x: number, up: number) => V3, arm: Look, blade: Look): void {
    const on = (out: number, lift: number): V3 => {
      const [x, y, z] = at(w.x + out, w.up + out * 0.06);
      return [x, y, z + lift];
    };
    this.tube(on(0, 0.03), on(w.reach * 0.6, 0.055), 0.013, 5, arm);
    this.tube(on(w.reach * 0.22, 0.025), on(w.reach, 0.025), 0.011, 4, blade);
  }

  geometry(): BufferGeometry {
    const count = this.looks.length;
    const normal = new Int8Array(count * 4);
    const tint = new Uint8Array(count * 4);
    const finish = new Uint8Array(count * 4);
    const glow = new Uint8Array(count * 4);
    const slide = new Int8Array(count * 4);
    const bytes = new Map<Look, { tint: number[]; finish: number[] }>();
    this.looks.forEach((look, i) => {
      let made = bytes.get(look);
      if (!made) bytes.set(look, (made = {
        tint: [...[16, 8, 0].map((shift) => byte(linear(((look.tint >> shift) & 255) / 255))), byte(look.paint ?? 0)],
        finish: [byte(look.rough), byte(look.metal), byte(look.open ?? 1), byte(look.dirt ?? 0)],
      }));
      for (let axis = 0; axis < 3; axis++) normal[i * 4 + axis] = Math.round(this.normal[i * 3 + axis]! * 127);
      tint.set(made.tint, i * 4);
      finish.set(made.finish, i * 4);
      if (look.lamp) glow[i * 4 + look.lamp[0]] = byte(look.lamp[1]);
      if (look.slide) slide.set(look.slide.map((v) => v * 127), i * 4);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute("normal", new BufferAttribute(normal, 4, true));
    geometry.setAttribute("tint", new BufferAttribute(tint, 4, true));
    geometry.setAttribute("finish", new BufferAttribute(finish, 4, true));
    geometry.setAttribute("glow", new BufferAttribute(glow, 4, true));
    if (this.looks.some((look) => look.slide)) geometry.setAttribute("slide", new BufferAttribute(slide, 4, true));
    geometry.setIndex(count > 65535 ? new BufferAttribute(new Uint32Array(this.index), 1) : new BufferAttribute(new Uint16Array(this.index), 1));
    return geometry;
  }

  /** Same faces for looks that take their colour from the material name: UVs in metres and wear in vertex colour. */
  surfaceGeometry(): BufferGeometry {
    const geometry = this.geometry();
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const uv = new Float32Array(position.count * 2);
    const colour = new Uint8Array(position.count * 4);
    for (let i = 0; i < position.count; i++) {
      const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
      const [nx, ny, nz] = [normal.getX(i), normal.getY(i), normal.getZ(i)];
      const across = Math.hypot(nx, nz) || 1;
      if (Math.abs(ny) > 0.6) uv.set([x, z], i * 2);
      else uv.set([(x * nz - z * nx) / across, y], i * 2);
      const look = this.looks[i]!;
      colour.set([byte(look.open ?? 1), 0, byte(look.dirt ?? 0), byte(((x * 13.7 + z * 7.3) % 1 + 1) % 1)], i * 4);
    }
    for (const name of ["tint", "finish", "glow", "slide"]) geometry.deleteAttribute(name);
    geometry.setAttribute("uv", new BufferAttribute(uv, 2));
    geometry.setAttribute("color", new BufferAttribute(colour, 4, true));
    return geometry;
  }
}

/** A wiper on a pane: its pivot, `x` to the right and `up` the pane, how far it reaches, and the angle it swings to from lying flat. */
export interface Wiper { x: number; up: number; reach: number; swing: number }

/** Metres from a point on the pane to the nearest place a wiper sweeps, negative inside. */
export function unswept(wipers: Wiper[], x: number, up: number): number {
  return Math.min(...wipers.map((w) => {
    const [dx, dy] = [x - w.x, up - w.up];
    const r = Math.hypot(dx, dy);
    return Math.max(r - w.reach, w.reach * 0.22 - r, -dy, dy * Math.cos(w.swing) - dx * Math.sin(w.swing));
  }));
}

const keys = new WeakMap<Look, number>();
let nextKey = 0;
function lookKey(look: Look): number {
  let key = keys.get(look);
  if (key === undefined) keys.set(look, (key = nextKey++));
  return key;
}

function faceNormal(a: V3, b: V3, c: V3): V3 | null {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const length = Math.hypot(...n);
  return length < 1e-9 ? null : [n[0] / length, n[1] / length, n[2] / length];
}
