import { ramps, steps } from "../../../data/osm/streets.json";
import type { Nav } from "../nav";
import { Line } from "../streets/lines";
import type { GroundKind } from "../world/ground";

/** Where people can walk: ways between real doors, and how much room there is beside them. Plain numbers. */

export type KindAt = (x: number, z: number) => GroundKind;

/** Metres between the points of a track. */
export const STEP = 1;
const [BAD, HARD, GRASS, ROAD] = [0, 1, 2, 3];
const UNDERFOOT: Record<GroundKind, number> = { sidewalk: HARD, concrete: HARD, path: HARD, paved: HARD, gravel: HARD, grass: GRASS, road: ROAD, building: BAD, water: BAD };
export const CROSSING = 1;
export const STAIRS = 2;
/** Half a body plus a little air. */
const SHOULDER = 0.32;
const REACH = 2.5;
const SLICE = 0.25;
const SLICES = (2 * REACH) / SLICE + 1;
/** Metres that people draw together sideways for each metre they walk. */
const GATHER = 0.15;
/** A walk stays closer than this to the bare path it is made from: corners get round, walls push it aside, doors stand off the map's. */
export const ASTRAY = 8;

/**
 * Low walls beside steps and walls of sunken ways, by squares of 8 m. The map of the ground does not show them.
 * `from` and `to` say whether one can walk around that end.
 */
interface Wall { x: number; z: number; dx: number; dz: number; long: number; from: boolean; to: boolean }
const SQUARE = 8;
/** From the middle of a wall to the middle of a body beside it. */
const CLEAR = 0.38;
/** The same for the middle of a walk, which people leave a little to both sides. */
const WIDE = 0.55;
/** Closer than this a body is in the wall. Nobody walks where two walls leave less than twice as much. */
const TIGHT = 0.31;
/** Finer than SLICE, because two friends just fit between the walls of the narrowest steps. */
const FINE = 0.125;
/** How often a walk is led around walls before it stays as it is. */
const TRIES = 12;
const squareOf = (x: number, z: number) => (Math.floor(x / SQUARE) + 4096) * 8192 + Math.floor(z / SQUARE) + 4096;
const walls = new Map<number, Wall[]>();
/** `off`: metres to the left of the line. `stands`: whether the wall is there between a corner and the next. `fixed`: nobody can walk around where the line begins. */
function wall(p: number[], off: number, stands: (corner: number) => boolean, fixed = false): void {
  const line = new Line(p);
  const ends = line.corners.map((c) => {
    const { x, z, lx, lz } = line.spot(c);
    return [x + lx * off, z + lz * off] as const;
  });
  const last = ends.length - 2;
  for (let i = 0; i <= last; i++) {
    if (!stands(i)) continue;
    const [[x, z], [bx, bz]] = [ends[i]!, ends[i + 1]!];
    const piece = { x, z, dx: bx - x, dz: bz - z, long: Math.hypot(bx - x, bz - z), from: i === 0 ? !fixed : !stands(i - 1), to: i === last || !stands(i + 1) };
    const far = REACH + 1.5;
    for (let c = Math.floor((Math.min(x, bx) - far) / SQUARE); c * SQUARE <= Math.max(x, bx) + far; c++) for (let r = Math.floor((Math.min(z, bz) - far) / SQUARE); r * SQUARE <= Math.max(z, bz) + far; r++) {
      const square = squareOf(c * SQUARE, r * SQUARE);
      if (!walls.get(square)?.push(piece)) walls.set(square, [piece]);
    }
  }
}
for (const { p, w } of steps) for (const side of [1, -1]) wall(p, side * (w / 2 + 0.11), () => true);
for (const { p, w, f, l, r } of ramps) for (const [side, top] of [[1, l], [-1, r]] as const) wall(p, side * (w / 2 + 0.15), (i) => Math.max(top[i]! - f[i]!, top[i + 1]! - f[i + 1]!) >= 0.4);

/** The leaves of a door: how far out their free edge stands, and metres from the middle to each side, open and still on their way. */
const LEAF = { out: 1.21, sides: [1.165, 0.85] };
/** Doors whose leaves are among the walls. */
const hung = new Set<string>();
/** Walks lead around the open leaves of a door. Whoever comes in fast meets them half open, so the way between them is narrower. */
function hang({ x, z, facing }: Door): void {
  const key = `${x},${z}`;
  if (hung.has(key)) return;
  hung.add(key);
  const a = (facing * Math.PI) / 180, [ox, oz] = [Math.sin(a), -Math.cos(a)];
  for (const side of LEAF.sides.flatMap((s) => [-s, s])) {
    const [px, pz] = [x - oz * side, z + ox * side];
    wall([px, pz, px + ox * LEAF.out, pz + oz * LEAF.out], 0, () => true, true);
  }
}

