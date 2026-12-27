import { BufferAttribute, BufferGeometry } from "three/webgpu";
import meta from "../../../data/distance/shape.json";
import { seeded } from "../world/random";
import type { Piece } from "./arc";
import { readNear, type Near } from "./near";

/*
 * The land beyond campus as plain meshes: ground with mountains, roofs, trees. The first blocks are in near.ts.
 * Each geometry carries `userData.pieces`, the parts that arc.ts puts in order of direction.
 * `data/fetch_distance.py` writes the numbers and explains their order.
 */

export type Tier = "laptop" | "phone";
type Rings = readonly number[];

/** Along the campus edge the land follows the ground of the campus this closely. */
const CLOSE = 0.1;
/** There it drops almost straight down, so that no gap shows. A slope would lie over hollows of the campus, such as the cutting of the railway. */
export const DROP = { in: 0.5, down: 7 };

export interface Data {
  /** Directions from the middle of campus, clockwise from north, and shares of the way out. */
  spokes: Float32Array;
  rings: Rings;
  land: Int16Array;
  wild: Uint8Array;
  bearings: Uint16Array;
  ridges: Int16Array;
  reach: Uint16Array;
  roofs: Int16Array;
  sizes: Uint8Array;
  clumps: Int16Array;
  houses: number;
  tents: number;
  near: Near;
}

export function read(bytes: ArrayBuffer, tier: Tier): Data {
  const n = meta[tier];
  const every = tier === "phone" ? 2 : 1;
  const roofs = n.houses + n.tents + n.blocks;
  let at = 0;
  const take = <T>(Kind: { new (buffer: ArrayBuffer, offset: number, length: number): T; BYTES_PER_ELEMENT: number }, length: number): T => {
    const part = new Kind(bytes, at, length);
    at += length * Kind.BYTES_PER_ELEMENT;
    return part;
  };
  const data: Omit<Data, "near"> = {
    spokes: spokes(every),
    rings: meta.rings.filter((_, i) => i % every === 0),
    land: take(Int16Array, n.spokes * n.rings),
    ridges: take(Int16Array, n.bearings * n.ridges),
    reach: take(Uint16Array, n.bearings * n.ridges),
    roofs: take(Int16Array, roofs * 3),
    clumps: take(Int16Array, n.clumps * 3),
    bearings: take(Uint16Array, n.bearings),
    wild: take(Uint8Array, n.spokes * n.rings),
    sizes: take(Uint8Array, roofs * 4),
    houses: n.houses,
    tents: n.tents,
  };
  const { near, end } = readNear(new Uint8Array(bytes), at, n.near);
  if (end !== bytes.byteLength) throw new Error(`The ${tier} land file has ${bytes.byteLength} bytes instead of ${end}`);
  return { ...data, near };
}

/** Directions through evenly spaced points on the sides of the campus rectangle, corners included. */
function spokes(every: number): Float32Array {
  const [hx, hz] = meta.half as [number, number];
  const [a, b] = meta.sides as [number, number];
  const side = (count: number, point: (u: number) => [number, number]) => Array.from({ length: count }, (_, i) => point((i / count) * 2 - 1));
  const points = [...side(a, (u) => [u * hx, -hz]), ...side(b, (v) => [hx, v * hz]), ...side(a, (u) => [-u * hx, hz]), ...side(b, (v) => [-hx, -v * hz])];
  return new Float32Array(points.filter((_, i) => i % every === 0).map(([x, z]) => Math.atan2(x, -z)));
}

/** Metres from the middle to the side of the campus rectangle. */
const edge = (angle: number) => Math.min(meta.half[0]! / Math.max(Math.abs(Math.sin(angle)), 1e-9), meta.half[1]! / Math.max(Math.abs(Math.cos(angle)), 1e-9));

/** Shares of the way from 0 to 1 at which a straight line over the ground needs a point to stay close to it. */
function bends(ground: (share: number) => number, metres: number, from = 0, to = 1): number[] {
  const [y0, y1] = [ground(from), ground(to)];
  // Four looks a metre: the ground has a height every 2 m, with kinks between.
  const steps = Math.ceil((to - from) * metres * 4);
  let [worst, where] = [CLOSE, 0];
  for (let i = 1; i < steps; i++) {
    const share = from + ((to - from) * i) / steps;
    const off = Math.abs(ground(share) - y0 - ((y1 - y0) * i) / steps);
    if (off > worst) [worst, where] = [off, share];
  }
  return where ? [...bends(ground, metres, from, where), where, ...bends(ground, metres, where, to)] : [];
}

