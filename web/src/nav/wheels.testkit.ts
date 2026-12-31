import { readFileSync } from "node:fs";
import { Box3, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3, type BufferGeometry } from "three/webgpu";
import frame from "../../../data/city/terrain.json";
import { Floors, type Plan } from "../interiors/plan";
import { gridOf, Heights, noiseTile, type CityStreets, type MappedStreets, type Tracks } from "../streets/heights";
import { Maker } from "../streets/maker";
import { plazaGeometry } from "../streets/plaza";
import { Tiles } from "../streets/tiles";
import { onDeck } from "../vehicles/overpass";
import { buildStation } from "../vehicles/station";
import { Terrain } from "../world/terrain";
import { lineOf, type PathEdge, type PathsFile, type XZ } from "./graph";

/**
 * What wheels meet on the lines of step-free walks: steep parts, on the ground, decks and floors that the page draws,
 * and curbs that nobody has checked. Under it all lies the City's grid of heights, one every 2 m, so nothing shorter
 * than that is known of the real ground.
 */
const url = (path: string) => new URL(`../../../data/${path}`, import.meta.url);
const read = <T>(path: string): T => JSON.parse(readFileSync(url(path), "utf8"));
const bytes = readFileSync(url("city/terrain.bin"));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
export const file = read<PathsFile>("osm/paths.json");
const { nodes, edges } = file;

/** The City's heights alone, smoothed as the page does. */
const survey = new Heights(frame, gridOf(terrain, frame), noiseTile(), 4);
const [city, mapped] = [read<CityStreets>("city/streets.json"), read<MappedStreets>("osm/streets.json")];
const { heights } = new Maker(city, mapped, new Tiles(city, mapped, read<Tracks>("osm/rail.json")), frame, gridOf(terrain, frame), 4);
/** The ground without curbs, gutters and unevenness, whose shape is made up. */
const bed = (x: number, z: number) => heights.base(x, z) - (heights.sample(x, z)?.sink ?? 0);
const top = onDeck((x, z) => terrain.heightAt(x, z), (x, z) => heights.over!(x, z) ?? bed(x, z));
const { floorAt } = new Floors(read<Plan>("osm/indoor.json").pieces);

/** Floors that lie over other floors or ground: the paving above the courts of Murray Fraser Hall, and the station with its footbridge. */
const over = [plazaGeometry(), buildStation(heights.heightAt, "laptop").solid.surfaceGeometry()].map((shape: BufferGeometry) => {
  const mesh = new Mesh(shape, new MeshBasicMaterial({ side: DoubleSide }));
  return { mesh, box: new Box3().setFromObject(mesh) };
});
const ray = new Raycaster();
const DOWN = new Vector3(0, -1, 0);
const STEP = 0.4;

/** Heights of everything outdoors that one can stand on at a point. */
function levels([x, z]: XZ): number[] {
  const found = [bed(x, z), top(x, z)];
  for (const { mesh, box } of over) {
    if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z) continue;
    ray.set(new Vector3(x, 60, z), DOWN);
    for (const { point, face } of ray.intersectObject(mesh)) if (Math.abs(face!.normal.y) > 0.5) found.push(point.y);
  }
  return found;
}

/** The heights that the page draws along a line outdoors, one for each point, starting from the ground. */
export function drawn(points: XZ[]): number[] {
  let before = bed(...points[0]!);
  return points.map((p) => { const here = levels(p); return (before = Math.max(...here.filter((h) => h < before + STEP), Math.min(...here))); });
}

/** The floor behind every door reaches 0.6 m out of it, 5 cm over the ground. This far out the ground begins. */
const FRONT = 0.62;
/**
 * Whole centimetres that wheels climb without a word, so a step counts from 5.5 cm up. The ground is laid 5 cm under every
 * sill: a limit of 5.0 would tell doors apart by millimetres that nobody meant.
 */
