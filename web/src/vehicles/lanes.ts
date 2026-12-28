import { Line, type Heights, type XZ } from "./line";

/** A row of data/osm/roads.json. */
export interface Road {
  id: number;
  kind: string;
  oneway?: boolean;
  lanes?: number;
  name?: string;
  service?: string;
  points: XZ[];
}

/** One lane between two junctions, or one path through a junction. */
export interface Segment {
  id: number;
  line: Line;
  turn: boolean;
  /** Metres per second people drive here. */
  speed: number;
  /** Bigger roads go first. */
  rank: number;
  /** How busy it is, for placing cars. */
  busy: number;
  next: Segment[];
  /** Junction this path belongs to; lanes between junctions have none. */
  junction: Junction | null;
  /** Straight on, or how sharply it turns: positive is right, radians. */
  bend: number;
  /** Heights follow the bridge deck instead of the ground below it. */
  high: boolean;
  /** Where people cross, metres along. */
  crossings: { s: number; x: number; z: number }[];
}

export interface Junction {
  /** Pairs of paths that come too close to be used at once, as `lower id * 65536 + higher id`. */
  conflicts: Set<number>;
}

export interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }

const LANE = 3.5;
const KINDS: Record<string, { speed: number; rank: number; busy: number; lanes: number }> = {
  motorway: { speed: 21.5, rank: 6, busy: 7, lanes: 3 }, motorway_link: { speed: 14, rank: 2.5, busy: 2, lanes: 1 },
  secondary: { speed: 15, rank: 5, busy: 5, lanes: 2 }, secondary_link: { speed: 10, rank: 2.5, busy: 1, lanes: 1 },
  tertiary: { speed: 12.5, rank: 4, busy: 3, lanes: 1 }, tertiary_link: { speed: 9, rank: 2.5, busy: 1, lanes: 1 },
  unclassified: { speed: 10.5, rank: 3, busy: 1.4, lanes: 1 }, residential: { speed: 9.5, rank: 2, busy: 0.5, lanes: 1 },
};

/**
 * Ways between Craigie Hall and Murray Fraser Hall that OpenStreetMap closes to ordinary cars: 323105193 is a sunken way with
 * access=no and motor_vehicle=delivery behind a lift gate, 95030934 with access=private leads to that gate.
 */
const SHUT = [323105193, 95030934];

export const pair = (a: Segment, b: Segment) => Math.min(a.id, b.id) * 65536 + Math.max(a.id, b.id);

interface Edge { a: string; b: string; points: XZ[]; ahead: number; back: number; oneway: boolean; road: Road }
/** An edge seen from a junction, pointing away from it. */
interface Arm { edge: Edge; start: boolean; out: XZ; half: number; trim: number }

/** Lanes on the right-hand side of the mapped roads inside `area`, joined by smooth paths through the junctions. */
export function buildLanes(roads: Road[], area: Rect, crossings: XZ[]): Segment[] {
  const edges = split(roads.filter((r) => KINDS[r.kind] && !SHUT.includes(r.id)), area);
  const arms = new Map<string, Arm[]>();
  for (const edge of edges) {
    const half = edge.oneway ? (edge.ahead * LANE) / 2 : Math.max(edge.ahead, edge.back) * LANE;
    for (const start of [true, false]) {
      const list = arms.get(start ? edge.a : edge.b) ?? [];
      arms.set(start ? edge.a : edge.b, [...list, { edge, start, half, out: leaving(edge.points, start), trim: 0 }]);
    }
  }
  for (const list of arms.values()) for (const arm of list) arm.trim = trimOf(arm, list);

  const segments: Segment[] = [];
  const add = (line: Line, edge: Edge, turn: boolean, bend = 0): Segment => {
    const kind = KINDS[edge.road.kind]!;
    const segment: Segment = { id: segments.length, line, turn, speed: kind.speed, rank: kind.rank, busy: kind.busy, next: [], junction: null, bend, high: edge.road.kind.startsWith("secondary"), crossings: [] };
    segments.push(segment);
    return segment;
  };
  // Lanes, listed left to right in driving direction for each arm of each junction.
  const lanesIn = new Map<Arm, Segment[]>();
  const lanesOut = new Map<Arm, Segment[]>();
  for (const edge of edges) {
    const [first, last] = [arms.get(edge.a)!.find((m) => m.edge === edge && m.start)!, arms.get(edge.b)!.find((m) => m.edge === edge && !m.start)!];
    for (const ahead of [true, false]) {
      const count = ahead ? edge.ahead : edge.back;
      const [from, to] = ahead ? [first, last] : [last, first];
      const points = ahead ? edge.points : [...edge.points].reverse();
      const lanes = Array.from({ length: count }, (_, i) => {
        const offset = edge.oneway ? (i - (count - 1) / 2) * LANE : LANE / 2 + i * LANE;
        return add(new Line(cut(shifted(points, offset), from.trim, to.trim), 2), edge, false);
      });
      lanesOut.set(from, lanes);
      lanesIn.set(to, lanes);
    }
  }
  const byNode = new Map<string, Segment[]>();
  for (const [node, list] of arms) byNode.set(node, turnsAt(list, lanesIn, lanesOut, add));
  cluster(edges, byNode, lanesOut, arms);
  const reach = segments.map(({ line }) => {
    const p = line.at(line.length / 2);
    return { x: p.x, z: p.z, r: line.length / 2 + 6 };
  });
  for (const [x, z] of crossings) {
    for (const [i, segment] of segments.entries()) {
      if (Math.hypot(reach[i]!.x - x, reach[i]!.z - z) > reach[i]!.r) continue;
      const { s, distance } = segment.line.nearest(x, z);
      if (distance < 5 && s > 0.5 && s < segment.line.length - 0.5) segment.crossings.push({ s, x, z });
    }
  }
  return segments;
}