/** Hills, valley and mountains. `wild` is the share of open prairie: 0 in town, 1 on Nose Hill and in the mountains. */
export function landGeometry(data: Data, campusHeight: (x: number, z: number) => number): BufferGeometry {
  const [cx, cz] = meta.middle as [number, number];
  const [n, rows] = [data.spokes.length, data.rings.length];
  const [m, bands] = [data.bearings.length, data.ridges.length / data.bearings.length];
  const rim = Array.from(data.spokes, (angle) => [cx + Math.sin(angle) * edge(angle), cz - Math.cos(angle) * edge(angle)] as const);
  /** Points on the campus edge between each spoke and the next. */
  const seams = rim.map(([x, z], i) => {
    const [x1, z1] = rim[(i + 1) % n]!;
    const spot = (share: number) => [x + (x1 - x) * share, z + (z1 - z) * share] as const;
    return bends((share) => campusHeight(...spot(share)), Math.hypot(x1 - x, z1 - z)).map((share) => ({ share, spot: spot(share) }));
  });
  const position = new Float32Array((n * (rows + 1) + m * bands + seams.flat().length * 2) * 3);
  const wild = new Float32Array(position.length / 3);
  let v = 0;
  const put = (angle: number, r: number, y: number | null, open: number) => {
    const [x, z] = [cx + Math.sin(angle) * r, cz - Math.cos(angle) * r];
    position.set([x, y ?? campusHeight(x, z), z], v * 3);
    wild[v++] = open / 255;
  };
  for (let i = 0; i < n; i++) {
    const angle = data.spokes[i]!;
    const r0 = edge(angle);
    put(angle, r0 - DROP.in, null, data.wild[i * rows]!);
    for (let k = 0; k < rows; k++) put(angle, r0 + (meta.reach - r0) * data.rings[k]!, k ? data.land[i * rows + k]! / 10 : null, data.wild[i * rows + k]!);
  }
  for (let i = 0; i < m; i++) {
    const angle = (data.bearings[i]! / 65535) * 2 * Math.PI;
    for (let k = 0; k < bands; k++) put(angle, data.reach[i * bands + k]! * 4, data.ridges[i * bands + k]! / 10, 255);
  }
  const index: number[] = [];
  const pieces: Piece[] = [];
  /** Feet of the drop; the point after each is on the edge. */
  const feet = Array.from(data.spokes, (_, i) => i * (rows + 1));
  /** Joins the points on the edge from spoke i to the next, with their drop, to the first ring. */
  const sew = (i: number) => {
    const [a, b] = [i * (rows + 1), ((i + 1) % n) * (rows + 1)];
    const [open, next] = [data.wild[i * rows]!, data.wild[((i + 1) % n) * rows]!];
    let [last, crossed] = [a, false];
    for (const { share, spot: [x, z] } of [...seams[i]!, { share: 1, spot: rim[(i + 1) % n]! }]) {
      let foot = b;
      if (share < 1) {
        foot = v;
        feet.push(v);
        const angle = Math.atan2(x - cx, cz - z);
        for (const r of [edge(angle) - DROP.in, edge(angle)]) put(angle, r, null, open + (next - open) * share);
      }
      index.push(last, foot, last + 1, last + 1, foot, foot + 1);
      if (!crossed && share > 0.5) {
        index.push(a + 2, last + 1, b + 2);
        crossed = true;
      }
      index.push(last + 1, foot + 1, (crossed ? b : a) + 2);
      last = foot;
    }
  };
  const fan = (start: number, around: number, out: number, angles: (i: number) => number, first: number) => {
    for (let i = 0; i < around; i++) {
      const from = index.length;
      if (first) sew(i);
      for (let k = first; k < out - 1; k++) {
        const [a, b] = [start + i * out + k, start + ((i + 1) % around) * out + k];
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
      pieces.push({ angle: angles(i), from, to: index.length });
    }
  };
  fan(0, n, rows + 1, (i) => data.spokes[i]!, 2);
  fan(n * (rows + 1), m, bands, (i) => (data.bearings[i]! / 65535) * 2 * Math.PI, 0);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("wild", new BufferAttribute(wild, 1));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // Only now, so that the drop takes no light from the ground at the edge.
  for (const foot of feet) position[foot * 3 + 1]! -= DROP.down;
  geometry.userData.pieces = pieces;
  return geometry;
}

/** Collects flat faces. `tint` is stored as the root of the linear colour, as everywhere; its alpha is 1 for large walls, 1/2 for house walls, 1/4 for roofs down to the ground. */
class Faces {
  private readonly position: Float32Array;
  private readonly normal: Int8Array;
  private readonly tint: Uint8Array;
  private readonly uv: Float32Array;
  private readonly index: Uint32Array;
  private v = 0;
  private i = 0;
  private readonly pieces: Piece[] = [];

  constructor(points: number, triangles: number) {
    this.position = new Float32Array(points * 3);
    this.normal = new Int8Array(points * 4);
    this.tint = new Uint8Array(points * 4);
    this.uv = new Float32Array(points * 2);
    this.index = new Uint32Array(triangles * 3);
  }

  /** Three or four corners, anticlockwise from outside. The uv of a wall is metres along it and above its foot. */
  add(corners: number[][], colour: readonly number[], uvs?: number[][]): void {
    const [a, b, c, d] = corners as [number[], number[], number[], number[]?];
    // Across the diagonals, so that a ridge of no length still gives a sound direction.
    const [p, q] = d ? [c.map((s, k) => s - a[k]!), d.map((s, k) => s - b[k]!)] : [b.map((s, k) => s - a[k]!), c.map((s, k) => s - a[k]!)];
    const n = [p[1]! * q[2]! - p[2]! * q[1]!, p[2]! * q[0]! - p[0]! * q[2]!, p[0]! * q[1]! - p[1]! * q[0]!];
    const scale = 127 / Math.hypot(...n);
    const start = this.v;
    corners.forEach((corner, k) => {
      this.position.set(corner, this.v * 3);
      this.normal.set(n.map((s) => Math.round(s * scale)), this.v * 4);
      this.tint.set(colour, this.v * 4);
      if (uvs) this.uv.set(uvs[k]!, this.v * 2);
      this.v++;
    });
    this.index.set(d ? [start, start + 1, start + 2, start, start + 2, start + 3] : [start, start + 1, start + 2], this.i);
    this.i += d ? 6 : 3;
  }

  /** Everything added since the last call lies in this direction. */
  piece(angle: number): void {
    this.pieces.push({ angle, from: this.pieces.at(-1)?.to ?? 0, to: this.i });
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new BufferAttribute(this.normal, 4, true));
    geometry.setAttribute("tint", new BufferAttribute(this.tint, 4, true));
    geometry.setAttribute("uv", new BufferAttribute(this.uv, 2));
    geometry.setIndex(new BufferAttribute(this.index, 1));
    geometry.userData.pieces = this.pieces;
    return geometry;
  }
}

