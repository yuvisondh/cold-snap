import { BufferAttribute, BufferGeometry, Float16BufferAttribute } from "three/webgpu";

export type XZ = readonly [x: number, z: number];
export type V3 = readonly [x: number, y: number, z: number];
export type UV = readonly [u: number, v: number];
/** Light that reaches a surface: colour of lamps and walls around it, and how much open sky it sees. */
export type Light = readonly [r: number, g: number, b: number, sky: number];
export type LightAt = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => Light;
/** A material family and a colour as on screen, for example ["paint", 0xd9d4c6]. */
export type Surface = readonly [family: string, colour: number];

interface Bucket { position: number[]; normal: number[]; uv: number[]; tint: number[]; color: number[]; indoor: number[]; index: number[] }

/** One family's triangles, packed small: many cells are kept in memory. */
export interface Part {
  position: Float32Array; normal: Float32Array; uv: Float32Array; tint: Uint8Array; color: Uint8Array; indoor: Float32Array; index: Uint32Array;
}
export type Baked = Map<string, Part>;

/** Families that a phone draws as plain paint, to save draws. */
const SIMPLE = new Set(["metal", "plastic", "rubber", "wood", "fabric", "concrete", "carpet", "tile"]);

/** The family of faces that nobody sees. They keep the sun out of the rooms. */
export const SHADE = "shade";

