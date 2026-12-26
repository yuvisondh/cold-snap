import { ShapeUtils, Vector2 } from "three/webgpu";
import type { Building } from "../world/buildings";

/** Lines people walk along, as [x1, z1, x2, z2], and the doors of buildings. */
export interface Ways {
  lines: [number, number, number, number][];
  /** A point on a City wall, and the City building ids it may belong to. */
  doors: { x: number; z: number; buildings: string[] }[];
}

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
 */
export function wallMesh(building: Building, ways: Ways, groundAt: (x: number, z: number) => number): WallMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const add = (points: [number, number, number][], flat: Flat) => {
    const start = vertices.length / 3;
    for (const point of points) vertices.push(...point);
    for (const t of ShapeUtils.triangulateShape(flat.map(([a, b]) => new Vector2(a, b)), [])) indices.push(start + t[0]!, start + t[1]!, start + t[2]!);
  };

  const walls: Wall[] = [];
  for (const face of building.faces) {
    const wall = asWall(face);
    if (!wall) {
      // A roof within reach of the camera. Floors and low slabs are left out: the ground is the floor.
      const lowest = Math.min(...face.map((p) => p[1] - groundAt(p[0], p[2])));
      if (lowest > 2.2 && lowest < REACH) add(face, face.map(([x, , z]) => [x, z]));
    } else if (wall.bottom < groundAt(wall.x, wall.z) + REACH) {
      walls.push(wall);
    }
  }

  const doorways = findDoorways(building, walls, ways, groundAt);
  for (const wall of walls) {
    let pieces: Flat[] = [wall.outline];
    for (const { x, z, radius, top } of doorways) {
      const away = (x - wall.x) * wall.nx + (z - wall.z) * wall.nz;
      if (Math.abs(away) >= radius) continue;
      const middle = (x - wall.x) * wall.dx + (z - wall.z) * wall.dz;
      const half = Math.sqrt(radius * radius - away * away);
      if (middle + half <= wall.from || middle - half >= wall.to || wall.bottom > top) continue;
      pieces = pieces.flatMap((piece) => {
        const inside = clip(clip(piece, 0, -1, -(middle + half)), 0, 1, middle - half);
        return [clip(piece, 0, -1, -(middle - half)), clip(piece, 0, 1, middle + half), clip(inside, 1, 1, top)].filter((p) => p.length > 2);
      });
    }
    for (const piece of pieces) {
      add(piece.map(([along, up]) => {
        const out = wall.tilt * (up - wall.y);
        return [wall.x + wall.dx * along + wall.nx * out, up, wall.z + wall.dz * along + wall.nz * out];
      }), piece);
    }
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), openings: doorways.length };
}

function findDoorways(building: Building, walls: Wall[], ways: Ways, groundAt: (x: number, z: number) => number) {
  const doorways: { x: number; z: number; radius: number; top: number }[] = [];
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