/** Gives every lane the height of the road under it. */
export function drapeLanes(segments: Segment[], ground: Heights, bridge: Heights): void {
  for (const { line, high } of segments) line.drapeLater(high ? bridge : ground);
}

/** Cuts roads to the area and at every shared point. */
function split(roads: Road[], area: Rect): Edge[] {
  const inside = ([x, z]: XZ) => x > area.minX && x < area.maxX && z > area.minZ && z < area.maxZ;
  const key = ([x, z]: XZ) => `${x},${z}`;
  const uses = new Map<string, number>();
  const pieces: { road: Road; points: XZ[] }[] = [];
  for (const road of roads) {
    let run: XZ[] = [];
    const close = () => {
      if (run.length > 1) pieces.push({ road, points: run });
      run = [];
    };
    road.points.forEach((p, i) => {
      const before = road.points[i - 1];
      if (before && inside(p) !== inside(before)) {
        const edge = border(inside(p) ? p : before, inside(p) ? before : p, inside);
        run.push(edge);
        if (!inside(p)) close();
      }
      if (inside(p)) run.push(p);
    });
    close();
  }
  for (const { points } of pieces) points.forEach((p, i) => uses.set(key(p), (uses.get(key(p)) ?? 0) + (i && i < points.length - 1 ? 1 : 2)));
  const edges: Edge[] = [];
  for (const { road, points } of pieces) {
    const usual = KINDS[road.kind]!.lanes;
    const oneway = !!road.oneway;
    const total = road.lanes ?? (oneway ? usual : 2);
    const each = oneway ? total : Math.max(1, Math.floor(total / 2));
    let from = 0;
    for (let i = 1; i < points.length; i++) {
      if (i < points.length - 1 && uses.get(key(points[i]!))! < 2) continue;
      const part = points.slice(from, i + 1);
      if (measure(part) > 1) edges.push({ a: key(part[0]!), b: key(part.at(-1)!), points: part, ahead: each, back: oneway ? 0 : each, oneway, road });
      from = i;
    }
  }
  return edges;
}

function border(inner: XZ, outer: XZ, inside: (p: XZ) => boolean): XZ {
  let [low, high] = [0, 1];
  const at = (t: number): XZ => [inner[0] + (outer[0] - inner[0]) * t, inner[1] + (outer[1] - inner[1]) * t];
  for (let i = 0; i < 20; i++) {
    const t = (low + high) / 2;
    if (inside(at(t))) low = t; else high = t;
  }
  return at(low);
}

const measure = (p: XZ[]) => p.reduce((sum, q, i) => (i ? sum + Math.hypot(q[0] - p[i - 1]![0], q[1] - p[i - 1]![1]) : 0), 0);