export const EDGE = 5;
interface Opening { kind: string; place: string; x: number; y: number; z: number; ax: number; az: number }
export const doors = read<Opening[]>("osm/openings.json").filter((o) => o.kind === "door");

/** Centimetres from the doorstep down to the ground, in the middle of a door. */
export function edgeAt({ x, y, z, ax, az }: Opening): number {
  return (y - drawn([3, 2, 1.2, FRONT].map((out): XZ => [x + ax * out, z + az * out])).at(-1)!) * 100;
}

export const CELL = 0.25;
/** The slope of a wheelchair ramp, and the length it is measured over: the City's heights stand this far apart. */
export const LIMIT = 1 / 12;
export const REACH = 2;

/** The rule for step-free walks in index.ts. Lifts do not climb along their line. */
export const open = (e: PathEdge) => e.kind !== "stairs" && !e.noWheels && !e.byHand && e.on !== "elevator";

export function along(line: XZ[], metres: number): XZ {
  for (let i = 1; i < line.length; i++) {
    const [[ax, az], [bx, bz]] = [line[i - 1]!, line[i]!];
    const length = Math.hypot(bx - ax, bz - az);
    if (metres <= length || i === line.length - 1) {
      const t = length ? Math.min(metres / length, 1) : 0;
      return [ax + (bx - ax) * t, az + (bz - az) * t];
    }
    metres -= length;
  }
  return line[0]!;
}

export interface Profile {
  line: XZ[];
  metres: number;
  /** Heights at even steps along the line, as drawn and in the City's survey. Null where nobody knows them. */
  y: (number | null)[];
  bare: number[];
  /** On a deck, a ramp or steps instead of the ground. */
  raised: boolean[];
}

/** Heights along every open line. */
export function profiles(): Map<number, Profile> {
  const out = new Map<number, Profile>();
  const spots = new Map<number, number[][]>();
  // Lines that lie together are read together: the ground is made in squares, and only the last ones are kept.
  const order = [...edges.keys()].filter((i) => open(edges[i]!)).sort((i, j) => square(i) - square(j));
  for (const i of order) {
    const e = edges[i]!;
    const line = lineOf(nodes, e);
    const metres = line.slice(1).reduce((sum, [x, z], k) => sum + Math.hypot(x - line[k]![0], z - line[k]![1]), 0);
    const count = Math.max(Math.round(metres / CELL), 1);
    const points = Array.from({ length: count + 1 }, (_, k) => along(line, (metres * k) / count));
    const profile: Profile = { line, metres, y: [], bare: points.map(([x, z]) => survey.base(x, z)), raised: [] };
    out.set(i, profile);
    if (e.in !== undefined) {
      let before = nodes[e.a]!.y ?? null;
      profile.y = points.map(([x, z]) => (before = before === null ? null : floorAt(x, z, before) ?? before));
    } else if (e.layer !== undefined && e.layer < 0) profile.y = points.map(() => null);
    else spots.set(i, points.map(levels));
  }
  // Where floors lie over each other, the one people are on follows from where they come from.
  const known = new Map<number, number>();
  const single = (list: number[]) => list.every((y) => Math.abs(y - list[0]!) < 0.5);
  for (const [i, list] of spots) for (const [node, here] of [[edges[i]!.a, list[0]!], [edges[i]!.b, list.at(-1)!]] as const) if (single(here)) known.set(node, Math.max(...here));
  for (const [i, p] of out) if (edges[i]!.in !== undefined) for (const [node, y] of [[edges[i]!.a, p.y[0]], [edges[i]!.b, p.y.at(-1)]] as const) if (y != null) known.set(node, y);
  const left = new Set(spots.keys());
  while (left.size) {
    // A landing between two flights joins nothing on the level. It is the upper floor there.
    const i = [...left].find((j) => known.has(edges[j]!.a) || known.has(edges[j]!.b)) ?? left.values().next().value!;
    const e = edges[i]!;
    const list = spots.get(i)!;
    const forward = known.has(e.a) || !known.has(e.b);
    let before = known.get(forward ? e.a : e.b) ?? Math.max(...list[0]!);
    // Feet stand on the highest floor that is no higher than a step above the last one.
    const y = (forward ? list : list.toReversed()).map((here) => (before = Math.max(...here.filter((h) => h < before + STEP), Math.min(...here))));
    out.get(i)!.y = forward ? y : y.reverse();
    const end = forward ? e.b : e.a;
    if (!known.has(end)) known.set(end, before);
    left.delete(i);
  }
  for (const p of out.values()) p.raised = p.y.map((y, k) => {
    const [x, z] = along(p.line, (p.metres * k) / (p.y.length - 1));
    return y !== null && Math.abs(y - heights.base(x, z)) > 0.25;
  });
  return out;
}

