import type { Nav } from "../nav";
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
      for (const door of doors) this.doorAt.set(door.node, door);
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

  /** The parts of a walk between two places that are in the open air. Empty when there is no walk people would take. */
  between(from: string, to: string, start: number, indoors: boolean): Track[] {
    const doors = this.doors.get(from);
    if (!doors || from === to) return [];
    const door = doors[start % doors.length]!;
    const key = `${door.node}>${to}${indoors ? "i" : ""}`;
    let found = this.tracks.get(key);
    if (!found) {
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

  private follow(start: number, tree: Tree): Track[] {
    const { nodes, edges } = this.nav;
    const out: Track[] = [];
    let line: [number, number, number][] = [];
    let begun = start;
    let spoiled = false;
    const finish = (end: number) => {
      if (!spoiled && line.length > 1) {
        const [from, to] = [this.doorAt.get(begun), this.doorAt.get(end)];
        const track = from && to && this.make(line, from, to);
        if (track) out.push(track);
      }
      line = [];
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
        const bends = (e.a === node ? e.pts ?? [] : [...(e.pts ?? [])].reverse()).map(([x, z]) => [x, z, flag] as [number, number, number]);
        const [a, b] = [nodes[node]!, nodes[other]!];
        line.push([a.x, a.z, flag], ...bends, [b.x, b.z, flag]);
      }
      node = other;
      if (tree.next[node]! < 0) finish(node);
    }
    return out;
  }

  /** Evens a line out to a point per metre, rounds its corners, and measures the room to each side. */
  private make(line: [number, number, number][], from: Door, to: Door): Track | null {
    // Doors: begin and end behind the wall, so people come out of it and go into it.
    const beside = (d: Door, out: number): [number, number, number] => {
      const a = (d.facing * Math.PI) / 180;
      return [d.x + Math.sin(a) * out, d.z - Math.cos(a) * out, 0];
    };
    line = [beside(from, -0.9), beside(from, 1.2), ...line.slice(1, -1), beside(to, 1.2), beside(to, -0.9)];
    const xs: number[] = [], zs: number[] = [], flags: number[] = [];
    let carry = 0;
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1]!;
      const [bx, bz, flag] = line[i]!;
      const length = Math.hypot(bx - ax, bz - az);
      for (; carry <= length; carry += STEP) {
        const t = length ? carry / length : 0;
        xs.push(ax + (bx - ax) * t);
        zs.push(az + (bz - az) * t);
        flags.push(flag);
      }
      carry -= length;
    }
    const n = xs.length;
    if (n < 12) return null;
    const soft = (v: number[]) => v.map((p, i) => {
      const reach = Math.min(2, i, n - 1 - i);
      let sum = 0;
      for (let k = -reach; k <= reach; k++) sum += v[i + k]!;
      return reach ? sum / (2 * reach + 1) : p;
    });
    const track: Track = {
      id: this.made++, x: Float32Array.from(soft(xs)), z: Float32Array.from(soft(zs)), low: new Float32Array(n), high: new Float32Array(n),
      flags: Uint8Array.from(flags), length: (n - 1) * STEP,
    };
    return this.measure(track) ? track : null;
  }

  private measure(track: Track): boolean {
    const n = track.x.length;
    const { flags } = track;
    const low = new Float32Array(n), high = new Float32Array(n);
    const under = new Uint8Array(SLICES);
    const crossing = new Uint8Array(n);
    for (let i = 0; i < n; i++) for (let k = Math.max(i - 2, 0); k < Math.min(i + 3, n); k++) crossing[i]! |= flags[k]! & CROSSING;
    const found: [number, number] = [0, 0];
    let blocked = 0;
    for (let i = 0; i < n; i++) {
      const [a, b] = [Math.max(i - 1, 0), Math.min(i + 1, n - 1)];
      const l = Math.hypot(track.x[b]! - track.x[a]!, track.z[b]! - track.z[a]!) || 1;
      const rx = -(track.z[b]! - track.z[a]!) / l, rz = (track.x[b]! - track.x[a]!) / l;
      for (let k = 0; k < SLICES; k++) {
        const o = k * SLICE - REACH;
        const kind = UNDERFOOT[this.kindAt(track.x[i]! + rx * o, track.z[i]! + rz * o)];
        under[k] = kind === ROAD ? (crossing[i] ? HARD : BAD) : kind;
      }
      // On a narrow walk people step onto the grass beside it to let others by.
      const hard = room(under, false, 1.6, found) && found[1] - found[0] > 0.8;
      if (hard || room(under, true, 0.8, found)) {
        const limit = hard ? REACH : 0.6;
        low[i] = Math.max(found[0], Math.min(-limit, found[1]));
        high[i] = Math.min(found[1], Math.max(limit, found[0]));
      } else if (i >= 4 && i <= n - 5) blocked++;
      if (blocked) return false;
    }
    // Agree with the neighbours, so nobody is pinched where the room changes.
    for (let i = 0; i < n; i++) {
      const [a, c] = [Math.max(i - 1, 0), Math.min(i + 1, n - 1)];
      const left = Math.max(low[a]!, low[i]!, low[c]!), right = Math.min(high[a]!, high[i]!, high[c]!);
      track.low[i] = left <= right ? left : low[i]!;
      track.high[i] = left <= right ? right : high[i]!;
    }
    // Look again along the finished edges and pull them in where they touch something between two points.
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    const bad = (i: number, lane: number) => {
      for (let half = 0; half < 1; half += 0.5) {
        pointOn(track, i + half, lane, p);
        const kind = UNDERFOOT[this.kindAt(p.x, p.z)];
        if (kind === BAD || (kind === ROAD && !crossing[i])) return true;
      }
      return false;
    };
    for (let i = 3; i < n - 4; i++) {
      for (let tries = 0; tries < 8 && track.high[i]! > track.low[i]! && bad(i, track.high[i]!); tries++) track.high[i] = Math.max(track.high[i]! - 0.25, track.low[i]!);
      for (let tries = 0; tries < 8 && track.high[i]! > track.low[i]! && bad(i, track.low[i]!); tries++) track.low[i] = Math.min(track.low[i]! + 0.25, track.high[i]!);
    }
    return true;
  }
}

/** The stretch of good ground nearest to the middle, less a shoulder at each side. False when it is further off than `furthest`. */
function room(under: Uint8Array, grass: boolean, furthest: number, out: [number, number]): boolean {
  const good = (k: number) => under[k] === HARD || (grass && under[k] === GRASS);
  let nearest = Infinity;
  for (let i = 0; i < SLICES; i++) {
    if (!good(i)) continue;
    let j = i;
    while (j + 1 < SLICES && good(j + 1)) j++;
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