/** Direction away from an end, measured over the first 12 m so that small kinks do not matter. */
function leaving(points: XZ[], start: boolean): XZ {
  const line = new Line(points, 2, false);
  const [p, q] = start ? [line.at(0), line.at(Math.min(12, line.length))] : [line.at(line.length), line.at(Math.max(line.length - 12, 0))];
  const length = Math.hypot(q.x - p.x, q.z - p.z) || 1;
  return [(q.x - p.x) / length, (q.z - p.z) / length];
}

/** Angle from one direction to another, positive to the right (clockwise on the map). */
const turnBetween = (from: XZ, to: XZ) => Math.atan2(from[0] * to[1] - from[1] * to[0], from[0] * to[0] + from[1] * to[1]);
const STRAIGHT = 0.7;

/** How far from the middle of the junction this arm's lanes stop. */
function trimOf(arm: Arm, all: Arm[]): number {
  const length = measure(arm.edge.points);
  let trim = all.length > 1 ? 2 : 0;
  for (const other of all) {
    if (other === arm) continue;
    const angle = Math.abs(turnBetween(arm.out, other.out));
    if (angle > Math.PI - STRAIGHT) continue;
    if (angle > STRAIGHT) trim = Math.max(trim, (other.half + arm.half * Math.cos(angle)) / Math.sin(Math.min(angle, Math.PI / 2)) + 3.5);
    else {
      // Two roads leaving side by side: stop where they have drawn apart.
      const [p, q] = [new Line(arm.edge.points, 2, false), new Line(other.edge.points, 2, false)];
      const s = (l: Line, m: Arm, d: number) => l.at(m.start ? d : l.length - d);
      let d = 4;
      while (d < 90) {
        const here = s(p, arm, d);
        if (q.nearest(here.x, here.z).distance > arm.half + other.half - 0.6) break;
        d += 2;
      }
      trim = Math.max(trim, d);
    }
  }
  return Math.min(trim, length * 0.42);
}

/** The line moved sideways; positive is to the right of travel. */
function shifted(points: XZ[], offset: number): XZ[] {
  return points.map((p, i) => {
    const [before, after] = [points[Math.max(i - 1, 0)]!, points[Math.min(i + 1, points.length - 1)]!];
    const unit = (a: XZ, b: XZ): XZ => {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    };
    const [d0, d1] = [i ? unit(before, p) : unit(p, after), i < points.length - 1 ? unit(p, after) : unit(before, p)];
    const [mx, mz] = [d0[0] + d1[0], d0[1] + d1[1]];
    const size = Math.hypot(mx, mz) || 1;
    const stretch = Math.min(2 / size, 1.6);
    return [p[0] - (mz / size) * offset * stretch, p[1] + (mx / size) * offset * stretch];
  });
}

function cut(points: XZ[], from: number, to: number): XZ[] {
  const line = new Line(points, 1, false);
  const [a, b] = [from, line.length - to];
  const out: XZ[] = [];
  let s = 0;
  points.forEach((p, i) => {
    if (i) s += Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]);
    if (s > a + 0.5 && s < b - 0.5) out.push(p);
  });
  const [p, q] = [line.at(a), line.at(b)];
  return [[p.x, p.z], ...out, [q.x, q.z]];
}