const square = (i: number) => {
  const { x, z } = nodes[edges[i]!.a]!;
  return Math.floor(z / 32) * 1000 + Math.floor(x / 32);
};

/** A part of a line that is too steep. */
export interface Steep {
  edge: number;
  /** Metres along the edge. */
  from: number;
  to: number;
  /** Rise over run where it is steepest, as drawn and in the City's survey, and that place. */
  slope: number;
  bare: number;
  at: XZ;
  /** What makes it steep: the real ground, a deck or ramp, a floor or door, or only our own paving. */
  cause: "ground" | "deck" | "floor" | "paving";
}

/** Everything steeper than LIMIT over REACH metres, bends and joints between lines included. */
export function steepParts(all: Map<number, Profile>): Steep[] {
  const near = new Map<number, number[]>();
  for (const i of all.keys()) for (const n of [edges[i]!.a, edges[i]!.b]) near.set(n, [...(near.get(n) ?? []), i]);
  const read = (list: (number | null)[], { metres }: Profile, s: number): number | null => {
    const at = Math.min(Math.max((s / metres) * (list.length - 1), 0), list.length - 1);
    const k = Math.min(Math.floor(at), list.length - 2);
    const [a, b] = [list[k]!, list[k + 1]!];
    return a === null || b === null ? null : a + (b - a) * (at - k);
  };
  type Pair = [y: number | null, bare: number];
  /** Heights this far beyond the end of a line, on every line that goes on from there. */
  const beyond = (node: number, metres: number, from: number): Pair[] => near.get(node)!.filter((i) => i !== from).flatMap((i): Pair[] => {
    const p = all.get(i)!;
    const forward = edges[i]!.a === node;
    if (metres > p.metres) return beyond(forward ? edges[i]!.b : edges[i]!.a, metres - p.metres, i);
    const s = forward ? metres : p.metres - metres;
    return [[read(p.y, p, s), read(p.bare, p, s)!]];
  });
  const found: Steep[] = [];
  for (const [i, p] of all) {
    const { a, b } = edges[i]!;
    const count = p.bare.length - 1;
    const here = (s: number): Pair[] => [[read(p.y, p, s), read(p.bare, p, s)!]];
    let run: Steep | null = null;
    for (let k = 0; k <= count; k++) {
      const s = (p.metres * k) / count;
      const back = s >= REACH / 2 ? here(s - REACH / 2) : beyond(a, REACH / 2 - s, i);
      const ahead = s + REACH / 2 <= p.metres ? here(s + REACH / 2) : beyond(b, s + REACH / 2 - p.metres, i);
      let [slope, bare] = [0, 0];
      for (const [y0, b0] of back.length ? back : here(0)) for (const [y1, b1] of ahead.length ? ahead : here(p.metres)) {
        if (y0 === null || y1 === null || Math.abs(y1 - y0) / REACH <= slope) continue;
        [slope, bare] = [Math.abs(y1 - y0) / REACH, Math.abs(b1 - b0) / REACH];
      }
      if (slope <= LIMIT) {
        run = null;
        continue;
      }
      if (!run) found.push((run = { edge: i, from: Math.max(s - REACH / 2, 0), to: s, slope: 0, bare: 0, at: [0, 0], cause: "paving" }));
      run.to = Math.min(s + REACH / 2, p.metres);
      if (slope <= run.slope) continue;
      const { in: indoors, on } = edges[i]!;
      const cause = indoors !== undefined ? "floor" : bare > LIMIT ? "ground" : on === "bridge" || p.raised.some((up, j) => up && Math.abs(j - k) * CELL < REACH) ? "deck" : "paving";
      Object.assign(run, { slope, bare, at: along(p.line, s), cause });
    }
  }
  return found;
}