/** Shingles, then siding, stucco and brick, then the walls and roofs of large buildings. Roots of linear colours, 0 to 255. */
const SHINGLES = [[92, 84, 78], [80, 78, 78], [104, 90, 78], [72, 66, 64], [112, 104, 96], [96, 74, 66], [84, 88, 92]];
const SIDING = [[196, 188, 170], [178, 166, 146], [208, 204, 196], [160, 150, 138], [170, 176, 178], [146, 120, 104], [186, 170, 140]];
const LARGE = [[168, 158, 144], [150, 146, 142], [186, 180, 168], [140, 118, 104], [120, 128, 136], [196, 192, 186]];
const FLAT = [[132, 128, 122], [150, 146, 140], [116, 112, 108]];
const FOOT = 1.5;

/** Houses near campus with walls and a pitched roof, houses further out as roofs only, and large buildings as blocks. */
export function roofGeometry(data: Data): BufferGeometry {
  const [cx, cz] = meta.middle as [number, number];
  const { houses, tents } = data;
  const count = data.roofs.length / 3;
  const blocks = count - houses - tents;
  const faces = new Faces(houses * 30 + tents * 14 + blocks * 20, houses * 14 + tents * 6 + blocks * 10);
  const random = seeded(11);
  const pick = (colours: number[][]) => {
    const shade = 0.88 + random() * 0.24;
    return colours[Math.floor(random() * colours.length)]!.map((c) => Math.min(c * shade, 255));
  };
  for (let i = 0; i < count; i++) {
    const [x, z, base] = [data.roofs[i * 3]! / 4 + cx, data.roofs[i * 3 + 1]! / 4 + cz, data.roofs[i * 3 + 2]! / 10];
    const size = (k: number) => (data.sizes[i * 4 + k]! / 255) ** 2 * 260;
    const [w, d, tall, turn] = [size(0), size(1), size(2), (data.sizes[i * 4 + 3]! / 255) * Math.PI];
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const point = (u: number, y: number, v: number) => [x + u * c - v * s, y, z + u * s + v * c];
    const block = i >= houses + tents;
    const eave = base + (block ? tall : i < houses ? Math.max(tall * 0.52, 2.6) : 0);
    // Corners anticlockwise from above.
    const plan: [number, number][] = [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]];
    if (block || i < houses) {
      const colour = [...pick(block ? LARGE : SIDING), block ? 255 : 128];
      plan.forEach(([u, v], k) => {
        const [u2, v2] = plan[(k + 1) % 4]!;
        const [length, high] = [k % 2 ? d : w, eave - base];
        faces.add([point(u, base - FOOT, v), point(u2, base - FOOT, v2), point(u2, eave, v2), point(u, eave, v)], colour, [[0, -FOOT], [length, -FOOT], [length, high], [0, high]]);
      });
    }
    if (block) {
      faces.add(plan.map(([u, v]) => point(u, eave, v)), [...pick(FLAT), 0]);
      faces.piece(Math.atan2(x - cx, cz - z));
      continue;
    }
    // Ridge along the longer side; hipped or gabled.
    const colour = [...pick(SHINGLES), i < houses ? 0 : 64];
    const out = i < houses ? 0.45 : 0;
    const wide = w >= d;
    const [long, short] = [Math.max(w, d) / 2 + out, Math.min(w, d) / 2 + out];
    const place = (a: number, y: number, b: number) => (wide ? point(a, y, b) : point(-b, y, a));
    const ridge = long - (random() < 0.55 ? 0.06 : 0.8) * short;
    const top = base + tall;
    const low = i < houses ? eave - 0.2 : base - 0.5;
    const [p, q] = [place(-ridge, top, 0), place(ridge, top, 0)];
    const [a, b, e, f] = [place(-long, low, short), place(long, low, short), place(long, low, -short), place(-long, low, -short)];
    // Here the uv counts from 0 at the foot to 1 at the ridge.
    const rise = [[0, 0], [1, 0], [1, 1], [0, 1]];
    faces.add([a, b, q, p], colour, rise);
    faces.add([e, f, p, q], colour, rise);
    faces.add([b, e, q], colour, rise);
    faces.add([f, a, p], colour, rise);
    faces.piece(Math.atan2(x - cx, cz - z));
  }
  return faces.geometry();
}