function turnsAt(arms: Arm[], lanesIn: Map<Arm, Segment[]>, lanesOut: Map<Arm, Segment[]>, add: (line: Line, edge: Edge, turn: boolean, bend?: number) => Segment): Segment[] {
  const made: Segment[] = [];
  const join = (from: Segment, to: Segment, arm: Arm, bend: number) => {
    if (from.next.some((t) => t.next[0] === to)) return;
    const [p, q] = [from.line.at(from.line.length), to.line.at(0)];
    const gap = Math.hypot(q.x - p.x, q.z - p.z);
    const pull = gap * (Math.abs(bend) > 2.6 ? 1.3 : 0.36 + 0.06 * Math.abs(bend));
    const steps = Math.max(2, Math.ceil(gap / 1.2));
    const points = Array.from({ length: steps + 1 }, (_, i): XZ => {
      const [t, u] = [i / steps, 1 - i / steps];
      const [b0, b1, b2, b3] = [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
      return [
        b0 * p.x + b1 * (p.x + p.dx * pull) + b2 * (q.x - q.dx * pull) + b3 * q.x,
        b0 * p.z + b1 * (p.z + p.dz * pull) + b2 * (q.z - q.dz * pull) + b3 * q.z,
      ];
    });
    const turn = add(new Line(points, 1, false), arm.edge, true, bend);
    turn.next = [to];
    turn.speed = Math.min(from.speed, to.speed, Math.abs(bend) > 0.3 ? Math.sqrt((2.4 * gap) / (2 * Math.sin(Math.min(Math.abs(bend), Math.PI) / 2))) : 99);
    turn.rank = from.rank - (bend < -STRAIGHT ? 0.6 : bend > STRAIGHT ? 0.2 : 0);
    from.next.push(turn);
    made.push(turn);
  };
  const incoming = arms.filter((arm) => lanesIn.get(arm)!.length);
  const angleTo = (arm: Arm, other: Arm) => turnBetween([-arm.out[0], -arm.out[1]], other.out);
  const straightFrom = (arm: Arm) => arms.filter((o) => o !== arm && lanesOut.get(o)!.length && Math.abs(angleTo(arm, o)) < STRAIGHT).sort((p, q) => angleTo(arm, p) - angleTo(arm, q));
  for (const arm of incoming) {
    const lanes = lanesIn.get(arm)!;
    const ahead = straightFrom(arm);
    if (ahead.length) {
      const outs = ahead.flatMap((o) => lanesOut.get(o)!.map((lane) => ({ lane, arm: o })));
      // Roads that join side by side fill the lanes ahead from left to right.
      const beside = incoming.filter((o) => straightFrom(o)[0] === ahead[0]).sort((p, q) => angleTo(q, ahead[0]!) - angleTo(p, ahead[0]!)).reverse();
      const before = beside.slice(0, beside.indexOf(arm)).reduce((n, o) => n + lanesIn.get(o)!.length, 0);
      const total = beside.reduce((n, o) => n + lanesIn.get(o)!.length, 0);
      lanes.forEach((lane, i) => {
        const place = before + i;
        const to = outs[Math.min(place, outs.length - 1)]!;
        join(lane, to.lane, arm, angleTo(arm, to.arm));
        if (place === total - 1) for (const extra of outs.slice(place + 1)) join(lane, extra.lane, arm, angleTo(arm, extra.arm));
      });
    }
    for (const other of arms) {
      const out = lanesOut.get(other)!;
      const angle = angleTo(arm, other);
      if (other === arm || !out.length || Math.abs(angle) < STRAIGHT || Math.abs(angle) > 2.7) continue;
      if (angle > 0) join(lanes.at(-1)!, out.at(-1)!, arm, angle);
      else join(lanes[0]!, out[0]!, arm, angle);
    }
    // At a dead end cars turn round.
    if (arms.length === 1 && lanesOut.get(arm)!.length) join(lanes[0]!, lanesOut.get(arm)![0]!, arm, -Math.PI);
  }
  return made;
}

/** Nodes joined by very short roads work as one junction. Finds which paths through it touch. */
function cluster(edges: Edge[], turns: Map<string, Segment[]>, lanesOut: Map<Arm, Segment[]>, arms: Map<string, Arm[]>): void {
  const parent = new Map([...turns.keys()].map((k) => [k, k]));
  const root = (k: string): string => (parent.get(k) === k ? k : root(parent.get(k)!));
  const short = edges.filter((e) => measure(e.points) < 26);
  for (const e of short) parent.set(root(e.a), root(e.b));
  const groups = new Map<string, Segment[]>();
  const put = (node: string, list: Segment[]) => groups.set(root(node), [...(groups.get(root(node)) ?? []), ...list]);
  for (const [node, list] of turns) put(node, list);
  for (const e of short) for (const node of [e.a, e.b]) for (const arm of arms.get(node)!) if (arm.edge === e) put(node, lanesOut.get(arm)!);
  for (const list of groups.values()) {
    const junction: Junction = { conflicts: new Set() };
    const paths = list.map((segment) => {
      const count = Math.max(2, Math.ceil(segment.line.length / 1.2));
      return Array.from({ length: count + 1 }, (_, i) => segment.line.at((i / count) * segment.line.length));
    });
    list.forEach((a, i) => {
      a.junction = junction;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!;
        // Paths one after the other touch at their ends, which is no conflict.
        if (a.next.includes(b) || b.next.includes(a)) continue;
        if (paths[i]!.some((p) => paths[j]!.some((q) => (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < 2.75 ** 2))) junction.conflicts.add(pair(a, b));
      }
    });
  }
}
