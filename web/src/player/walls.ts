import { ShapeUtils, Vector2 } from "three/webgpu";
import { holesIn } from "../buildings/openings";
import type { Fronts } from "../nav";
import type { Building } from "../world/buildings";

/** Lines people walk along, as [x1, z1, x2, z2], and the doors of buildings. */
export interface Ways {
  lines: [number, number, number, number][];
  /** A point on a City wall, and the City building ids it may belong to. */
  doors: { x: number; z: number; buildings: string[] }[];
}

/** An upright wall as a building's model draws it: the City shape it belongs to, its two ends, and from which height to which. */
export type Front = Fronts["walls"][number];

/** What is drawn in place of a City building: the walls of its model at the height of people, or null for the City's own shape. */
export type Drawn = Front[] | null;

/** The triangles of upright walls go round to the left for somebody who looks at them from inside the building. */
export interface WallMesh {
  vertices: Float32Array;
  indices: Uint32Array;
  /** How many places it can be entered. */
  openings: number;
}

const DOOR_RADIUS = 1.3;
const DOOR_HEIGHT = 2.7;
/** Walls and roofs that start higher than this above the ground matter to nobody on foot. */
const REACH = 9;

type Flat = [along: number, up: number][];

interface Wall {
  /** Middle of the face, the direction along it, and its outward direction, seen from above. */
  x: number; y: number; z: number;
  dx: number; dz: number;
  nx: number; nz: number;
  /** How far the face moves outwards per metre up. Zero for a vertical wall. */
  tilt: number;
  outline: Flat;
  from: number; to: number;
  bottom: number;
}

/**
 * The walls of a City building as triangles, with a doorway cut wherever a walking line passes
 * through a wall or a known door stands in it. Without this, no building could be entered.
 *
 * With `drawn`, people are stopped by what they see and by nothing else. Where a model is drawn, its walls stand, and the City's
 * only above everybody's head, for the camera. A City shape that is drawn itself is open only where its picture is.
 */
export function wallMesh(building: Building, ways: Ways, groundAt: (x: number, z: number) => number, drawn?: Drawn): WallMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const add = (points: [number, number, number][], flat: Flat) => {
    const start = vertices.length / 3;
    for (const point of points) vertices.push(...point);
    for (const [a, b, c] of ShapeUtils.triangulateShape(flat.map(([u, v]) => new Vector2(u, v)), []) as [number, number, number][]) {
      const [p, q, r] = [flat[a]!, flat[b]!, flat[c]!];
      const left = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]) > 0;
      indices.push(start + a, start + (left ? b : c), start + (left ? c : b));
    }
  };

  const walls: Wall[] = [];
  for (const face of building.faces) {
    const wall = asWall(face);
    if (!wall) {
      // A roof within reach of the camera. Floors and low slabs are left out: the ground is the floor.
      const heights = face.map((p) => p[1] - groundAt(p[0], p[2]));
      const lowest = Math.min(...heights);
      // Where the City's shape is drawn, a roof may come down to the ground, such as the tennis dome.
      const dome = drawn === null && facesUp(face) && Math.max(...heights) > 1.5;
      if (lowest < REACH && (lowest > 2.2 || dome)) add(face, face.map(([x, , z]) => [x, z]));
    } else if (wall.bottom < groundAt(wall.x, wall.z) + REACH) {
      walls.push(wall);
    }
  }

  const doorways = drawn === undefined ? findDoorways(building, walls, ways, groundAt) : [];
  let openings = doorways.length;
  for (const wall of walls) {
    let pieces: Flat[] = [wall.outline];
    const holes = drawn === undefined ? doorways.flatMap((doorway) => holeOf(doorway, wall)) : drawn ? [belowHead(wall, groundAt)] : drawnHoles(wall);
    if (drawn === null) openings += holes.length;
    for (const { from, to, top } of holes) {
      pieces = pieces.flatMap((piece) => {
        const inside = clip(clip(piece, 0, -1, -to), 0, 1, from);
        return [clip(piece, 0, -1, -from), clip(piece, 0, 1, to), clip(inside, 1, 1, top)].filter((p) => p.length > 2);
      });
    }
    for (const piece of pieces) {
      add(piece.map(([along, up]) => {
        const out = wall.tilt * (up - wall.y);
        return [wall.x + wall.dx * along + wall.nx * out, up, wall.z + wall.dz * along + wall.nz * out];
      }), piece);
    }
  }
  for (const [, x1, z1, x2, z2, low, high] of drawn ?? []) {
    const start = vertices.length / 3;
    vertices.push(x1, low, z1, x2, low, z2, x2, high, z2, x1, high, z1);
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), openings };
}

/** A hole in a wall: from where to where along it, and up to which height. */
interface Hole { from: number; to: number; top: number }

/** The holes with which a City wall is drawn. */
function drawnHoles({ x, z, dx, dz, from, to }: Wall): Hole[] {
  return holesIn([x + dx * from, 0, z + dz * from], dx, dz, to - from).map(({ u0, u1, high }) => ({ from: from + u0, to: from + u1, top: high }));
}

