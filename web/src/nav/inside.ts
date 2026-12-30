/** The first metres of a walk from any spot: round the walls of its own floor, or of the buildings outside, to the paths. */
import { lineOf, project, type Entrance, type PathEdge, type PathNode, type XZ } from "./graph";

/** What the drawn rooms know. The page hands over `world.indoor`. */
export interface Rooms {
  /** Floor under feet at height y, or null outside every room. */
  floorAt(x: number, z: number, y: number): number | null;
  /** The first solid wall between two places, or null. */
  between(x1: number, z1: number, x2: number, z2: number, y: number): object | null;
  /** The solid walls within `reach` metres. */
  near(x: number, z: number, y: number, reach: number): { x1: number; z1: number; x2: number; z2: number }[];
}

interface Spot { x: number; y: number; z: number }

/** A way from the person to a node: `free` over the floor, then `on` the edge, or out of a door to it. */
export interface Lead { node: number; edge: PathEdge; place: string | null; free: XZ[]; on: XZ[]; metres: number }

/** A door to the open, the path it leads to, and whose door it is. */
export interface Exit { door: Entrance; edge: PathEdge; place: string }

/** Metres between two looks at the floor where it rises and where it is level, and at the walls. */
const LOOK = 0.25;
const STRIDE = 1;
const FAR = 6;
/** Metres kept from the corner of a wall. A person is 0.28 m from the middle to the shoulder. */
const ROUND = 0.42;
const SHOULDER = 0.3;
/**
 * Metres around the person that are searched, and more only while there is no path yet. In a hall people walk straight
 * where the map draws its corridors round. Beyond this that is worth a few seconds more, and takes ten times as long to find.
 */
const REACH = [50, 100, 250];
/** Metres past the first path after which nothing better is expected. */
const FURTHER = 30;
/** Metres in front of and behind a door that count as its sill. */
const SILL = 0.7;

interface Place extends Spot { metres: number; line: XZ[] }

/** A place beside a corner at `at`, and where its two walls lead from there. Free ends of walls are bare. */
interface Turn { x: number; z: number; at: XZ; walls: [XZ, XZ] | null }

/** Follows the floor straight to another place. The height there, or null when a wall or the end of the floor is in the way. */
export function straight(rooms: Rooms, from: Spot, x: number, z: number): number | null {
  const n = Math.max(1, Math.ceil(Math.hypot(x - from.x, z - from.z) / FAR));
  let [ax, az, y] = [from.x, from.z, from.y];
  for (let i = 1; i <= n; i++) {
    const [bx, bz] = [from.x + ((x - from.x) * i) / n, from.z + ((z - from.z) * i) / n];
    // Most lines end at a wall, and that is quicker to see than the floor.
    if (rooms.between(ax, az, bx, bz, y)) return null;
    const floor = follow(rooms, ax, az, bx, bz, y, true);
    if (floor === null) return null;
    [ax, az, y] = [bx, bz, floor];
  }
  return y;
}

/** Height at the end of a straight line that begins at height y, or null when the floor ends on the way, or a wall that only shows from another height is on it. */
function follow(rooms: Rooms, ax: number, az: number, bx: number, bz: number, y: number, walls = false): number | null {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / LOOK));
  const each = STRIDE / LOOK;
  const at = (k: number): XZ => [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
  for (let k = 0; k < n;) {
    // Level floor needs a look every metre. Stairs would be lost with that, so they get four.
    const far = Math.min(k + each, n);
    if (Math.abs((rooms.floorAt(...at(far), y) ?? Infinity) - y) < 0.02) { k = far; continue; }
    for (const end = far; k < end; k++) {
      const floor = rooms.floorAt(...at(k + 1), y);
      if (floor === null || (walls && Math.abs(floor - y) > 0.02 && rooms.between(...at(k), ...at(k + 1), floor))) return null;
      y = floor;
    }
  }
  return y;
}

/** Height at the end of a line of the graph, following the floor from its start. Null when the floor ends on the way. */
function followed(rooms: Rooms, line: XZ[], y: number): number | null {
  let height: number | null = y;
  for (let i = 1; i < line.length && height !== null; i++) height = follow(rooms, ...line[i - 1]!, ...line[i]!, height);
  return height;
}

/**
 * Places to stand beside the corners that a shortest way can bend at: those that stick out into a room, and the free
 * ends of walls beside openings. Somebody who walks along a wall from 1 to 2 has the room on the right, on the map with north up.
 */
