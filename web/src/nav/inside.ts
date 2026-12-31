/** The first metres of a walk from any spot: round the walls of its own floor, or of the buildings outside, to the paths. */
import { lineOf, project, type Entrance, type PathEdge, type PathNode, type XZ } from "./graph";

/** What the drawn rooms know. The page hands over `world.indoor`. */
export interface Rooms {
  /** Floor under feet at height y, or null outside every room. */
  floorAt(x: number, z: number, y: number): number | null;
  /** The first solid wall between two places, with `things` furniture as well, or null. For a piece of furniture `thing` has its corners, the room on the right of its sides. */
  between(x1: number, z1: number, x2: number, z2: number, y: number, things?: boolean): { thing?: XZ[] } | null;
  /** The solid walls within `reach` metres. */
  near(x: number, z: number, y: number, reach: number): { x1: number; z1: number; x2: number; z2: number }[];
}

interface Spot { x: number; y: number; z: number }

/** A way from the person to a node: `free` over the floor, then `on` the edge, or out of a `door` to it. */
export interface Lead { node: number; edge: PathEdge; place: string | null; free: XZ[]; on: XZ[]; metres: number; door?: Entrance }

/** A door to the open, the path it leads to, and whose door it is. */
export interface Exit { door: Entrance; edge: PathEdge; place: string }

/** Metres between two looks at the floor where it rises and where it is level, and at the walls. */
const LOOK = 0.25;
const STRIDE = 1;
const FAR = 6;
/** Metres kept from the corner of a wall. A person is 0.28 m from the middle to the shoulder. */
const ROUND = 0.42;
const SHOULDER = 0.3;
const SIDES: XZ[] = [[SHOULDER, 0], [-SHOULDER, 0], [0, SHOULDER], [0, -SHOULDER]];
/**
 * Metres around the person that are searched, and more only while there is no path yet. In a hall people walk straight
 * where the map draws its corridors round. Beyond this that is worth a few seconds more, and takes ten times as long to find.
 */
const REACH = [50, 100, 250];
/** Metres past the first path after which nothing better is expected. */
const FURTHER = 30;
/** Metres in front of and behind a door that count as its sill. */
const SILL = 0.7;

/** Where a way has come to, and the corner it bends round there. */
interface Place extends Spot { metres: number; line: XZ[]; turn?: Turn }

/** A straight line still to be tried, from a place to a corner, a path or a door: the least metres to a path this way, and what to do at its end. */
interface Try { least: number; go(): void }

/** A place beside a corner at `at`, where its two walls lead from there (free ends of walls are bare), and the least metres on to a path. */
interface Turn { x: number; z: number; at: XZ; walls: [XZ, XZ] | null; thing?: boolean; least: number }