const tints = new Map<number, [number, number, number]>();
/** The materials square these bytes to get linear colour. */
function tintOf(colour: number): [number, number, number] {
  let tint = tints.get(colour);
  if (!tint) {
    const linear = (shift: number) => {
      const c = ((colour >> shift) & 255) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    tints.set(colour, (tint = [linear(16), linear(8), linear(0)].map((c) => Math.round(Math.sqrt(c) * 255)) as [number, number, number]));
  }
  return tint;
}

/** Collects flat polygons with everything the materials need. Red stays at 0.2, which keeps rain, snow and frost away. */
export class Builder {
  private readonly buckets = new Map<string, Bucket>();
  private readonly known = new Map<number, Light>();
  /** How open to the sky the next polygons are. 0.2 is indoors: no rain, snow or frost. */
  open = 0.2;
  /** Upright faces are cut into parts about this wide and high, so that light can vary. */
  part: readonly [wide: number, high: number] = [1.5, 1.1];

  /** Metres towards the room at which a level strip along a wall takes its light. Its own middle lies along the wall. */
  inward: UV = [0, 0];

  /** Corners within 1 / `grain` metres that look the same way share their light: it is the slow part. */
  constructor(private readonly light: LightAt, private readonly simple = false, private readonly grain = 10) {}

  private lit(x: number, y: number, z: number, nx: number, ny: number, nz: number): Light {
    const place = (Math.round(x * this.grain) + 1e4) * 2e4 + Math.round(z * this.grain) + 1e4;
    const key = (place * 2e3 + Math.round(y * this.grain) + 500) * 27 + (Math.round(nx) + 1) * 9 + (Math.round(ny) + 1) * 3 + Math.round(nz) + 1;
    let light = this.known.get(key);
    if (!light) this.known.set(key, (light = this.light(x, y, z, nx, ny, nz)));
    return light;
  }

  private bucket(name: string): Bucket {
    let bucket = this.buckets.get(name);
    if (!bucket) this.buckets.set(name, (bucket = { position: [], normal: [], uv: [], tint: [], color: [], indoor: [], index: [] }));
    return bucket;
  }

  /** A flat, convex polygon that only throws a shadow. */
  shade(points: readonly V3[]): void {
    const { position, index } = this.bucket(SHADE);
    const first = position.length / 3;
    for (const p of points) position.push(...p);
    for (let i = 2; i < points.length; i++) index.push(first, first + i - 1, first + i);
  }

  /** A flat, convex polygon. Its front is where its corners run counter-clockwise. `dirt` and `edge` may differ per corner. */
  polygon([family, colour]: Surface, points: readonly V3[], uv: (p: V3, i: number) => UV, dirt: number | ((p: V3) => number) = 0, edge: number | readonly number[] = 0, random = 0.5): void {
    const a = points[0]!;
    let [nx, ny, nz] = [0, 0, 0];
    // All corners count: cutting leaves two of them in one place now and then.
    for (let i = 2; i < points.length; i++) {
      const [b, c] = [points[i - 1]!, points[i]!];
      nx += (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
      ny += (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      nz += (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    }
    const size = Math.hypot(nx, ny, nz);
    if (size < 1e-8) return;
    [nx, ny, nz] = [nx / size, ny / size, nz / size];
    const name = this.simple && SIMPLE.has(family) ? "paint" : family;
    const bucket = this.bucket(name);
    const first = bucket.position.length / 3;
    // Floors and ceilings end right at a wall. Their light is taken a little inside, or it would come from behind the wall too.
    const flat = Math.abs(ny) > 0.7 ? 0.03 : 0;
    const [mx, mz] = [0, 2].map((k) => points.reduce((sum, p) => sum + p[k]!, 0) / points.length) as [number, number];
    points.forEach((p, i) => {
      bucket.position.push(p[0], p[1], p[2]);
      bucket.normal.push(nx, ny, nz);
      bucket.uv.push(...uv(p, i));
      bucket.tint.push(...tintOf(colour), 255);
      bucket.color.push(this.open * 255, (typeof edge === "number" ? edge : edge[i]!) * 255, (typeof dirt === "number" ? dirt : dirt(p)) * 255, random * 255);
      const inward = flat / Math.max(Math.hypot(mx - p[0], mz - p[2]), 0.05);
      bucket.indoor.push(...this.lit(p[0] + (mx - p[0]) * inward + this.inward[0], p[1], p[2] + (mz - p[2]) * inward + this.inward[1], nx, ny, nz));
    });
    for (let i = 2; i < points.length; i++) bucket.index.push(first, first + i - 1, first + i);
  }

  /** An upright rectangle from (x1, z1) to (x2, z2), seen from its left side, cut into squares so that light can vary. */
  upright(surface: Surface, x1: number, z1: number, x2: number, z2: number, low: UV, high: UV, from = 0, dirt: number | ((p: V3) => number) = 0, edge = 0): void {
    const m = Math.hypot(x2 - x1, z2 - z1);
    if (m < 1e-4) return;
    const across = Math.ceil(m / this.part[0] - 0.1) || 1;
    const up = Math.ceil((Math.max(high[0] - low[0], high[1] - low[1]) / this.part[1]) - 0.1) || 1;
    const at = (i: number, j: number): V3 => {
      const [s, t] = [i / across, j / up];
      const [a, b] = [low[0] + (low[1] - low[0]) * s, high[0] + (high[1] - high[0]) * s];
      return [x1 + (x2 - x1) * s, a + (b - a) * t, z1 + (z2 - z1) * s];
    };
    const uv = ([x, y, z]: V3): UV => [from + ((x - x1) * (x2 - x1) + (z - z1) * (z2 - z1)) / m, y];
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < up; j++) this.polygon(surface, [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], uv, dirt, edge);
    }
  }

  done(): Baked {
    const bytes = (values: number[]) => {
      const out = new Uint8Array(values.length);
      for (let i = 0; i < values.length; i++) out[i] = Math.min(Math.max(values[i]!, 0), 255);
      return out;
    };
    return new Map([...this.buckets].map(([name, b]) => [name, {
      position: new Float32Array(b.position), normal: new Float32Array(b.normal), uv: new Float32Array(b.uv),
      tint: new Uint8Array(b.tint), color: bytes(b.color),
      indoor: new Float32Array(b.indoor), index: new Uint32Array(b.index),
    }]));
  }
}

/** Does all the steps of a piece of work at once. */
export function whole<T>(work: Generator<void, T>): T {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

/** Puts the triangles of several cells into one geometry, in steps of one cell. */
export function* join(parts: Part[]): Generator<void, BufferGeometry> {
  const corners = parts.reduce((sum, p) => sum + p.position.length / 3, 0);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(corners * 3), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(corners * 3), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(corners * 2), 2));
  geometry.setAttribute("tint", new BufferAttribute(new Uint8Array(corners * 4), 4, true));
  geometry.setAttribute("color", new BufferAttribute(new Uint8Array(corners * 4), 4, true));
  // This attribute packs plain numbers into halves by itself. Numbers packed before would arrive as thousands.
  geometry.setAttribute("indoor", new Float16BufferAttribute(new Float32Array(corners * 4), 4));
  const index = new Uint32Array(parts.reduce((sum, p) => sum + p.index.length, 0));
  yield;
  let [at, first] = [0, 0];
  for (const p of parts) {
    for (const name of ["position", "normal", "uv", "tint", "color", "indoor"] as const) {
      const { array, itemSize } = geometry.getAttribute(name) as BufferAttribute;
      array.set(p[name], first * itemSize);
    }
    for (let i = 0; i < p.index.length; i++) index[at + i] = p.index[i]! + first;
    at += p.index.length;
    first += p.position.length / 3;
    yield;
  }
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

/** A place on a wall or floor with its own directions: along the wall, up, and out into the room. */
export class Spot {
  /** (ux, uz) runs along the wall; the room is on its left. */
  constructor(readonly x: number, readonly y: number, readonly z: number, readonly ux: number, readonly uz: number) {}

  at(u: number, up: number, out: number): V3 {
    return [this.x + this.ux * u - this.uz * out, this.y + up, this.z + this.uz * u + this.ux * out];
  }

  moved(u: number, up = 0, out = 0): Spot {
    const [x, y, z] = this.at(u, up, out);
    return new Spot(x, y, z, this.ux, this.uz);
  }

  turned(degrees: number): Spot {
    const a = (degrees * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return new Spot(this.x, this.y, this.z, this.ux * c + this.uz * s, this.uz * c - this.ux * s);
  }

  /** A sheet facing the room. `uv` gives the picture's corners; without it, metres. */
  sheet(build: Builder, surface: Surface, u0: number, u1: number, y0: number, y1: number, out: number, uv?: readonly [number, number, number, number], dirt = 0): void {
    const points = [this.at(u0, y0, out), this.at(u1, y0, out), this.at(u1, y1, out), this.at(u0, y1, out)];
    const corners: UV[] = uv ? [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]] : [[u0, y0], [u1, y0], [u1, y1], [u0, y1]];
    build.polygon(surface, points, (_, i) => corners[i]!, dirt);
  }

  /** A box. Sides nobody sees are left out: name those to draw from "front back left right top bottom" by first letter. */
  box(build: Builder, surface: Surface, u0: number, u1: number, y0: number, y1: number, o0: number, o1: number, sides = "flrt", dirt = 0, edge = 0): void {
    const p = (u: number, y: number, o: number) => this.at(u, y, o);
    const face = (points: V3[], w: number, h: number) => build.polygon(surface, points, (_, i) => [i === 1 || i === 2 ? w : 0, i > 1 ? h : 0], dirt, edge);
    const [w, h, d] = [u1 - u0, y1 - y0, o1 - o0];
    if (sides.includes("f")) face([p(u0, y0, o1), p(u1, y0, o1), p(u1, y1, o1), p(u0, y1, o1)], w, h);
    if (sides.includes("k")) face([p(u1, y0, o0), p(u0, y0, o0), p(u0, y1, o0), p(u1, y1, o0)], w, h);
    if (sides.includes("l")) face([p(u0, y0, o0), p(u0, y0, o1), p(u0, y1, o1), p(u0, y1, o0)], d, h);
    if (sides.includes("r")) face([p(u1, y0, o1), p(u1, y0, o0), p(u1, y1, o0), p(u1, y1, o1)], d, h);
    if (sides.includes("t")) face([p(u0, y1, o1), p(u1, y1, o1), p(u1, y1, o0), p(u0, y1, o0)], w, d);
    if (sides.includes("b")) face([p(u0, y0, o0), p(u1, y0, o0), p(u1, y0, o1), p(u0, y0, o1)], w, d);
  }
}

/** A steady random number from 0 to 1 for a place and a purpose. */
export function chance(x: number, z: number, salt = 0): number {
  let h = Math.imul(Math.round(x * 50), 374761393) ^ Math.imul(Math.round(z * 50), 668265263) ^ Math.imul(salt + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