export interface Door {
  place: string;
  node: number;
  x: number;
  z: number;
  /** Compass degrees when walking out. */
  facing: number;
}

/** One walk in the open air, a point every metre. `low` and `high` say how far left (-) and right (+) of it people may be. */
export interface Track {
  id: number;
  x: Float32Array;
  z: Float32Array;
  low: Float32Array;
  high: Float32Array;
  flags: Uint8Array;
  length: number;
  /** Height of the floor for walks that are not on the ground, such as a platform. */
  y?: Float32Array;
}

interface Tree {
  /** For each node, the edge to take towards the place, or -1. */
  next: Int32Array;
  cost: Float64Array;
}

/** Hands out the cheapest node first. Two lists of plain numbers, so a search leaves nothing behind. */
class Heap {
  size = 0;
  private readonly costs: number[] = [];
  private readonly nodes: number[] = [];

  get least(): number {
    return this.costs[0]!;
  }

  push(cost: number, node: number): void {
    const { costs, nodes } = this;
    let i = this.size++;
    for (; i > 0; ) {
      const up = (i - 1) >> 1;
      if (costs[up]! <= cost) break;
      costs[i] = costs[up]!;
      nodes[i] = nodes[up]!;
      i = up;
    }
    costs[i] = cost;
    nodes[i] = node;
  }

  pop(): number {
    const { costs, nodes } = this;
    const top = nodes[0]!, n = --this.size;
    const cost = costs[n]!, node = nodes[n]!;
    let i = 0;
    for (let child = 1; child < n; child = 2 * i + 1) {
      if (child + 1 < n && costs[child + 1]! < costs[child]!) child++;
      if (costs[child]! >= cost) break;
      costs[i] = costs[child]!;
      nodes[i] = nodes[child]!;
      i = child;
    }
    costs[i] = cost;
    nodes[i] = node;
    return top;
  }
}

export class Ways {
  readonly doors = new Map<string, Door[]>();
  private readonly doorAt = new Map<number, Door>();
  private readonly trees = new Map<string, Tree>();
  private readonly heap = new Heap();
  private readonly tracks = new Map<string, Track[]>();
  private made = 0;
  // Working space, kept because a way is worked out in most frames while people set off. `line` holds x, z and flag of each corner.
  private readonly line: number[] = [];
  private corners = 0;
  private readonly xs: number[] = [];
  private readonly zs: number[] = [];
  private readonly marks: number[] = [];
  private low = new Float32Array(512);
  private high = new Float32Array(512);
  private crossing = new Uint8Array(512);
  /** Direction to the right at each point: x and z. */
  private rights = new Float32Array(1024);
  /** Points that were moved around a wall. */
  private bent = new Uint8Array(512);
  private readonly under = new Uint8Array(SLICES);
  private readonly found = new Float64Array(2);
  // Fractions go from one function to the next through these lists: handed over as such, each could leave a small object behind.
  /** A stretch of a walk: x and z of both ends. */
  private readonly ends = new Float64Array(4);
  /** Where that stretch comes closest to a wall: the distance, that point of the walk, and how far along the wall it is. Last the least of several distances. */
  private readonly gap = new Float64Array(5);
  /** The walls that matter at a point. */
  private readonly close: Wall[] = [];
  private readonly spot = { x: 0, z: 0, dx: 0, dz: 0 };
  /** Cost of each path per metre: people keep off lawns unless the way round is much longer. */
  private readonly effort: Float32Array;
  /** New walks that may still be worked out now. The owner refills it every frame, so no frame has too much to do. */
  budget = Infinity;

