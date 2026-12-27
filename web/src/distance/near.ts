import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from "three/webgpu";
import meta from "../../../data/distance/shape.json";
import { seeded } from "../world/random";
import type { Piece } from "./arc";
import { bends } from "./lie";

/*
 * The first blocks beyond campus with their real roofs and outlines, and the fences between them.
 * `data/distance_near.py` writes the numbers. Windows, doors, colours and chimneys are made up here.
 */

/** Kinds of building. What is none of these is a hall: a school, shop or church. */
const SHED = 0, HOUSE = 1, FLATS = 2, HOSPITAL = 4;

/** What the shader paints on a face; the alpha of its `tint` holds the number. */
export const LOOK = { roof: 0, stucco: 1, siding: 2, brick: 3, flats: 4, hall: 5, teal: 6, redframes: 7, checks: 8, fence: 9, plain: 10, parkade: 11 };
export const LOOK_STEP = 20;

export interface Near {
  blocks: number;
  places: Int16Array;
  doors: Int16Array;
  roofs: Int16Array;
  lines: Int16Array;
  steps: Int16Array;
  fence: Int16Array;
  counts: Uint8Array;
  sizes: Uint8Array;
  roofCount: number;
}

type Counts = typeof meta.laptop.near;

/** Unpacks what `pack` in data/distance_near.py wrote. Returns the place after the last byte as well. */
export function readNear(bytes: Uint8Array, start: number, n: Counts): { near: Near; end: number } {
  let at = start;
  // Numbers of two bytes come as all low bytes, then all high ones.
  const shorts = (count: number) => {
    const out = new Int16Array(count);
    for (let i = 0; i < count; i++) out[i] = bytes[at + i]! | (bytes[at + count + i]! << 8);
    at += count * 2;
    return out;
  };
  const small = (count: number) => bytes.subarray(at, (at += count));
  const near: Near = {
    blocks: n.blocks, roofCount: n.roofs,
    places: shorts(n.blocks * 3), doors: shorts(n.blocks * 4), roofs: shorts(n.roofPoints * 3), lines: shorts(n.linePoints * 3),
    steps: shorts(n.steps * 7), fence: shorts(n.fence * 6), counts: small(n.blocks * 4), sizes: small(n.roofs + n.lines),
  };
  return { near, end: at };
}

type P3 = [number, number, number];
type V4 = [number, number, number, number];

/** Grows as faces come in. `more` is the place in the row of bays, the height of the eaves, the way to the door in half widths, and a random number. */
class Skin {
  private room = 4096;
  private position = new Float32Array(this.room * 3);
  private normal = new Int8Array(this.room * 4);
  private tint = new Uint8Array(this.room * 4);
  private uv = new Float32Array(this.room * 2);
  private more = new Float32Array(this.room * 4);
  private v = 0;
  readonly index: number[] = [];

  point(p: P3, n: P3, tint: V4, u: number, v: number, more: V4): number {
    if (this.v === this.room) this.grow();
    const i = this.v++;
    this.position.set(p, i * 3);
    this.normal.set([n[0] * 127, n[1] * 127, n[2] * 127], i * 4);
    this.tint.set(tint, i * 4);
    this.uv.set([u, v], i * 2);
    this.more.set(more, i * 4);
    return i;
  }

  /** An upright wall between two points, seen from the right-hand side of the way from a to b. */
  wall(a: P3, b: P3, lowA: number, lowB: number, tint: V4, foot: number, u: [number, number], more: [V4, V4]): void {
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n: P3 = [-(b[2] - a[2]) / length, 0, (b[0] - a[0]) / length];
    const s = this.point([a[0], lowA, a[2]], n, tint, u[0], lowA - foot, more[0]);
    this.point([b[0], lowB, b[2]], n, tint, u[1], lowB - foot, more[1]);
    this.point(b, n, tint, u[1], b[1] - foot, more[1]);
    this.point(a, n, tint, u[0], a[1] - foot, more[0]);
    this.index.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }

  /** A box without a bottom, and without its back when that touches a wall: middle of its foot, half its sides along and across a direction, and its height. */
  box([x, y, z]: P3, [dx, dz]: readonly [number, number], half: number, deep: number, high: number, tint: V4, back = true): void {
    const at = (u: number, v: number): P3 => [x + dx * u - dz * v, y + high, z + dz * u + dx * v];
    const plan = [at(-half, deep), at(half, deep), at(half, -deep), at(-half, -deep)];
    const none: V4 = [0, 99, 9, 0];
    plan.forEach((a, k) => (back || k !== 2) && this.wall(a, plan[(k + 1) % 4]!, y, y, tint, y, [0, 1], [none, none]));
    const s = plan.map((p) => this.point(p, [0, 1, 0], tint, p[0], p[2], none))[0]!;
    this.index.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }

