import { Color, Matrix4, ShapeUtils, Vector2, Vector3 } from "three";

/** Metres across one chunk of streets. */
export const CHUNK = 48;
export const chunkOf = (x: number, z: number) => `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;

/**
 * Material families things here are made of. "tinted" covers metal, painted and plastic parts in
 * one draw: every vertex carries its own colour, roughness and glow.
 */
export type Look = "tinted" | "concrete" | "kerb" | "wood" | "fence" | "paint" | "asphalt" | "snow" | "glass" | "lamp" | "water";

/** Plain number lists; turned into typed arrays by `pack`. */
export class Part {
  position: number[] = [];
  normal: number[] = [];
  uv: number[] = [];
  /** Colour: linear for "tinted", square root of linear for the rest (as materials expects). */
  tint: number[] = [];
  /** "tinted": roughness, metalness, openness, dirt. Others: openness, wear, dirt, random. */
  wear: number[] = [];
  glow: number[] = [];
  index: number[] = [];
}

export interface Packed {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  tint: Uint8Array;
  wear: Uint8Array;
  glow: Uint8Array;
  index: Uint32Array;
}

export type Field = "position" | "normal" | "uv" | "tint" | "wear" | "glow";
/** Numbers per vertex. */
export const WIDTH: Record<Field, number> = { position: 3, normal: 3, uv: 2, tint: 4, wear: 4, glow: 4 };
export const FIELDS = Object.keys(WIDTH) as Field[];

export interface Finish {
  rough?: number;
  metal?: number;
  dirt?: number;
  glow?: number;
  /** Worn edges, for concrete and road paint. */
  wear?: number;
}

type P3 = readonly [number, number, number];

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();
const n = new Vector3();
const colour = new Color();

/** Builds one thing out of simple solids. Sizes in metres; things face +z, y is up. */
export class Shape {
  readonly parts = new Map<Look, Part>();
  private part!: Part;
  private look: Look = "tinted";
  private rgb: [number, number, number] = [255, 255, 255];
  private finish: Required<Finish> = { rough: 0.5, metal: 0, dirt: 0, glow: 0, wear: 0 };
  private readonly m = new Matrix4();
  private readonly spin = new Matrix4();
  /** `near` asks for bevels, bolts and lettering; far copies leave them out. */
  constructor(readonly near: boolean, private readonly random: () => number = Math.random) {
    this.use("tinted", "#888888");
  }

  chance(): number {
    return this.random();
  }

  use(look: Look, hex: string, finish: Finish = {}): this {
    this.look = look;
    let part = this.parts.get(look);
    if (!part) this.parts.set(look, (part = new Part()));
    this.part = part;
    colour.set(hex); // linear from here on
    const pack = (v: number) => Math.round((look === "tinted" ? v : Math.sqrt(v)) * 255);
    this.rgb = [pack(colour.r), pack(colour.g), pack(colour.b)];
    this.finish = { rough: 0.5, metal: 0, dirt: 0, glow: 0, wear: 0, ...finish };
    return this;
  }

  /** Where the next solids go: position, turn around y, then lean around x and roll around z (radians). */
  at(x = 0, y = 0, z = 0, turn = 0, lean = 0, roll = 0): this {
    this.m.makeTranslation(x, y, z);
    if (turn) this.m.multiply(this.spin.makeRotationY(turn));
    if (lean) this.m.multiply(this.spin.makeRotationX(lean));
    if (roll) this.m.multiply(this.spin.makeRotationZ(roll));
    return this;
  }

  private vertex(p: Vector3, normal: Vector3, u: number, v: number, wear = 0): number {
    const { part, finish } = this;
    const at = part.position.length / 3;
    part.position.push(p.x, p.y, p.z);
    part.normal.push(normal.x, normal.y, normal.z);
    part.uv.push(u, v);
    part.tint.push(...this.rgb, 255);
    if (this.look === "tinted") part.wear.push(finish.rough * 255, finish.metal * 255, 255, finish.dirt * 255);
    else part.wear.push(255, Math.min(finish.wear + wear, 1) * 255, finish.dirt * 255, this.lot);
    part.glow.push(finish.glow * 255, 0, 0, 0);
    return at;
  }

  private lot = 128;

  /** Flat convex polygon, counter-clockwise from outside. */
  face(points: P3[], uv?: readonly (readonly [number, number])[]): this {
    const q = points.map((p) => new Vector3(...p).applyMatrix4(this.m));
    n.copy(b.subVectors(q[1]!, q[0]!)).cross(c.subVectors(q[2]!, q[0]!)).normalize();
    const side = Math.abs(n.y) > 0.7;
    const first = this.part.position.length / 3;
    q.forEach((p, i) => {
      const own = points[i]!;
      this.vertex(p, n, uv ? uv[i]![0] : side ? own[0] : own[0] + own[2], uv ? uv[i]![1] : side ? own[2] : own[1]);
    });
    for (let i = 1; i < q.length - 1; i++) this.part.index.push(first, first + i, first + i + 1);
    return this;
  }

  /**
   * Box centred on x and z, standing on y = 0 of the current place, with cut edges.
   * On concrete the edges are marked as worn.
   */
  box(w: number, h: number, d: number, bevel = 0.01, y = 0): this {
    const e = this.near ? Math.min(bevel, w / 3, h / 3, d / 3) : 0;
    const half: P3 = [w / 2, h / 2, d / 2];
    this.lot = Math.floor(this.random() * 256);
    const chip = this.look === "concrete" && this.near ? e * 0.6 : 0;
    const corner = new Map<number, number[]>();
    // Every corner has one vertex per face, pulled in by the bevel on the other two axes.
    for (let axis = 0; axis < 3; axis++) {
      const u = (axis + 1) % 3;
      const v = (axis + 2) % 3;
      for (const sign of [-1, 1]) {
        const ids: number[] = [];
        n.set(0, 0, 0).setComponent(axis, sign).transformDirection(this.m);
        const inner: number[] = [];
        for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
          a.set(0, 0, 0).setComponent(axis, sign * half[axis]!).setComponent(u, su * (half[u]! - e)).setComponent(v, sv * (half[v]! - e));
          if (chip) a.setComponent(u, a.getComponent(u) - su * chip * this.random()).setComponent(v, a.getComponent(v) - sv * chip * this.random());
          const [tu, tv] = axis === 1 ? [a.x, a.z] : axis === 0 ? [a.z, a.y + half[1]] : [a.x, a.y + half[1]];
          a.y += half[1] + y;
          const id = this.vertex(b.copy(a).applyMatrix4(this.m), n, tu, tv, chip ? 0.8 : 0);
          ids.push(id);
          const key = (axis === 0 ? sign : u === 0 ? su : sv) + 1 + ((axis === 1 ? sign : u === 1 ? su : sv) + 1) * 3 + ((axis === 2 ? sign : u === 2 ? su : sv) + 1) * 9;
          corner.set(key, [...(corner.get(key) ?? []), id]);
          if (chip) {
            const inset = Math.min(0.05, w / 4, h / 4, d / 4);
            a.setComponent(u, su * (half[u]! - e - inset)).setComponent(v, sv * (half[v]! - e - inset)).setComponent(axis, sign * half[axis]!);
            const [iu, iv] = axis === 1 ? [a.x, a.z] : axis === 0 ? [a.z, a.y + half[1]] : [a.x, a.y + half[1]];
            a.y += half[1] + y;
            inner.push(this.vertex(b.copy(a).applyMatrix4(this.m), n, iu, iv, 0));
          }
        }
        const turn = sign > 0;
        const quad = (p: number, q: number, r: number, s: number) =>
          turn ? this.part.index.push(p, q, r, p, r, s) : this.part.index.push(p, r, q, p, s, r);
        if (inner.length) {
          quad(inner[0]!, inner[1]!, inner[2]!, inner[3]!);
          for (let i = 0; i < 4; i++) quad(ids[i]!, ids[(i + 1) % 4]!, inner[(i + 1) % 4]!, inner[i]!);
        } else quad(ids[0]!, ids[1]!, ids[2]!, ids[3]!);
      }
    }
    if (e) {
      // Edges and corners, joining the vertices made above. Order of ids per corner: x face, y face, z face.
      const id = (x: number, yy: number, z: number, axis: number) => corner.get(x + 1 + (yy + 1) * 3 + (z + 1) * 9)![axis]!;
      const strip = (p: number, q: number, r: number, s: number, flip: boolean) =>
        flip ? this.part.index.push(p, r, q, p, s, r) : this.part.index.push(p, q, r, p, r, s);
      for (const s of [-1, 1]) {
        for (const t of [-1, 1]) {
          strip(id(s, t, -1, 0), id(s, t, 1, 0), id(s, t, 1, 1), id(s, t, -1, 1), s * t > 0);
          strip(id(-1, s, t, 1), id(1, s, t, 1), id(1, s, t, 2), id(-1, s, t, 2), s * t > 0);
          strip(id(t, -1, s, 2), id(t, 1, s, 2), id(t, 1, s, 0), id(t, -1, s, 0), s * t > 0);
          for (const r of [-1, 1]) {
            const [p, q, o] = [id(s, t, r, 0), id(s, t, r, 1), id(s, t, r, 2)];
            if (s * t * r > 0) this.part.index.push(p, q, o);
            else this.part.index.push(p, o, q);
          }
        }
      }
    }
    return this;
  }

  /**
   * Skin over rings of equal size, `along` metres apart. Points run from the right to the left of
   * the direction of travel, seen from outside. `mark` gives wear, dirt and brightness per ring and lane.
   */
  sweep(rings: P3[][], along: number[], mark?: (ring: number, lane: number) => readonly [number, number, number]): this {
    const { part, rgb } = this;
    const lanes = rings[0]!.length - 1;
    let v = 0;
    for (let k = 0; k < lanes; k++) {
      const first = part.position.length / 3;
      const mid = rings[rings.length >> 1]!;
      const wide = Math.hypot(mid[k + 1]![0] - mid[k]![0], mid[k + 1]![1] - mid[k]![1], mid[k + 1]![2] - mid[k]![2]);
      rings.forEach((ring, i) => {
        a.set(...rings[Math.min(i + 1, rings.length - 1)]![k]!).sub(b.set(...rings[Math.max(i - 1, 0)]![k]!));
        n.crossVectors(a, b.set(...ring[k + 1]!).sub(c.set(...ring[k]!))).normalize();
        const [wear, dirt, light] = mark?.(i, k) ?? [0, 0, 1];
        for (const side of [0, 1]) {
          this.vertex(b.set(...ring[k + side]!), n, along[i]!, v + side * wide, wear);
          const at = part.tint.length - 4;
          for (let q = 0; q < 3; q++) part.tint[at + q] = Math.min(rgb[q]! * light, 255);
          part.wear[at + 2] = Math.min(dirt, 1) * 255;
        }
        if (i) part.index.push(first + i * 2 - 2, first + i * 2, first + i * 2 + 1, first + i * 2 - 2, first + i * 2 + 1, first + i * 2 - 1);
      });
      v += wide;
    }
    return this;
  }

  /** Round solid around the y axis from [radius, height] pairs, bottom to top. Sharp where the profile bends by more than 40 degrees. */
  lathe(outline: readonly (readonly [number, number])[], sides = 12): this {
    const profile = this.near ? outline : simpler(outline);
    const count = this.near ? sides : Math.max(5, Math.round(sides * 0.4));
    this.lot = Math.floor(this.random() * 256);
    const slopes = profile.slice(1).map(([r, y], i) => {
      const dr = r - profile[i]![0];
      const dy = y - profile[i]![1];
      const l = Math.hypot(dr, dy) || 1;
      return [dy / l, -dr / l] as const;
    });
    let run = 0;
    slopes.forEach((slope, i) => {
      const [r0, y0] = profile[i]!;
      const [r1, y1] = profile[i + 1]!;
      const join = (other: readonly [number, number] | undefined): readonly [number, number] =>
        other && other[0] * slope[0] + other[1] * slope[1] > 0.77 ? [(other[0] + slope[0]) / 2, (other[1] + slope[1]) / 2] : slope;
      const low = join(slopes[i - 1]);
      const high = join(slopes[i + 1]);
      const length = Math.hypot(r1 - r0, y1 - y0);
      const first = this.part.position.length / 3;
      for (let k = 0; k <= count; k++) {
        const angle = (k / count) * Math.PI * 2;
        const [s, t] = [Math.sin(angle), Math.cos(angle)];
        const u = (k / count) * Math.PI * 2 * Math.max(r0, r1, 0.05);
        for (const [r, y, q, v] of [[r0, y0, low, run], [r1, y1, high, run + length]] as const) {
          n.set(s * q[0], q[1], t * q[0]).normalize().transformDirection(this.m);
          this.vertex(a.set(s * r, y, t * r).applyMatrix4(this.m), n, u, v);
        }
      }
      for (let k = 0; k < count; k++) {
        const i0 = first + k * 2;
        if (r0 > 1e-4) this.part.index.push(i0, i0 + 2, i0 + 1);
        if (r1 > 1e-4) this.part.index.push(i0 + 1, i0 + 2, i0 + 3);
      }
      run += length;
    });
    return this;
  }

  /** Round bar through a list of points. */
  tube(points: readonly P3[], radius: number, sides = 6, close = false): this {
    const count = this.near ? sides : 3;
    const path = (this.near ? points : simpler(points)).map((p) => new Vector3(...p));
    const size = path.length;
    const first = this.part.position.length / 3;
    const forward = new Vector3();
    const side = new Vector3();
    const up = new Vector3(0.13, 1, 0.07).normalize();
    let run = 0;
    const rings = close ? size + 1 : size;
    for (let i = 0; i < rings; i++) {
      const p = path[i % size]!;
      const before = close ? path[(i - 1 + size) % size]! : path[Math.max(i - 1, 0)]!;
      const after = close ? path[(i + 1) % size]! : path[Math.min(i + 1, size - 1)]!;
      forward.subVectors(after, before).normalize();
      if (Math.abs(forward.dot(up)) > 0.95) up.set(forward.y, forward.z, forward.x).normalize();
      side.crossVectors(up, forward).normalize();
      up.crossVectors(forward, side).normalize();
      if (i) run += p.distanceTo(path[(i - 1) % size]!);
      for (let k = 0; k <= count; k++) {
        const angle = (k / count) * Math.PI * 2;
        n.set(0, 0, 0).addScaledVector(side, Math.cos(angle)).addScaledVector(up, Math.sin(angle));
        a.copy(p).addScaledVector(n, radius).applyMatrix4(this.m);
        this.vertex(a, n.transformDirection(this.m), (k / count) * radius * 6.3, run);
      }
    }
    for (let i = 0; i < rings - 1; i++) {
      for (let k = 0; k < count; k++) {
        const q = first + i * (count + 1) + k;
        this.part.index.push(q, q + 1, q + count + 1, q + 1, q + count + 2, q + count + 1);
      }
    }
    return this;
  }

  /** Flat sheet with an outline in x and y, facing +z, `depth` thick (back at z = -depth). */
  sheet(outline: readonly (readonly [number, number])[], depth = 0.004): this {
    const flat = outline.map(([x, y]) => new Vector2(x, y));
    if (ShapeUtils.isClockWise(flat)) flat.reverse();
    const triangles = ShapeUtils.triangulateShape(flat, []);
    for (const [z, sign] of depth ? [[0, 1], [-depth, -1]] as const : [[0, 1]] as const) {
      const first = this.part.position.length / 3;
      n.set(0, 0, sign).transformDirection(this.m);
      for (const p of flat) this.vertex(a.set(p.x, p.y, z).applyMatrix4(this.m), n, p.x, p.y);
      for (const [i, j, k] of triangles as [number, number, number][]) {
        if (sign > 0) this.part.index.push(first + i, first + j, first + k);
        else this.part.index.push(first + i, first + k, first + j);
      }
    }
    if (depth && this.near) {
      flat.forEach((p, i) => {
        const q = flat[(i + 1) % flat.length]!;
        this.face([[p.x, p.y, -depth], [q.x, q.y, -depth], [q.x, q.y, 0], [p.x, p.y, 0]]);
      });
    }
    return this;
  }

  /** One flat line of capital letters on the plane z = 0, reading along +x. Returns its width. */
  text(words: string, height: number, align: "left" | "centre" = "left", weight = 0.16): number {
    const unit = height / 6;
    const advance = 5.4 * unit;
    const letters = [...words.toUpperCase()];
    const wide = letters.reduce((sum, l) => sum + (l === " " ? 0.62 : l === "I" ? 0.6 : 1) * advance, 0) - 1.4 * unit;
    if (!this.near) return wide;
    let x = align === "centre" ? -wide / 2 : 0;
    const half = (height * weight) / 2;
    for (const letter of letters) {
      const narrow = letter === "I" ? 0.6 : letter === " " ? 0.62 : 1;
      const shift = letter === "I" ? -1.2 * unit : 0;
      for (const stroke of (GLYPHS[letter] ?? "").split(" ")) {
        for (let i = 0; i + 3 < stroke.length; i += 2) {
          const [ax, ay, bx, by] = [0, 1, 2, 3].map((k) => Number(stroke[i + k]) * unit) as [number, number, number, number];
          const l = Math.hypot(bx - ax, by - ay) || 1;
          const [dx, dy] = [((bx - ax) / l) * half, ((by - ay) / l) * half];
          const o = x + shift;
          this.face([
            [o + ax - dx + dy, ay - dy - dx, 0], [o + bx + dx + dy, by + dy - dx, 0],
            [o + bx + dx - dy, by + dy + dx, 0], [o + ax - dx - dy, ay - dy + dx, 0],
          ]);
        }
      }
      x += narrow * advance;
    }
    return wide;
  }
}

/** Leaves out points of a line that are within 2 cm of the straight way past them: less than a pixel, where far copies stand. */
function simpler<T extends readonly number[]>(line: readonly T[]): readonly T[] {
  const [p, q] = [line[0]!, line.at(-1)!];
  const way = q.map((v, k) => v - p[k]!);
  const long = way.reduce((sum, v) => sum + v * v, 0) || 1;
  let [worst, at] = [0.02, 0];
  line.forEach((r, i) => {
    const t = Math.min(Math.max(way.reduce((sum, v, k) => sum + v * (r[k]! - p[k]!), 0) / long, 0), 1);
    const away = Math.hypot(...way.map((v, k) => r[k]! - p[k]! - v * t));
    if (away > worst) [worst, at] = [away, i];
  });
  return at ? [...simpler(line.slice(0, at + 1)), ...simpler(line.slice(at)).slice(1)] : [p, q];
}

/** Letters as pen strokes on a grid 4 wide and 6 high; digits are x, y, x, y, ... */
const GLYPHS: Record<string, string> = {
  A: "002640 1232", B: "00063645443303 3342413000", C: "4536160501103041", D: "00062644422000", E: "46060040 0333", F: "460600 0333",
  G: "45361605011030414323", H: "0006 4046 0343", I: "2026", J: "4641301001", K: "0006 4602 1340", L: "060040", M: "0006234640", N: "00064046",
  O: "103041453616050110", P: "00063645443303", Q: "103041453616050110 2240", R: "00063645443303 2340", S: "453616050413334241301001", T: "0646 2026",
  U: "060110304146", V: "062046", W: "0610233046", X: "0046 0640", Y: "062346 2320", Z: "06460040",
  0: "103041453616050110", 1: "152620", 2: "05163645440040", 3: "05163645443313 3342413010 1001", 4: "30360242", 5: "4606033342413000",
  6: "4536160501103041423303", 7: "064610", 8: "1333444536160504130201103041423313", 9: "0110304145361605041343",
  "&": "4004152635340201103042", "-": "1333", "/": "0046", ".": "2021", "'": "2625",
};

/** Typed arrays of a finished thing, moved into the world. Without a place it was built there already. */
export function pack(shape: Shape, place?: Matrix4): Map<Look, Packed> {
  const out = new Map<Look, Packed>();
  for (const [look, part] of shape.parts) {
    if (!part.index.length) continue;
    const count = part.position.length / 3;
    const packed: Packed = {
      position: new Float32Array(count * 3), normal: new Float32Array(count * 3), uv: new Float32Array(part.uv),
      tint: Uint8Array.from(part.tint), wear: new Uint8Array(count * 4), glow: Uint8Array.from(part.glow), index: Uint32Array.from(part.index),
    };
    for (let i = 0; i < count; i++) {
      a.fromArray(part.position, i * 3);
      // Lower parts are dirtier and less open to the sky.
      const low = place ? Math.max(1 - Math.max(a.y, 0) / 0.4, 0) : 0;
      n.fromArray(part.normal, i * 3);
      if (place) {
        a.applyMatrix4(place);
        n.transformDirection(place);
      }
      a.toArray(packed.position, i * 3);
      n.toArray(packed.normal, i * 3);
      const [p, q, r, s] = [0, 1, 2, 3].map((k) => part.wear[i * 4 + k]!) as [number, number, number, number];
      const dirty = low * 0.45 * 255;
      packed.wear.set(look === "tinted" ? [p, q, 255 - low * 60, Math.min(s + dirty, 255)] : [255 - low * 90, q, Math.min(r + dirty, 255), s], i * 4);
    }
    out.set(look, packed);
  }
  return out;
}

/** Several parts as one. */
export function joinParts(list: Packed[]): Packed {
  if (list.length === 1) return list[0]!;
  const points = list.reduce((sum, p) => sum + p.position.length / 3, 0);
  const out: Packed = {
    position: new Float32Array(points * 3), normal: new Float32Array(points * 3), uv: new Float32Array(points * 2),
    tint: new Uint8Array(points * 4), wear: new Uint8Array(points * 4), glow: new Uint8Array(points * 4),
    index: new Uint32Array(list.reduce((sum, p) => sum + p.index.length, 0)),
  };
  let [v, i] = [0, 0];
  for (const p of list) {
    for (const field of FIELDS) out[field].set(p[field], v * WIDTH[field]);
    for (const corner of p.index) out.index[i++] = corner + v;
    v += p.position.length / 3;
  }
  return out;
}
