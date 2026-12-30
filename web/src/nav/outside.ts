/** The walls of the City's buildings, for somebody in the open who stands beside one. */
import { Barriers } from "../interiors/barriers";
import { Edge, type Piece, type Wall } from "../interiors/plan";
import type { Building } from "../world/buildings";
import type { Rooms } from "./inside";

/** Walls lower than this can be walked over, and those that begin higher above the ground walked under. */
const LOW = 0.6;
const HIGH = 2;

/** All open ground as one big room, with the buildings standing in it. */
export function openGround(buildings: Building[], ground: (x: number, z: number) => number): Rooms {
  const pieces: Piece[] = [];
  const walls: Wall[] = [];
  for (const { faces, over } of buildings) {
    if (over !== undefined) continue;
    for (const face of faces) {
      // Twice the area seen from the east and from the south: together the way the wall looks, away from the building.
      let [nx, ny, nz] = [0, 0, 0];
      face.forEach(([ax, ay, az], i) => {
        const [bx, by, bz] = face[(i + 1) % face.length]!;
        nx += (ay - by) * (az + bz);
        ny += (az - bz) * (ax + bx);
        nz += (ax - bx) * (ay + by);
      });
      const flat = Math.hypot(nx, nz);
      if (flat < 0.2 || Math.abs(ny) > flat) continue;
      // Along the wall with the open ground on the right, as rooms have it.
      const [dx, dz] = [nz / flat, -nx / flat];
      const along = face.map(([x, , z]) => x * dx + z * dz);
      const [from, to] = [face[along.indexOf(Math.min(...along))]!, face[along.indexOf(Math.max(...along))]!];
      const y = ground((from[0] + to[0]) / 2, (from[2] + to[2]) / 2);
      const heights = face.map((p) => p[1]);
      const foot = Math.min(...heights);
      if (Math.max(...heights) < y + LOW || foot > y + HIGH || Math.hypot(to[0] - from[0], to[2] - from[2]) < 0.05) continue;
      walls.push([pieces.length, from[0], from[2], to[0], to[2], Edge.Outer]);
      pieces.push({ place: null, kind: "floor", y: Math.min(foot, y), h: Math.max(...heights) - Math.min(foot, y), rings: [] });
    }
  }
  const { between, near } = new Barriers({ pieces, walls, doors: [], lifts: [], signs: [], outsides: [], nodes: [] });
  return { floorAt: ground, between, near };
}