  geometry(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(this.position.slice(0, this.v * 3), 3));
    geometry.setAttribute("normal", new BufferAttribute(this.normal.slice(0, this.v * 4), 4, true));
    geometry.setAttribute("tint", new BufferAttribute(this.tint.slice(0, this.v * 4), 4, true));
    geometry.setAttribute("uv", new BufferAttribute(this.uv.slice(0, this.v * 2), 2));
    geometry.setAttribute("more", new BufferAttribute(this.more.slice(0, this.v * 4), 4));
    geometry.setIndex(this.index);
    return geometry;
  }

  private grow(): void {
    this.room *= 2;
    const larger = <T extends Float32Array | Int8Array | Uint8Array>(old: T): T => {
      const next = new (old.constructor as { new (n: number): T })(old.length * 2);
      next.set(old as never);
      return next;
    };
    this.position = larger(this.position);
    this.normal = larger(this.normal);
    this.tint = larger(this.tint);
    this.uv = larger(this.uv);
    this.more = larger(this.more);
  }
}

/** Roots of linear colours, 0 to 255, as everywhere. */
const SHINGLES = [[92, 84, 78], [80, 78, 78], [104, 90, 78], [72, 66, 64], [112, 104, 96], [96, 74, 66], [84, 88, 92]];
const SIDING = [[196, 188, 170], [178, 166, 146], [208, 204, 196], [160, 150, 138], [170, 176, 178], [146, 120, 104], [186, 170, 140], [128, 138, 132], [150, 162, 172]];
const BRICK = [[134, 92, 74], [150, 108, 86], [120, 88, 76], [168, 142, 116]];
const LARGE = [[168, 158, 144], [150, 146, 142], [186, 180, 168], [160, 128, 108], [130, 136, 142]];
const GRAVEL = [[136, 132, 126], [150, 146, 140], [120, 116, 112]];
const TEAL = [106, 168, 150], SAND = [186, 164, 140], METAL = [206, 208, 210], CONCRETE = [150, 146, 140], CEDAR = [122, 102, 84];

/** Metres of wall for each bay of windows. */
const BAY = [99, 3.5, 3.6, 5, 9];