/** A kerb on the map this close to a curb of the survey is the same one. */
const SAME = 2;
interface Thing { kind: string; points: XZ[]; tags: Record<string, string> }
const things = read<Thing[]>("osm/street.json").filter((t) => t.tags.kerb !== undefined && t.points.length === 1 && t.kind !== "highway=bus_stop");
const curbs = mapped.curbs.map((c) => {
  const line = Array.from({ length: c.length / 3 }, (_, i): XZ => [c[3 * i]!, c[3 * i + 1]!]);
  return { line, box: boxOf(line) };
});

function boxOf(line: XZ[]) {
  const [xs, zs] = [line.map(([x]) => x), line.map(([, z]) => z)];
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as const;
}

/** Where a line crosses the curbs of the City's survey. */
export function curbsOn(line: XZ[]): XZ[] {
  const [x0, z0, x1, z1] = boxOf(line);
  return curbs.filter(({ box }) => box[0] <= x1 && box[2] >= x0 && box[1] <= z1 && box[3] >= z0).flatMap((c) => line.slice(1).flatMap((b, i) => {
    const a = line[i]!;
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    return c.line.slice(1).flatMap((q, j): XZ[] => {
      const p = c.line[j]!;
      const [ex, ez] = [q[0] - p[0], q[1] - p[1]];
      const cross = dx * ez - dz * ex;
      const t = ((p[0] - a[0]) * ez - (p[1] - a[1]) * ex) / cross;
      const u = ((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / cross;
      return cross && t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [[a[0] + dx * t, a[1] + dz * t]] : [];
    });
  }));
}

/** Kerbs of these sorts on the map, away from bus stops. */
export const kerbs = (...sorts: string[]): XZ[] => things.filter((t) => sorts.includes(t.tags.kerb!)).map((t) => t.points[0]!);

const apart = (p: XZ, q: XZ) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/**
 * Open lines over a curb of which the map does not say that it is lowered. A crossing on the map ends at curbs, whether
 * the survey has them or not, and does not say how high they are. Roads run through the gaps between curbs.
 */
export function uncheckedCurbs(): Set<number> {
  const low = kerbs("lowered", "flush", "no");
  const meets = nodes.map(() => new Set<PathEdge["on"]>());
  for (const e of edges) for (const n of [e.a, e.b]) meets[n]!.add(e.on);
  return new Set([...edges.keys()].filter((i) => {
    const e = edges[i]!;
    if (!open(e) || e.in !== undefined || e.on === "road" || e.on === "parking" || (e.layer && e.on !== "plaza")) return false;
    const line = lineOf(nodes, e);
    const spots = curbsOn(line);
    if (e.on === "crossing") for (const [n, p] of [[e.a, line[0]!], [e.b, line.at(-1)!]] as const) {
      // What the map says of the middle of a crossing holds for both sides.
      if (meets[n]!.has("road") && low.some((q) => apart(p, q) < 0.05)) return false;
      if (!meets[n]!.has("road") && meets[n]!.size > 1 && !spots.some((q) => apart(p, q) < 3)) spots.push(p);
    }
    return !spots.every((p) => low.some((q) => apart(p, q) < SAME));
  }));
}