/** Follows the floor straight to another place. The height there, or null when a wall or the end of the floor is in the way. `hit` hears of furniture. */
export function straight(rooms: Rooms, from: Spot, x: number, z: number, hit?: (thing: XZ[]) => void): number | null {
  const n = Math.max(1, Math.ceil(Math.hypot(x - from.x, z - from.z) / FAR));
  const at = (i: number): XZ => [from.x + ((x - from.x) * i) / n, from.z + ((z - from.z) * i) / n];
  let level = 0;
  // Most lines end at a wall of the same floor, and walls are much quicker to look at than floors.
  for (; level < n; level++) {
    const wall = rooms.between(...at(level), ...at(level + 1), from.y, true);
    if (!wall) continue;
    if (Math.abs((rooms.floorAt(...at(level), from.y) ?? Infinity) - from.y) > 0.02) break;
    if (wall.thing) hit?.(wall.thing);
    return null;
  }
  let { y } = from;
  for (let i = 0; i < n; i++) {
    const wall = i < level && y === from.y ? null : rooms.between(...at(i), ...at(i + 1), y, true);
    if (wall?.thing) hit?.(wall.thing);
    const floor = wall ? null : follow(rooms, ...at(i), ...at(i + 1), y, true);
    if (floor === null) return null;
    y = floor;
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
      if (floor === null || (walls && Math.abs(floor - y) > 0.02 && rooms.between(...at(k), ...at(k + 1), floor, true))) return null;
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
 * ends of walls beside openings, on both sides: from straight before an end a line could run on inside the wall.
 * Somebody who walks along a wall from 1 to 2 has the room on the right, on the map with north up.
 */
function corners(rooms: Rooms, { x, y, z }: Spot, reach: number): (Turn | null)[] {
  const walls = rooms.near(x, z, y, reach);
  const name = (px: number, pz: number) => `${Math.round(px * 50)},${Math.round(pz * 50)}`;
  const begins = new Map(walls.map((w) => [name(w.x1, w.z1), w]));
  const ends = new Set(walls.map((w) => name(w.x2, w.z2)));
  const found: (Turn | null)[] = [];
  for (const { x1, z1, x2, z2 } of walls) {
    const next = begins.get(name(x2, z2));
    const [ux, uz] = toward([x1, z1], [x2, z2]);
    if (next) found.push(bend([x1, z1], [x2, z2], [next.x2, next.z2]));
    else for (const side of [-1, 1]) found.push(beside([x2, z2], ux - uz * side, uz + ux * side));
    if (!ends.has(name(x1, z1))) for (const side of [-1, 1]) found.push(beside([x1, z1], -ux - uz * side, -uz + ux * side));
  }
  return found;
}

/** The direction from one place to another, 1 long. */
function toward([ax, az]: XZ, [bx, bz]: XZ): XZ {
  const length = Math.hypot(bx - ax, bz - az) || 1;
  return [(bx - ax) / length, (bz - az) / length];
}

function beside(at: XZ, dx: number, dz: number, walls: Turn["walls"] = null): Turn {
  const size = ROUND / (Math.hypot(dx, dz) || 1);
  return { x: at[0] + dx * size, z: at[1] + dz * size, at, walls, least: 0 };
}

/** The place beside the corner of two walls, or null when the corner does not stick out into the room. */
function bend(before: XZ, at: XZ, after: XZ): Turn | null {
  const [ux, uz] = toward(before, at);
  const [vx, vz] = toward(at, after);
  return ux * vz - uz * vx < -0.01 ? beside(at, -uz - vz, ux + vx, [[-ux, -uz], [vx, vz]]) : null;
}

/** Whether a line between here and a corner can bend round it: both walls lie on the same side. Between them it would only hit a wall. */
function bends(here: { x: number; z: number }, { at: [px, pz], walls }: Turn): boolean {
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
 * For `wheels` a door with a step before it does not end the search: a level one may lie further on.
 */
export function leads(rooms: Rooms, me: Spot, nodes: PathNode[], edges: PathEdge[], doors: Exit[], ground?: (x: number, z: number) => number, wheels = false): Lead[] {
  let found: Lead[] = [];
  for (const reach of REACH) {
    found = within(reach, rooms, me, nodes, edges, doors, ground, wheels);
    if (found.some(({ door }) => !wheels || !door?.step)) break;
  }
  return found;
}

function within(reach: number, rooms: Rooms, me: Spot, nodes: PathNode[], edges: PathEdge[], doors: Exit[], ground: ((x: number, z: number) => number) | undefined, wheels: boolean): Lead[] {
  const close = edges.map((edge) => ({ edge, line: lineOf(nodes, edge) })).filter(({ line }) => project(line, me.x, me.z).distance < reach);
  const exits = doors.filter(({ door }) => Math.hypot(door.wall[0] - me.x, door.wall[1] - me.z) < reach);
  const found = new Map<string, Lead>();
  const keep = (name: string, lead: Lead) => { if (lead.metres < (found.get(name)?.metres ?? Infinity)) found.set(name, lead); };

  // A line is tried when its turn comes, first the one that can lead to a path soonest: most are never needed. Furniture
  // counts from the moment it stands in the way of one. Without it ways are only shorter, so nothing better is missed.
  const tries = new Queue();
  const reached: Place[] = [];
  const settled = new Set<Turn>();
  const things = new Set<XZ[]>();
  const spots = new Set<string>();
  const turns: Turn[] = [];
  let first = Infinity;
  const most = () => Math.min(first + FURTHER, reach);
  /** Metres to the nearest path or door, if nothing stood between. */
  const least = (x: number, z: number) => Math.min(
    ...close.map(({ line }) => project(line, x, z).distance), ...exits.map(({ door }) => Math.hypot(door.wall[0] - x, door.wall[1] - z) - SILL));

  const consider = (more: (Turn | null)[]) => {
    for (const turn of more) {
      const name = turn && `${Math.round(turn.x * 5)},${Math.round(turn.z * 5)}`;
      if (!name || spots.has(name)) continue;
      spots.add(name);
      turn.least = least(turn.x, turn.z);
      turns.push(turn);
      for (const here of reached) aim(here, turn);
    }
  };
  const hit = (thing: XZ[]) => {
    if (things.has(thing)) return;
    things.add(thing);
    consider(thing.map((at, i) => ({ ...bend(thing.at(i - 1)!, at, thing[(i + 1) % thing.length]!)!, thing: true })));
  };
  const aim = (here: Place, turn: Turn) => {
    const { x, z } = turn;
    const metres = here.metres + Math.hypot(x - here.x, z - here.z);
    if (settled.has(turn) || metres + turn.least > most() || !bends(here, turn) || (here.turn && !bends(turn, here.turn))) return;
    tries.add({ least: metres + turn.least, go() {
      if (settled.has(turn)) return;
      const y = straight(rooms, here, x, z, hit);
      if (y === null) return;
      settled.add(turn);
      if (SIDES.some(([dx, dz]) => rooms.between(x, z, x + dx, z + dz, y, true))) {
        // Another thing goes on where this one ends, as the boards of a rink do. Then there may be room straight in front of it.
        if (turn.thing) consider(turn.walls!.map(([wx, wz], i) => beside(turn.at, i ? -wz : wz, i ? wx : -wx, [[wx, wz], [-wx, -wz]])));
        return;
      }
      arrive({ x, y, z, metres, line: [...here.line, [x, z]], turn });
    } });
  };
  const join = (here: Place, i: number, { edge, line }: (typeof close)[number]) => {
    const { along, distance } = project(line, here.x, here.z);
    const metres = here.metres + distance;
    // Stairs and steps take their own time, so only level ways to the same node can be told apart by their metres.
    const name = (node: number) => (edge.kind === "stairs" || edge.steps ? `${i} ${node}` : `${node}`);
    const known = () => [edge.a, edge.b].every((node) => here.metres + Math.hypot(nodes[node]!.x - here.x, nodes[node]!.z - here.z) >= (found.get(name(node))?.metres ?? Infinity));
    if (metres > most() || known()) return;
    tries.add({ least: metres, go() {
      if (known()) return;
      const onward = from(line, along);
      const y = straight(rooms, here, ...onward[0]!, hit);
      if (y === null) return;
      const backward = from(line.toReversed(), lengthOf(line) - along);
      for (const [node, part] of [[edge.a, backward], [edge.b, onward]] as const) {
        const end = followed(rooms, part, y);
        // Only nodes under a roof have a height of their own.
        const floor = edge.in === undefined ? end : nodes[node]!.y;
        if (floor === undefined || floor === null || end === null || Math.abs(end - floor) > 0.6) continue;
        first = Math.min(first, metres);
        // Straight to the node instead of over the middle of the corridor, where the floor allows it.
        const [nx, nz] = part.at(-1)!;
        const free = edge.kind !== "stairs" && !edge.steps ? straight(rooms, here, nx, nz, hit) : null;
        const direct = free !== null && Math.abs(free - floor) < 0.6;
        const place = edge.in ?? null;
        keep(name(node), direct
          ? { node, edge, place, free: [...here.line, [nx, nz]], on: [], metres: here.metres + Math.hypot(nx - here.x, nz - here.z) }
          : { node, edge, place, free: [...here.line, part[0]!], on: part, metres: metres + lengthOf(part) });
      }
    } });
  };
  const leave = (here: Place, { door, edge, place }: Exit) => {
    const turn = (door.facing * Math.PI) / 180;
    const [ox, oz] = [Math.sin(turn), -Math.cos(turn)];
    const [wx, wz] = door.wall;
    const sill: XZ = [wx - ox * SILL, wz - oz * SILL];
    const metres = here.metres + Math.hypot(sill[0] - here.x, sill[1] - here.z);
    if (metres > most()) return;
    tries.add({ least: metres, go() {
      const y = straight(rooms, here, ...sill, hit);
      if (y === null || rooms.between(...sill, wx + ox * SILL, wz + oz * SILL, y, true)) return;
      // The same spot upstairs has no door.
      if (ground && Math.abs(ground(wx + ox * SILL, wz + oz * SILL) - y) > 0.8) return;
      const out: XZ[] = [sill, [wx + ox * SILL, wz + oz * SILL]];
      // Some lines of the map end a little inside their door. Nobody goes back in for that.
      const node = nodes[door.node]!;
      if ((node.x - wx) * ox + (node.z - wz) * oz > SILL) out.push([node.x, node.z]);
      if (!wheels || !door.step) first = Math.min(first, metres + lengthOf(out));
      keep(`door ${door.node}`, { node: door.node, edge, place, free: [...here.line, sill], on: out, metres: metres + lengthOf(out), door });
    } });
  };
  const arrive = (here: Place) => {
    reached.push(here);
    close.forEach((path, i) => join(here, i, path));
    for (const exit of exits) leave(here, exit);
    for (const turn of turns) aim(here, turn);
  };

  consider(corners(rooms, me, reach));
  arrive({ ...me, metres: 0, line: [[me.x, me.z]] });
  for (let next = tries.take(); next && next.least <= most(); next = tries.take()) next.go();
  return [...found.values()];
}

/** Gives back the shortest of what was put in. */
class Queue {
  private readonly heap: Try[] = [];

  add(item: Try): void {
    const { heap } = this;
    let i = heap.push(item) - 1;
    for (let up = (i - 1) >> 1; i > 0 && heap[up]!.least > item.least; i = up, up = (i - 1) >> 1) heap[i] = heap[up]!;
    heap[i] = item;
  }

  take(): Try | undefined {
    const { heap } = this;
    const top = heap[0];
    const last = heap.pop();
    if (!last || !heap.length) return top;
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down + 1 < heap.length && heap[down + 1]!.least < heap[down]!.least) down++;
      if (down >= heap.length || heap[down]!.least >= last.least) break;
      heap[i] = heap[down]!;
      i = down;
    }
    heap[i] = last;
    return top;
  }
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