/** `ground` is the height of the ground as drawn, which the fences follow. */
export function nearGeometry(data: Near, ground: (x: number, z: number) => number): BufferGeometry {
  const [cx, cz] = meta.middle as [number, number];
  const skin = new Skin();
  const pieces: Piece[] = [];
  const random = seeded(29);
  const { blocks: n, places, doors, counts, sizes, steps } = data;
  const pick = (colours: number[][]) => {
    const shade = 0.9 + random() * 0.2;
    return colours[Math.floor(random() * colours.length)]!.map((c) => Math.min(c * shade, 255));
  };
  const paint = (colour: readonly number[], look: number): V4 => [colour[0]!, colour[1]!, colour[2]!, look * LOOK_STEP];
  let [ring, roofAt, lineAt, line, step] = [0, 0, 0, data.roofCount, 0];
  /** The next ring of points, in world metres. */
  const points = (from: Int16Array, at: number, size: number, [x, y, z]: P3): P3[] => {
    const total = from.length / 3;
    let [a, b, c] = [0, 0, 0];
    return Array.from({ length: size }, (_, i) => {
      a += from[at + i]!;
      b += from[total + at + i]!;
      c += from[2 * total + at + i]!;
      return [x + a / 20, y + b / 20, z + c / 20];
    });
  };

  for (let i = 0; i < n; i++) {
    const from = skin.index.length;
    const origin: P3 = [cx + places[i]!, places[n * 2 + i]! / 20, cz + places[n + i]!];
    const foot = origin[1];
    const [kind, planes, lines, walls] = [counts[i]!, counts[n + i]!, counts[n * 2 + i]!, counts[n * 3 + i]!];
    const luck = random();
    const cover = pick(kind <= HOUSE ? SHINGLES : GRAVEL);
    const look = kind <= HOUSE ? (luck < 0.45 ? LOOK.siding : luck < 0.82 ? LOOK.stucco : LOOK.brick) : kind === FLATS ? LOOK.flats : LOOK.hall;
    const colour = pick(kind === FLATS && luck < 0.4 ? BRICK : kind >= FLATS ? LARGE : look === LOOK.brick ? BRICK : SIDING);
    let highest: P3 = [0, -Infinity, 0];
    let middle: P3 = [0, 0, 0];

    for (let k = 0; k < planes; k++) {
      const outline = points(data.roofs, roofAt, sizes[ring]!, origin);
      roofAt += sizes[ring++]!;
      const normal = slope(outline);
      // Along the eaves, and up the slope.
      const flat = Math.hypot(normal[0], normal[2]);
      const [ax, az] = flat > 0.05 ? [-normal[2] / flat, normal[0] / flat] : [1, 0];
      const tint = paint(cover, LOOK.roof);
      const start = outline.map((p) => skin.point(p, normal, tint, p[0] * ax + p[2] * az, flat > 0.05 ? p[1] / flat : p[2] * ax - p[0] * az, [0, 99, 9, luck]))[0]!;
      const flatly = outline.map((p) => new Vector2(p[0], -p[2]));
      for (const [a, b, c] of ShapeUtils.triangulateShape(flatly, []) as P3[]) {
        // Slivers, rounded to 5 cm, can turn over.
        const up = ShapeUtils.area([flatly[a]!, flatly[b]!, flatly[c]!]) >= 0;
        skin.index.push(start + a, start + (up ? b : c), start + (up ? c : b));
      }
      for (const p of outline) if (p[1] > highest[1]) [highest, middle] = [p, outline.reduce<P3>((s, q) => [s[0] + q[0] / outline.length, 0, s[2] + q[2] / outline.length], [0, 0, 0])];
    }

    /** The hospital's own colours: sand-coloured brick for the wings in the west, sheet metal on top, teal for the rest. */
    const dress = (x: number, z: number, low: number, top: number): V4 => {
      if (kind !== HOSPITAL) return paint(colour, look);
      if (low - foot > 15) return paint(METAL, LOOK.checks);
      if (top - foot < 13) return paint(CONCRETE, LOOK.parkade);
      return x < -1394 && z < 392 ? paint(SAND, LOOK.redframes) : paint(TEAL, LOOK.teal);
    };
    const door = [0, 1, 2, 3].map((k) => doors[n * k + i]! / 20 + origin[k % 2 ? 2 : 0]) as V4;
    const hasDoor = door[0] !== door[2] || door[1] !== door[3];
    const bays = (length: number) => Math.max(Math.round(length / BAY[kind]!), length > BAY[kind]! * 0.55 ? 1 : 0);

    for (let k = 0; k < lines; k++) {
      const outline = points(data.lines, lineAt, sizes[line]!, origin);
      lineAt += sizes[line++]!;
      for (const [a, b] of runs(outline)) {
        const [p, q] = [outline[a]!, outline[b]!];
        const length = Math.hypot(q[0] - p[0], q[2] - p[2]);
        const [ux, uz] = [(q[0] - p[0]) / length, (q[2] - p[2]) / length];
        const tint = dress((p[0] + q[0]) / 2, (p[2] + q[2]) / 2, foot, Math.max(p[1], q[1]));
        const eaves = Math.min(p[1], q[1]) - foot;
        const front = hasDoor && Math.hypot(p[0] - door[0], p[2] - door[1]) < 0.4 && Math.hypot(q[0] - door[2], q[2] - door[3]) < 0.4;
        const wide = kind === SHED ? (length > 5.4 ? 4.9 : Math.min(2.7, length - 0.3)) : kind === HOUSE ? 0.95 : 1.9;
        // Doors of houses stand between two windows, garage doors in the middle.
        const at = kind === SHED ? length / 2 : length * (length > 6 ? (Math.floor(bays(length) / 2) || 0.5) / Math.max(bays(length), 1) : 0.5);
        const more = (r: P3): [number, V4] => {
          const s = (r[0] - p[0]) * ux + (r[2] - p[2]) * uz;
          return [s, [(s / length) * bays(length), eaves, front ? (s - at) / (wide / 2) : 9, luck]];
        };
        for (let m = a; m < b; m++) {
          const [r, t] = [outline[m]!, outline[m + 1]!];
          if (Math.hypot(t[0] - r[0], t[2] - r[2]) < 0.05) continue;
          const [[s0, m0], [s1, m1]] = [more(r), more(t)];
          skin.wall(r, t, foot - 1.5, foot - 1.5, tint, foot, [s0, s1], [m0, m1]);
        }
        if (front && kind === HOUSE) skin.box([p[0] + ux * at - uz * 0.7, foot - 0.4, p[2] + uz * at + ux * 0.7], [ux, uz], 0.9, 0.7, 0.55, paint(CONCRETE, LOOK.plain), false);
      }
    }
    for (let k = 0; k < walls; k++, step++) {
      const v = (m: number) => steps[(steps.length / 7) * m + step]! / 20;
      const [p, q, low] = [[origin[0] + v(0), foot + v(1), origin[2] + v(2)] as P3, [origin[0] + v(3), foot + v(4), origin[2] + v(5)] as P3, foot + v(6)];
      const length = Math.hypot(q[0] - p[0], q[2] - p[2]);
      const count = Math.min(p[1], q[1]) - low > 2.3 && kind !== SHED ? bays(length) : 0;
      const eaves = Math.min(p[1], q[1]) - foot;
      // Where a slope dips below its neighbour, the wall ends.
      skin.wall(p, q, Math.min(low - 0.1, p[1]), Math.min(low - 0.1, q[1]), dress((p[0] + q[0]) / 2, (p[2] + q[2]) / 2, low, p[1]), foot, [0, length], [[0, eaves, 9, luck], [count, eaves, 9, luck]]);
    }
    if (kind === HOUSE && random() < 0.55) {
      const [x, z] = [highest[0] * 0.8 + middle[0] * 0.2, highest[2] * 0.8 + middle[2] * 0.2];
      skin.box([x, highest[1] - 1.4, z], [1, 0], 0.42, 0.32, 2.3, paint(pick(BRICK), LOOK.plain));
    }
    pieces.push({ angle: Math.atan2(origin[0] - cx, -(origin[2] - cz)), from, to: skin.index.length });
  }

  // The file cuts straight fences every 9 m, with the height of a coarser ground than the one drawn. Here each is one again, cut where the drawn ground bends.
  const panels = data.fence.length / 6;
  const end = (i: number, m: number) => [cx + data.fence[panels * m + i]! / 10, cz + data.fence[panels * (m + 1) + i]! / 10] as const;
  for (let i = 0, fences = 0; i < panels; i++, fences++) {
    const [x, z] = end(i, 0);
    let [x1, z1] = end(i, 3);
    for (; i + 1 < panels; i++) {
      const [[x2, z2], [x3, z3]] = [end(i + 1, 0), end(i + 1, 3)];
      const bend = Math.abs((x1 - x) * (z3 - z) - (z1 - z) * (x3 - x)) / Math.hypot(x3 - x, z3 - z);
      if (x2 !== x1 || z2 !== z1 || !(bend < 0.1) || Math.hypot(x3 - x, z3 - z) < Math.hypot(x1 - x, z1 - z)) break;
      [x1, z1] = [x3, z3];
    }
    const from = skin.index.length;
    const high = 1.65 + (fences % 3) * 0.06;
    const length = Math.hypot(x1 - x, z1 - z);
    const luck = random();
    const tint = paint(CEDAR.map((c) => c * (0.8 + 0.4 * luck)), LOOK.fence);
    const foot = (share: number) => ground(x + (x1 - x) * share, z + (z1 - z) * share);
    const post = (share: number): P3 => [x + (x1 - x) * share, foot(share) + high, z + (z1 - z) * share];
    let last = 0;
    for (const share of [...bends(foot, length), 1]) {
      const [p, q] = [post(last), post(share)];
      // Heights along the fence count from its own foot at either end.
      skin.wall(p, q, p[1] - high - 0.2, q[1] - high - 0.2, tint, p[1] - high, [last * length, share * length], [[0, high, 9, luck], [0, high + q[1] - p[1], 9, luck]]);
      last = share;
    }
    pieces.push({ angle: Math.atan2(x - cx, -(z - cz)), from, to: skin.index.length });
  }
  const geometry = skin.geometry();
  geometry.userData.pieces = pieces;
  return geometry;
}

/** Upward direction across a ring of points, which need not be quite flat. */
function slope(ring: P3[]): P3 {
  const n: P3 = [0, 0, 0];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  const length = Math.hypot(...n) * Math.sign(n[1] || 1);
  return [n[0] / length, n[1] / length, n[2] / length];
}

/** Stretches of a wall that go one way, as first and last point. */
function runs(line: P3[]): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  let way: number | null = null;
  for (let i = 0; i < line.length - 1; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    if (Math.hypot(b[0] - a[0], b[2] - a[2]) < 0.05) continue;
    const turn = Math.atan2(b[2] - a[2], b[0] - a[0]);
    if (way !== null && Math.abs(Math.atan2(Math.sin(turn - way), Math.cos(turn - way))) > 0.12) {
      out.push([start, i]);
      [start, way] = [i, null];
    }
    way ??= turn;
  }
  if (way !== null) out.push([start, line.length - 1]);
  return out;
}