  constructor(private readonly nav: Nav, private readonly kindAt: KindAt, places: Iterable<string>) {
    for (const place of places) {
      const doors = nav.entrances(place)
        .filter((d) => !d.private && !d.guess && d.kind !== "service" && d.kind !== "inside" && d.kind !== "parking")
        // The nearest wall is where a person goes in; the map's door may stand a little off it.
        .map((d) => ({ place, node: d.node, x: d.wall[0], z: d.wall[1], facing: d.facing, off: Math.hypot(d.wall[0] - d.x, d.wall[1] - d.z) }))
        .filter((d) => d.off < 4);
      if (!doors.length) continue;
      this.doors.set(place, doors);
      for (const door of doors) this.doorAt.set(door.node, door), hang(door);
    }
    this.effort = Float32Array.from(nav.edges, (e) => {
      const [a, b] = [nav.nodes[e.a]!, nav.nodes[e.b]!];
      const points = [[a.x, a.z], ...(e.pts ?? []), [b.x, b.z]] as [number, number][];
      let [soft, all] = [0, 0];
      for (let i = 1; i < points.length; i++) {
        const [[ax, az], [bx, bz]] = [points[i - 1]!, points[i]!];
        const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 3);
        for (let k = 0; k < steps; k++, all++) if (kindAt(ax + ((bx - ax) * (k + 0.5)) / steps, az + ((bz - az) * (k + 0.5)) / steps) === "grass") soft++;
      }
      return 1 + (all ? (soft / all) * 3 : 0);
    });
  }

  /** The ground has changed, so every walk is worked out again when somebody wants it. */
  forget(): void {
    this.tracks.clear();
  }

  /**
   * The parts of a walk between two places that are in the open air. Empty when there is no walk people would take, or when
   * it is not made yet and stays more than `reach` metres away from x, z: near the edge of campus hardly any comes close.
   */
  between(from: string, to: string, start: number, indoors: boolean, x = 0, z = 0, reach = Infinity): Track[] {
    const doors = this.doors.get(from);
    if (!doors || from === to) return [];
    const door = doors[start % doors.length]!;
    const key = `${door.node}>${to}${indoors ? "i" : ""}`;
    let found = this.tracks.get(key);
    if (!found) {
      if (reach < Infinity && !this.comes(door.node, this.tree(to, indoors), x, z, reach + ASTRAY)) return [];
      if (this.budget-- <= 0) return [];
      if (this.tracks.size > 900) this.tracks.clear();
      this.tracks.set(key, (found = this.follow(door.node, this.tree(to, indoors))));
    }
    return found;
  }

  /** Every node's best way to a place. Roads and bridge decks are not for walking here; bitter cold makes corridors attractive. */
  private tree(place: string, indoors: boolean): Tree {
    const key = `${place}${indoors ? "i" : ""}`;
    const known = this.trees.get(key);
    if (known) return known;
    const { nodes, edges, near } = this.nav;
    const cost = new Float64Array(nodes.length).fill(Infinity);
    const next = new Int32Array(nodes.length).fill(-1);
    const { heap } = this;
    for (const door of this.doors.get(place) ?? []) if (cost[door.node] !== 0) cost[door.node] = 0, heap.push(0, door.node);
    while (heap.size) {
      const c = heap.least, node = heap.pop();
      if (c > cost[node]!) continue;
      for (const i of near[node]!) {
        const e = edges[i]!;
        const other = e.a === node ? e.b : e.a;
        let weight = e.m * this.effort[i]!;
        if (e.layer || nodes[e.a]!.layer || nodes[e.b]!.layer) weight = e.m * 3 + 40;
        else if (e.in !== undefined) weight = e.on === "elevator" ? 50 : e.m * (indoors ? 0.45 : 1.15) * (e.kind === "stairs" ? 1.6 : 1);
        else if (e.on === "road") weight = e.m * 25 + 60;
        else if (e.on === "parking") weight = e.m * 2.5;
        else if (e.kind === "stairs") weight *= 1.6;
        if (c + weight < cost[other]!) {
          cost[other] = c + weight;
          next[other] = i;
          heap.push(c + weight, other);
        }
      }
    }
    const tree = { next, cost };
    this.trees.set(key, tree);
    return tree;
  }

  /** Whether the bare path from a door to a place comes this close to x, z. */
  private comes(start: number, tree: Tree, x: number, z: number, reach: number): boolean {
    const { nodes, edges } = this.nav;
    for (let node = start, steps = 0; tree.next[node]! >= 0 && steps < 900; steps++) {
      const e = edges[tree.next[node]!]!, a = nodes[e.a]!, b = nodes[e.b]!, bends = e.pts?.length ?? 0;
      let ax = a.x, az = a.z;
      for (let i = 0; i <= bends; i++) {
        const bx = i < bends ? e.pts![i]![0] : b.x, bz = i < bends ? e.pts![i]![1] : b.z;
        const wide = bx - ax, deep = bz - az;
        const t = Math.min(Math.max(((x - ax) * wide + (z - az) * deep) / (wide * wide + deep * deep || 1), 0), 1);
        const ox = ax + wide * t - x, oz = az + deep * t - z;
        if (ox * ox + oz * oz < reach * reach) return true;
        ax = bx;
        az = bz;
      }
      node = e.a === node ? e.b : e.a;
    }
    return false;
  }

  private follow(start: number, tree: Tree): Track[] {
    const { nodes, edges } = this.nav;
    const out: Track[] = [];
    this.corners = 0;
    let begun = start;
    let spoiled = false;
    const finish = (end: number) => {
      if (!spoiled && this.corners > 1) {
        const from = this.doorAt.get(begun), to = this.doorAt.get(end);
        const track = from && to && this.make(from, to);
        if (track) out.push(track);
      }
      this.corners = 0;
      spoiled = false;
      begun = end;
    };
    for (let node = start, steps = 0; tree.next[node]! >= 0 && steps < 900; steps++) {
      const e = edges[tree.next[node]!]!;
      const other = e.a === node ? e.b : e.a;
      const open = e.in === undefined && e.kind !== "indoor" && !e.layer && !nodes[node]!.layer && !nodes[other]!.layer;
      if (!open) {
        finish(node);
        begun = other;
      } else {
        if (e.on === "road" && e.m > 6) spoiled = true;
        const flag = e.on === "crossing" || e.on === "road" ? CROSSING : e.kind === "stairs" ? STAIRS : 0;
        const a = nodes[node]!, b = nodes[other]!;
        const bends = e.pts?.length ?? 0;
        this.corner(this.corners++, a.x, a.z, flag);
        for (let i = 0; i < bends; i++) {
          const bend = e.pts![e.a === node ? i : bends - 1 - i]!;
          this.corner(this.corners++, bend[0], bend[1], flag);
        }
        this.corner(this.corners++, b.x, b.z, flag);
      }
      node = other;
      if (tree.next[node]! < 0) finish(node);
    }
    return out;
  }

  private corner(i: number, x: number, z: number, flag: number): void {
    this.line[i * 3] = x;
    this.line[i * 3 + 1] = z;
    this.line[i * 3 + 2] = flag;
  }

  /** A point straight out from a door, or behind its wall. */
  private beside(i: number, d: Door, out: number): void {
    const a = (d.facing * Math.PI) / 180;
    this.corner(i, d.x + Math.sin(a) * out, d.z - Math.cos(a) * out, 0);
  }

  /** Evens the line out to a point per metre, rounds its corners, and measures the room to each side. */
  private make(from: Door, to: Door): Track | null {
    const { line, xs, zs, marks } = this;
    // Doors: begin and end behind the wall, so people come out of it and go into it. The first and last corner were the doors themselves.
    const inner = this.corners - 2;
    for (let i = (inner + 1) * 3 - 1; i >= 3; i--) line[i + 3] = line[i]!;
    this.beside(0, from, -0.9);
    this.beside(1, from, 1.2);
    this.beside(inner + 2, to, 1.2);
    this.beside(inner + 3, to, -0.9);
    let long = 0;
    for (let i = 3; i < (inner + 4) * 3; i += 3) {
      const wide = line[i]! - line[i - 3]!, deep = line[i + 1]! - line[i - 2]!;
      long += Math.sqrt(wide * wide + deep * deep);
    }
    // A whole number of steps, so the last point lies as far behind its door as the first.
    const count = Math.round(long / STEP);
    const step = long / count;
    let n = 0;
    let carry = 0;
    for (let i = 3; i < (inner + 4) * 3; i += 3) {
      const ax = line[i - 3]!, az = line[i - 2]!, wide = line[i]! - ax, deep = line[i + 1]! - az;
      const length = Math.sqrt(wide * wide + deep * deep);
      for (; carry <= length && n < count; carry += step) {
        const t = length ? carry / length : 0;
        xs[n] = ax + wide * t;
        zs[n] = az + deep * t;
        marks[n++] = line[i + 2]!;
      }
      carry -= length;
    }
    if (count < 11) return null;
    xs[n] = line[(inner + 3) * 3]!;
    zs[n] = line[(inner + 3) * 3 + 1]!;
    marks[n++] = 0;
    const track: Track = {
      id: this.made++, x: new Float32Array(n), z: new Float32Array(n), low: new Float32Array(n), high: new Float32Array(n),
      flags: new Uint8Array(n), length: (n - 1) * STEP,
    };
    for (let i = 0; i < n; i++) {
      const reach = Math.min(2, i, n - 1 - i);
      let x = 0, z = 0;
      for (let k = i - reach; k <= i + reach; k++) x += xs[k]!, z += zs[k]!;
      track.x[i] = x / (2 * reach + 1);
      track.z[i] = z / (2 * reach + 1);
      track.flags[i] = marks[i]!;
    }
    if (this.bent.length < n) this.bent = new Uint8Array(2 * n);
    this.bent.fill(0, 0, n);
    // Even spacing cuts the new corners a little, so look again after it.
    for (let k = 0; k < 4 && this.round(track); k++) if (k < 3) this.even(track);
    return this.measure(track) ? track : null;
  }

  /**
   * Leads a walk around the ends of walls: a path that crosses the foot of steps, or turns onto them, would cut through their sides.
   * Where two walls leave less than twice WIDE each push spoils the other, so the second half of the tries shares them out: the walk settles in the middle.
   * True when it moved something.
   */
  private round(track: Track): boolean {
    const { x, z } = track;
    const last = x.length - 3;
    const { gap, ends } = this;
    let any = false;
    for (let tries = 0, moved = true; moved && tries < TRIES; tries++) {
      moved = false;
      for (let i = 1; i <= last; i++) {
        const near = walls.get(squareOf(x[i]!, z[i]!));
        if (!near) continue;
        let mx = 0, mz = 0, pushes = 0;
        for (let k = 0; k < near.length; k++) {
          const w = near[k]!;
          ends[0] = x[i]!, ends[1] = z[i]!, ends[2] = x[i + 1]!, ends[3] = z[i + 1]!;
          if (this.far(w)) continue;
          this.approach(w);
          if (gap[0]! >= WIDE) continue;
          // The points in a doorway stay where they are, so there is nothing to gain when one of those is the nearest.
          if ((i === 1 && Math.abs(gap[1]! - x[1]!) + Math.abs(gap[2]! - z[1]!) < 0.05) || (i === last && Math.abs(gap[1]! - x[i + 1]!) + Math.abs(gap[2]! - z[i + 1]!) < 0.05)) continue;
          const ux = w.dx / w.long, uz = w.dz / w.long;
          const on = gap[3]!;
          const back = w.to && (!w.from || on > w.long / 2);
          const end = back ? w.long - on : on;
          const wide = x[i + 1]! - x[i]!, deep = z[i + 1]! - z[i]!;
          let px = 0, pz = 0;
          const across = Math.abs(wide * uz - deep * ux) > 0.4 * Math.sqrt(wide * wide + deep * deep);
          if ((back ? w.to : w.from) && across && end < 1.5) {
            // Past the end. Here `past` is how far beyond it the walk goes already.
            const side = back ? 1 : -1;
            const past = ((gap[1]! - w.x) * ux + (gap[2]! - w.z) * uz - (back ? w.long : 0)) * side;
            px = ux * side * (WIDE - past);
            pz = uz * side * (WIDE - past);
          } else if (gap[0]! > 0.01) {
            const by = (WIDE - gap[0]!) / gap[0]!;
            px = (gap[1]! - w.x - ux * on) * by;
            pz = (gap[2]! - w.z - uz * on) * by;
          } else continue;
          moved = any = true;
          if (tries < TRIES / 2) this.shift(track, i, px, pz);
          else mx += px, mz += pz, pushes++;
        }
        if (pushes) this.shift(track, i, mx / pushes, mz / pushes);
      }
    }
    return any;
  }

  /** Spreads the points of each bent stretch evenly again, so nobody hurries or dawdles there. The rest stays where its marks belong. */
  private even(track: Track): void {
    const { bent } = this;
    const last = track.x.length - 2;
    for (let i = 2; i < last; i++) {
      if (!bent[i]) continue;
      let end = i;
      for (let k = i + 1; k < last && k <= end + 10; k++) if (bent[k]) end = k;
      const to = Math.min(end + 5, last);
      this.spread(track, Math.max(i - 5, 1), to);
      i = to;
    }
  }

  private spread({ x, z }: Track, first: number, last: number): void {
    const { xs, zs } = this;
    let long = 0;
    for (let i = first; i <= last; i++) {
      xs[i] = x[i]!;
      zs[i] = z[i]!;
      if (i > first) long += this.apart(i);
    }
    for (let k = first + 1, i = first + 1, from = 0, l = this.apart(i); k < last; k++) {
      const d = (long * (k - first)) / (last - first);
      for (; d > from + l && i < last; l = this.apart(i)) from += l, i++;
      const t = l ? (d - from) / l : 0;
      x[k] = xs[i - 1]! + (xs[i]! - xs[i - 1]!) * t;
      z[k] = zs[i - 1]! + (zs[i]! - zs[i - 1]!) * t;
    }
  }

  /** From a kept point to the one before it. */
  private apart(i: number): number {
    const wide = this.xs[i]! - this.xs[i - 1]!, deep = this.zs[i]! - this.zs[i - 1]!;
    return Math.sqrt(wide * wide + deep * deep);
  }

  /** Moves the stretch after point i, and its neighbours a little less. The first and last points lead straight through a door. */
  private shift({ x, z }: Track, i: number, mx: number, mz: number): void {
    for (let j = Math.max(i - 2, 2); j <= Math.min(i + 3, x.length - 3); j++) {
      const share = 1 - (Math.abs(j - i - 0.5) - 0.5) / 3;
      x[j]! += mx * share;
      z[j]! += mz * share;
      this.bent[j] = 1;
    }
  }

  /** Whether the stretch between `ends` is clearly further than WIDE from a wall. */
  private far(w: Wall): boolean {
    const { ends } = this;
    const more = WIDE + 0.01;
    return Math.min(ends[0]!, ends[2]!) - more > Math.max(w.x, w.x + w.dx) || Math.max(ends[0]!, ends[2]!) + more < Math.min(w.x, w.x + w.dx)
      || Math.min(ends[1]!, ends[3]!) - more > Math.max(w.z, w.z + w.dz) || Math.max(ends[1]!, ends[3]!) + more < Math.min(w.z, w.z + w.dz);
  }

  /** Fills `gap` for the stretch between `ends` and a wall. */
  private approach(w: Wall): void {
    const { gap, ends } = this;
    const ax = ends[0]!, az = ends[1]!;
    const wide = ends[2]! - ax, deep = ends[3]! - az;
    const across = wide * w.dz - deep * w.dx;
    if (Math.abs(across) > 1e-6) {
      const t = ((w.x - ax) * w.dz - (w.z - az) * w.dx) / across, on = ((w.x - ax) * deep - (w.z - az) * wide) / across;
      if (t >= 0 && t <= 1 && on >= 0 && on <= 1) {
        gap[0] = 0;
        gap[1] = ax + wide * t;
        gap[2] = az + deep * t;
        gap[3] = on * w.long;
        return;
      }
    }
    // They do not cross, so one of the four ends is closest.
    gap[0] = Infinity;
    const length = wide * wide + deep * deep || 1;
    for (let k = 0; k < 4; k++) {
      let on = k - 2, t = k;
      if (k < 2) on = Math.min(Math.max(((ax + wide * k - w.x) * w.dx + (az + deep * k - w.z) * w.dz) / (w.long * w.long), 0), 1);
      else t = Math.min(Math.max(((w.x + w.dx * on - ax) * wide + (w.z + w.dz * on - az) * deep) / length, 0), 1);
      const px = ax + wide * t, pz = az + deep * t;
      const ox = px - w.x - w.dx * on, oz = pz - w.z - w.dz * on;
      const off = Math.sqrt(ox * ox + oz * oz);
      if (off >= gap[0]!) continue;
      gap[0] = off;
      gap[1] = px;
      gap[2] = pz;
      gap[3] = on * w.long;
    }
  }

  /** Fills `close` with the walls that somebody could touch in any lane between the points beside this one. Returns how many. */
  private gather({ x, z }: Track, i: number, near: Wall[]): number {
    const { rights, close } = this;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let a = Math.max(i - 1, 0); a <= i + 1 && a < x.length; a++) {
      const wide = Math.abs(rights[a * 2]!) * (REACH + FINE) + CLEAR + 0.01, deep = Math.abs(rights[a * 2 + 1]!) * (REACH + FINE) + CLEAR + 0.01;
      left = Math.min(left, x[a]! - wide), right = Math.max(right, x[a]! + wide);
      top = Math.min(top, z[a]! - deep), bottom = Math.max(bottom, z[a]! + deep);
    }
    let many = 0;
    for (let k = 0; k < near.length; k++) {
      const w = near[k]!;
      if (Math.max(w.x, w.x + w.dx) > left && Math.min(w.x, w.x + w.dx) < right && Math.max(w.z, w.z + w.dz) > top && Math.min(w.z, w.z + w.dz) < bottom) close[many++] = w;
    }
    return many;
  }

  /** Puts last in `gap` how close somebody `lane` times FINE right of the middle comes to the first `many` walls of `close`, between the points beside this one. */
  private clear({ x, z }: Track, i: number, lane: number, many: number): void {
    const { rights, close, ends, gap } = this;
    const off = lane * FINE;
    let least = Infinity;
    for (let a = Math.max(i - 1, 0); a <= i && a + 1 < x.length; a++) {
      const b = a + 1;
      ends[0] = x[a]! + rights[a * 2]! * off;
      ends[1] = z[a]! + rights[a * 2 + 1]! * off;
      ends[2] = x[b]! + rights[b * 2]! * off;
      ends[3] = z[b]! + rights[b * 2 + 1]! * off;
      for (let k = 0; k < many; k++) {
        this.approach(close[k]!);
        if (gap[0]! < least) least = gap[0]!;
      }
    }
    gap[4] = least;
  }

  private measure(track: Track): boolean {
    const n = track.x.length;
    const { flags } = track;
    if (this.low.length < n) [this.low, this.high, this.crossing, this.rights] = [new Float32Array(2 * n), new Float32Array(2 * n), new Uint8Array(2 * n), new Float32Array(4 * n)];
    const { low, high, crossing, rights, under, found } = this;
    crossing.fill(0, 0, n);
    for (let i = 0; i < n; i++) for (let k = Math.max(i - 2, 0); k < Math.min(i + 3, n); k++) crossing[i]! |= flags[k]! & CROSSING;
    for (let i = 0; i < n; i++) {
      const a = Math.max(i - 1, 0), b = Math.min(i + 1, n - 1);
      const wide = track.x[b]! - track.x[a]!, deep = track.z[b]! - track.z[a]!;
      const l = Math.sqrt(wide * wide + deep * deep) || 1;
      rights[i * 2] = -deep / l;
      rights[i * 2 + 1] = wide / l;
    }
    let blocked = 0;
    for (let i = 0; i < n; i++) {
      const rx = rights[i * 2]!, rz = rights[i * 2 + 1]!;
      for (let k = 0; k < SLICES; k++) {
        const o = k * SLICE - REACH;
        const kind = UNDERFOOT[this.kindAt(track.x[i]! + rx * o, track.z[i]! + rz * o)];
        under[k] = kind === ROAD ? (crossing[i] ? HARD : BAD) : kind;
      }
      // On a narrow walk people step onto the grass beside it to let others by.
      const hard = room(under, false, 1.6, found) && found[1]! - found[0]! > 0.8;
      if (hard || room(under, true, 0.8, found)) {
        const limit = hard ? REACH : 0.6;
        low[i] = Math.max(found[0]!, Math.min(-limit, found[1]!));
        high[i] = Math.min(found[1]!, Math.max(limit, found[0]!));
      } else {
        low[i] = high[i] = 0;
        if (i >= 4 && i <= n - 5) blocked++;
      }
      if (blocked) return false;
      const near = walls.get(squareOf(track.x[i]!, track.z[i]!));
      if (near && !this.squeeze(track, i, near) && i > 1 && i < n - 2) return false;
      // Straight through the door, not through the wall beside it, however little ground the map shows there.
      if (i < 2 || i > n - 3) low[i] = high[i] = 0;
      else if (i < 4 || i > n - 5) low[i] = Math.min(low[i]!, 0), high[i] = Math.max(high[i]!, 0);
    }
    // Agree with the neighbours, so nobody is pinched where the room changes.
    for (let i = 0; i < n; i++) {
      const a = Math.max(i - 1, 0), c = Math.min(i + 1, n - 1);
      const left = Math.max(low[a]!, low[i]!, low[c]!), right = Math.min(high[a]!, high[i]!, high[c]!);
      track.low[i] = left <= right ? left : low[i]!;
      track.high[i] = left <= right ? right : high[i]!;
    }
    // Look again along the finished edges and pull them in where they touch something between two points.
    for (let i = 3; i < n - 4; i++) {
      for (let tries = 0; tries < 8 && track.high[i]! > track.low[i]! && this.touches(track, i, track.high[i]!); tries++) track.high[i] = Math.max(track.high[i]! - 0.25, track.low[i]!);
      for (let tries = 0; tries < 8 && track.high[i]! > track.low[i]! && this.touches(track, i, track.low[i]!); tries++) track.low[i] = Math.min(track.low[i]! + 0.25, track.high[i]!);
    }
    // Friends draw together on the way to a narrow place, not at its first step.
    for (let i = n - 2; i >= 0; i--) {
      const left = Math.max(track.low[i]!, track.low[i + 1]! - GATHER * STEP), right = Math.min(track.high[i]!, track.high[i + 1]! + GATHER * STEP);
      if (left <= right) track.low[i] = left, track.high[i] = right;
      // No room in common: everybody on the side of what comes.
      else if (track.low[i]! > right) track.high[i] = track.low[i]!;
      else track.low[i] = track.high[i]!;
    }
    return true;
  }

  /** Pulls `low` and `high` in to where walls let people through, as near to the middle as possible. False when nobody fits. */
  private squeeze(track: Track, i: number, near: Wall[]): boolean {
    const { low, high, gap } = this;
    const many = this.gather(track, i, near);
    if (!many) return true;
    // Lanes are counted here in whole steps of FINE.
    let free = 0, best = -1;
    for (let lane = 0; Math.abs(lane) * FINE < 1.6; lane = lane > 0 ? -lane : 1 - lane) {
      this.clear(track, i, lane, many);
      if (gap[4]! > best) best = gap[4]!, free = lane;
      if (best >= CLEAR) break;
    }
    if (best < CLEAR) {
      // Too narrow for anybody to keep clear: one after the other, where it is widest.
      low[i] = high[i] = free * FINE;
      return best >= TIGHT;
    }
    let from = free, to = free;
    for (; from * FINE > low[i]!; from--) {
      this.clear(track, i, from - 1, many);
      if (gap[4]! < CLEAR) break;
    }
    for (; to * FINE < high[i]!; to++) {
      this.clear(track, i, to + 1, many);
      if (gap[4]! < CLEAR) break;
    }
    const left = from * FINE, right = to * FINE;
    const a = Math.max(low[i]!, left), b = Math.min(high[i]!, right);
    low[i] = a <= b ? a : left > high[i]! ? left : right;
    high[i] = a <= b ? b : low[i]!;
    return true;
  }

  /** Whether an edge at this point, or half way to the next, is in a wall or on a road. */
  private touches(track: Track, i: number, lane: number): boolean {
    for (let half = 0; half < 1; half += 0.5) {
      pointOn(track, i + half, lane, this.spot);
      const kind = UNDERFOOT[this.kindAt(this.spot.x, this.spot.z)];
      if (kind === BAD || (kind === ROAD && !this.crossing[i])) return true;
    }
    return false;
  }
}