const SIDES = 3;

/** Two trees per clump, more than 300 m away, each a cone with rounded shading. The `tint` alpha is 1 for spruce, 0 for trees that drop their leaves. */
export function treeGeometry(data: Data): BufferGeometry {
  const [cx, cz] = meta.middle as [number, number];
  const count = (data.clumps.length / 3) * 2;
  const position = new Float32Array(count * (SIDES + 1) * 3);
  const normal = new Int8Array(count * (SIDES + 1) * 4);
  const tint = new Uint8Array(count * (SIDES + 1) * 4);
  const index = new Uint32Array(count * SIDES * 3);
  const random = seeded(5);
  const pieces: Piece[] = [];
  let v = 0;
  let o = 0;
  for (let i = 0; i < count; i++) {
    const k = Math.floor(i / 2) * 3;
    const spruce = random() < 0.36;
    const x = cx + data.clumps[k]! / 4 + (random() - 0.5) * 14;
    const z = cz + data.clumps[k + 1]! / 4 + (random() - 0.5) * 14;
    const y = data.clumps[k + 2]! / 10;
    const tall = spruce ? 9 + random() * 7 : 7 + random() * 5;
    const wide = spruce ? 2.6 + random() * 1.4 : 4 + random() * 2.6;
    const look = [0, 0, random() * 255, spruce ? 255 : 0];
    const turn = random() * 6;
    const top = v;
    position.set([x, y + tall, z], v * 3);
    normal.set([0, 127, 0], v * 4);
    tint.set(look, v++ * 4);
    for (let j = 0; j < SIDES; j++) {
      const angle = turn - (j / SIDES) * 2 * Math.PI;
      position.set([x + Math.cos(angle) * wide, y - 0.6, z + Math.sin(angle) * wide], v * 3);
      normal.set([Math.cos(angle) * 112, 60, Math.sin(angle) * 112], v * 4);
      tint.set(look, v++ * 4);
      index.set([top, top + 1 + j, top + 1 + ((j + 1) % SIDES)], o);
      o += 3;
    }
    pieces.push({ angle: Math.atan2(x - cx, cz - z), from: o - SIDES * 3, to: o });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 4, true));
  geometry.setAttribute("tint", new BufferAttribute(tint, 4, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.userData.pieces = pieces;
  return geometry;
}

export { meta };