/** All of a wall that somebody on foot could touch. */
function belowHead({ x, z, dx, dz, from, to }: Wall, groundAt: (x: number, z: number) => number): Hole {
  return { from, to, top: Math.max(...[from, (from + to) / 2, to].map((along) => groundAt(x + dx * along, z + dz * along))) + DOOR_HEIGHT };
}

interface Doorway { x: number; z: number; radius: number; top: number }

function holeOf({ x, z, radius, top }: Doorway, wall: Wall): Hole[] {
  const away = (x - wall.x) * wall.nx + (z - wall.z) * wall.nz;
  if (Math.abs(away) >= radius) return [];
  const middle = (x - wall.x) * wall.dx + (z - wall.z) * wall.dz;
  const half = Math.sqrt(radius * radius - away * away);
  if (middle + half <= wall.from || middle - half >= wall.to || wall.bottom > top) return [];
  return [{ from: middle - half, to: middle + half, top }];
}

function findDoorways(building: Building, walls: Wall[], ways: Ways, groundAt: (x: number, z: number) => number): Doorway[] {
  const doorways: Doorway[] = [];
  const open = (x: number, z: number, radius: number) => {
    if (doorways.some((d) => Math.hypot(d.x - x, d.z - z) < 0.3 && d.radius >= radius)) return;
    doorways.push({ x, z, radius, top: groundAt(x, z) + DOOR_HEIGHT });
  };
  // Only walls someone on foot would bump into.
  const blocking = walls.filter((w) => w.bottom < groundAt(w.x, w.z) + 1.9);

  for (const line of ways.lines) {
    // A little longer at both ends: where two buildings touch, a corridor may start between their two walls.
    const length = Math.hypot(line[2] - line[0], line[3] - line[1]) || 1;
    const ex = ((line[2] - line[0]) / length) * 0.5;
    const ez = ((line[3] - line[1]) / length) * 0.5;
    const [x1, z1, x2, z2] = [line[0] - ex, line[1] - ez, line[2] + ex, line[3] + ez];
    for (const wall of blocking) {
      const before = (x1 - wall.x) * wall.nx + (z1 - wall.z) * wall.nz;
      const after = (x2 - wall.x) * wall.nx + (z2 - wall.z) * wall.nz;
      if (before * after > 0 || before === after) continue;
      const t = before / (before - after);
      const x = x1 + (x2 - x1) * t;
      const z = z1 + (z2 - z1) * t;
      const along = (x - wall.x) * wall.dx + (z - wall.z) * wall.dz;
      if (along < wall.from - 0.3 || along > wall.to + 0.3) continue;
      // A line that grazes the wall needs a wider gap.
      const steepness = Math.abs(before - after) / Math.hypot(x2 - x1, z2 - z1);
      open(x, z, Math.min(DOOR_RADIUS / Math.max(steepness, 0.1), 3.2));
    }
  }

  for (const door of ways.doors) {
    const ours = door.buildings.includes(building.id);
    // The next building may touch this one exactly where the door is.
    let best = ours ? 5 : 0.8;
    let at: [number, number] | null = null;
    for (const wall of blocking) {
      const along = Math.min(Math.max((door.x - wall.x) * wall.dx + (door.z - wall.z) * wall.dz, wall.from), wall.to);
      const x = wall.x + wall.dx * along;
      const z = wall.z + wall.dz * along;
      const distance = Math.hypot(door.x - x, door.z - z);
      if (distance < best) best = distance, at = [x, z];
    }
    if (at) open(...at, DOOR_RADIUS);
  }
  return doorways;
}

function facesUp(face: Building["faces"][number]): boolean {
  return face.reduce((sum, [ax, , az], i) => {
    const [bx, , bz] = face[(i + 1) % face.length]!;
    return sum + (az - bz) * (ax + bx);
  }, 0) > 0;
}

function asWall(face: Building["faces"][number]): Wall | null {
  let nx = 0, ny = 0, nz = 0, x = 0, y = 0, z = 0;
  face.forEach(([ax, ay, az], i) => {
    const [bx, by, bz] = face[(i + 1) % face.length]!;
    nx += (ay - by) * (az + bz);
    ny += (az - bz) * (ax + bx);
    nz += (ax - bx) * (ay + by);
    x += ax / face.length;
    y += ay / face.length;
    z += az / face.length;
  });
  const flat = Math.hypot(nx, nz);
  if (flat === 0 || Math.abs(ny) > flat * 0.32) return null;
  nx /= flat;
  nz /= flat;
  const dx = -nz;
  const dz = nx;
  const outline: Flat = face.map(([px, py, pz]) => [(px - x) * dx + (pz - z) * dz, py]);
  const alongs = outline.map((p) => p[0]);
  return {
    x, y, z, dx, dz, nx, nz, tilt: -ny / flat, outline,
    from: Math.min(...alongs), to: Math.max(...alongs), bottom: Math.min(...outline.map((p) => p[1])),
  };
}

/** Keeps the part of an outline where sign * coordinate >= limit. Axis 0 is along the wall, 1 is up. */
function clip(outline: Flat, axis: 0 | 1, sign: 1 | -1, limit: number): Flat {
  const kept: Flat = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const da = a[axis] * sign - limit;
    const db = b[axis] * sign - limit;
    if (da >= 0) kept.push(a);
    if (da * db < 0) {
      const t = da / (da - db);
      kept.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  });
  return kept;
}