function corners(rooms: Rooms, { x, y, z }: Spot, reach: number): Turn[] {
  const walls = rooms.near(x, z, y, reach);
  const name = (px: number, pz: number) => `${Math.round(px * 50)},${Math.round(pz * 50)}`;
  const begins = new Map(walls.map((w) => [name(w.x1, w.z1), w]));
  const ends = new Set(walls.map((w) => name(w.x2, w.z2)));
  const found = new Map<string, Turn>();
  const add = (px: number, pz: number, dx: number, dz: number, beside: Turn["walls"] = null) => {
    const size = ROUND / (Math.hypot(dx, dz) || 1);
    const spot = { x: px + dx * size, z: pz + dz * size, at: [px, pz] as XZ, walls: beside };
    found.set(`${Math.round(spot.x * 5)},${Math.round(spot.z * 5)}`, spot);
  };
  const along = (w: (typeof walls)[number]): XZ => {
    const length = Math.hypot(w.x2 - w.x1, w.z2 - w.z1) || 1;
    return [(w.x2 - w.x1) / length, (w.z2 - w.z1) / length];
  };
  for (const w of walls) {
    const [ux, uz] = along(w);
    const next = begins.get(name(w.x2, w.z2));
    if (next) {
      const [vx, vz] = along(next);
      if (ux * vz - uz * vx < -0.01) add(w.x2, w.z2, -uz - vz, ux + vx, [[-ux, -uz], [vx, vz]]);
    } else for (const side of [-1, 0, 1]) add(w.x2, w.z2, ux - uz * side, uz + ux * side);
    if (!ends.has(name(w.x1, w.z1))) for (const side of [-1, 0, 1]) add(w.x1, w.z1, -ux - uz * side, -uz + ux * side);
  }
  return [...found.values()];
}

/** Whether a line from here to a corner can bend round it: both walls lie on the same side. Between them it would only hit a wall. */
function bends(here: Spot, { at: [px, pz], walls }: Turn): boolean {
  if (!walls) return true;
  const [dx, dz] = [px - here.x, pz - here.z];
  const metres = Math.hypot(dx, dz);
  const [a, b] = walls.map(([wx, wz]) => (dx * wz - dz * wx) / (metres || 1)) as [number, number];
  // The line passes a little beside the corner, which counts for more from close by.
  const slack = 0.05 + (2 * ROUND) / (metres || 1);
  return Math.min(a, b) > -slack || Math.max(a, b) < slack;
}

/**
 * Every node that somebody in a room can walk to first, over the floor they stand on and round its walls.
 * `edges` are the paths of that floor, `doors` lead outside to the `ground`. Empty when the rooms have no way out that the map knows.
 */
export function leads(rooms: Rooms, me: Spot, nodes: PathNode[], edges: PathEdge[], doors: Exit[], ground?: (x: number, z: number) => number): Lead[] {
  for (const reach of REACH) {
    const found = within(reach, rooms, me, nodes, edges, doors, ground);
    if (found.length) return found;
  }
  return [];
}