const good = (kind: number, grass: boolean) => kind === HARD || (grass && kind === GRASS);

/** The stretch of good ground nearest to the middle, less a shoulder at each side. False when it is further off than `furthest`. */
function room(under: Uint8Array, grass: boolean, furthest: number, out: Float64Array): boolean {
  let nearest = Infinity;
  for (let i = 0; i < SLICES; i++) {
    if (!good(under[i]!, grass)) continue;
    let j = i;
    while (j + 1 < SLICES && good(under[j + 1]!, grass)) j++;
    let from = i * SLICE - REACH, to = j * SLICE - REACH;
    if (i > 0) from += SHOULDER;
    if (j < SLICES - 1) to -= SHOULDER;
    if (from > to) from = to = (from + to) / 2;
    const off = from > 0 ? from : to < 0 ? -to : 0;
    if (off < nearest && off <= furthest) nearest = off, out[0] = from, out[1] = to;
    i = j;
  }
  return nearest <= furthest;
}

/** A short walk along given points, for places the map does not cover. `spare` is the room to each side. */
export function trackAlong(points: { x: number; y?: number; z: number }[], spare: number): Track | null {
  const x: number[] = [], y: number[] = [], z: number[] = [];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    for (; carry <= length; carry += STEP) {
      const t = length ? carry / length : 0;
      x.push(a.x + (b.x - a.x) * t);
      y.push((a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t);
      z.push(a.z + (b.z - a.z) * t);
    }
    carry -= length;
  }
  const last = points[points.length - 1]!;
  if (carry > STEP * 0.5 && carry < STEP) x.push(last.x), y.push(last.y ?? 0), z.push(last.z);
  const n = x.length;
  if (n < 2) return null;
  const track: Track = {
    id: -1, x: Float32Array.from(x), z: Float32Array.from(z), low: new Float32Array(n).fill(-spare), high: new Float32Array(n).fill(spare),
    flags: new Uint8Array(n), length: (n - 1) * STEP,
  };
  if (points[0]!.y !== undefined) track.y = Float32Array.from(y);
  return track;
}

/** Point `s` metres along a track and `lane` metres to its right. Also gives the direction. */
export function pointOn(track: Track, s: number, lane: number, out: { x: number; z: number; dx: number; dz: number }): void {
  const n = track.x.length;
  const at = Math.min(Math.max(s / STEP, 0), n - 1.001);
  const i = Math.floor(at), t = at - i;
  const ax = track.x[i]!, az = track.z[i]!, wide = track.x[i + 1]! - ax, deep = track.z[i + 1]! - az;
  const l = Math.sqrt(wide * wide + deep * deep) || 1;
  out.dx = wide / l;
  out.dz = deep / l;
  const past = s - at * STEP;
  out.x = ax + wide * t + out.dx * past - out.dz * lane;
  out.z = az + deep * t + out.dz * past + out.dx * lane;
}