function within(reach: number, rooms: Rooms, me: Spot, nodes: PathNode[], edges: PathEdge[], doors: Exit[], ground?: (x: number, z: number) => number): Lead[] {
  const close = edges.map((edge) => ({ edge, line: lineOf(nodes, edge) })).filter(({ line }) => project(line, me.x, me.z).distance < reach);
  const exits = doors.filter(({ door }) => Math.hypot(door.wall[0] - me.x, door.wall[1] - me.z) < reach);
  const found = new Map<string, Lead>();
  const keep = (name: string, lead: Lead) => { if (lead.metres < (found.get(name)?.metres ?? Infinity)) found.set(name, lead); };

  const open: Place[] = [{ ...me, metres: 0, line: [[me.x, me.z]] }];
  let turns: Turn[] | null = null;
  let first = Infinity;
  const most = () => Math.min(first + FURTHER, reach);
  while (open.length) {
    const here = open.splice(open.reduce((best, p, i) => (p.metres < open[best]!.metres ? i : best), 0), 1)[0]!;
    if (here.metres > most()) break;
    for (const [i, { edge, line }] of close.entries()) {
      const { along, distance } = project(line, here.x, here.z);
      if (here.metres + distance > most()) continue;
      // Stairs and steps take their own time, so only level ways to the same node can be told apart by their metres.
      const name = (node: number) => (edge.kind === "stairs" || edge.steps ? `${i} ${node}` : `${node}`);
      if ([edge.a, edge.b].every((node) => here.metres + Math.hypot(nodes[node]!.x - here.x, nodes[node]!.z - here.z) >= (found.get(name(node))?.metres ?? Infinity))) continue;
      const onward = from(line, along);
      const y = straight(rooms, here, ...onward[0]!);
      if (y === null) continue;
      const backward = from(line.toReversed(), lengthOf(line) - along);
      for (const [node, part] of [[edge.a, backward], [edge.b, onward]] as const) {
        const end = followed(rooms, part, y);
        // Only nodes under a roof have a height of their own.
        const floor = edge.in === undefined ? end : nodes[node]!.y;
        if (floor === undefined || floor === null || end === null || Math.abs(end - floor) > 0.6) continue;
        first = Math.min(first, here.metres + distance);
        // Straight to the node instead of over the middle of the corridor, where the floor allows it.
        const [nx, nz] = part.at(-1)!;
        const free = edge.kind !== "stairs" && !edge.steps ? straight(rooms, here, nx, nz) : null;
        const direct = free !== null && Math.abs(free - floor) < 0.6;
        const metres = here.metres + (direct ? Math.hypot(nx - here.x, nz - here.z) : distance + lengthOf(part));
        keep(name(node), direct ? { node, edge, place: edge.in ?? null, free: [...here.line, [nx, nz]], on: [], metres } : { node, edge, place: edge.in ?? null, free: [...here.line, part[0]!], on: part, metres });
      }
    }
    for (const { door, edge, place } of exits) {
      const turn = (door.facing * Math.PI) / 180;
      const [ox, oz] = [Math.sin(turn), -Math.cos(turn)];
      const [wx, wz] = door.wall;
      const y = straight(rooms, here, wx - ox * SILL, wz - oz * SILL);
      if (y === null || rooms.between(wx - ox * SILL, wz - oz * SILL, wx + ox * SILL, wz + oz * SILL, y)) continue;
      // The same spot upstairs has no door.
      if (ground && Math.abs(ground(wx + ox * SILL, wz + oz * SILL) - y) > 0.8) continue;
      const sill: XZ = [wx - ox * SILL, wz - oz * SILL];
      const out: XZ[] = [sill, [wx + ox * SILL, wz + oz * SILL]];
      // Some lines of the map end a little inside their door. Nobody goes back in for that.
      const node = nodes[door.node]!;
      if ((node.x - wx) * ox + (node.z - wz) * oz > SILL) out.push([node.x, node.z]);
      const metres = here.metres + lengthOf([here.line.at(-1)!, ...out]);
      first = Math.min(first, metres);
      keep(`door ${door.node}`, { node: door.node, edge, place, free: [...here.line, sill], on: out, metres });
    }
    // On round the corners that can be seen from here, each one settled once.
    turns = (turns ?? corners(rooms, me, reach)).filter((t) => t.x !== here.x || t.z !== here.z);
    for (const turn of turns) {
      const { x, z } = turn;
      const metres = here.metres + Math.hypot(x - here.x, z - here.z);
      const known = open.findIndex((p) => p.x === x && p.z === z);
      if (metres > most() || (known >= 0 && open[known]!.metres <= metres) || !bends(here, turn)) continue;
      const y = straight(rooms, here, x, z);
      if (y === null || [[SHOULDER, 0], [-SHOULDER, 0], [0, SHOULDER], [0, -SHOULDER]].some(([dx, dz]) => rooms.between(x, z, x + dx!, z + dz!, y))) continue;
      if (known >= 0) open.splice(known, 1);
      open.push({ x, y, z, metres, line: [...here.line, [x, z]] });
    }
  }
  return [...found.values()];
}

export const lengthOf = (line: XZ[]) => line.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - line[i - 1]![0], p[1] - line[i - 1]![1]) : 0), 0);

/** The part of a line from a distance along it to its end. */
function from(line: XZ[], along: number): XZ[] {
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const [[ax, az], [bx, bz]] = [line[i - 1]!, line[i]!];
    const length = Math.hypot(bx - ax, bz - az);
    if (walked + length >= along - 1e-9) {
      const t = length ? Math.min(Math.max((along - walked) / length, 0), 1) : 0;
      return [[ax + (bx - ax) * t, az + (bz - az) * t], ...line.slice(i)];
    }
    walked += length;
  }
  return [line.at(-1)!];
}
