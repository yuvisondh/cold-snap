/** The walls of the buildings as they are drawn, for somebody in the open who stands beside one. */
import frontsUrl from "../../../data/campus/fronts.json?url";
import { Barriers } from "../interiors/barriers";
import { Edge, type Piece, type Wall } from "../interiors/plan";
import type { Building } from "../world/buildings";
import type { Rooms } from "./inside";

/** Walls lower than this can be walked over, and those that begin higher above the ground walked under. */
const LOW = 0.6;
const HIGH = 2;

/** data/campus/fronts.json: the walls that the building models draw where people stand, cut open at every door. */
export interface Fronts {
  /** The model of each City shape that has one. */
  shapes: Record<string, string>;
  /** City shape, x, z, x, z, and the heights of foot and top. Somebody who walks from the first point to the second has the open ground on the left. */
  walls: [shape: string, x1: number, z1: number, x2: number, z2: number, low: number, high: number][];
}

let loading: Promise<Fronts> | null = null;

/** Loads the drawn walls once. Without the file the City's walls do for all buildings. */
export const loadFronts = (): Promise<Fronts> => (loading ??= fetch(frontsUrl).then((r) => r.json() as Promise<Fronts>).catch(() => ({ shapes: {}, walls: [] })));

/** All open ground as one big room, with the buildings standing in it: as their model draws them, or else as the City does. */
export function openGround(buildings: Building[], ground: (x: number, z: number) => number, fronts: Fronts): Rooms {
  const pieces: Piece[] = [];
  const walls: Wall[] = [];
  /** Along the wall with the open ground on the right, as rooms have it. */
  const add = (x1: number, z1: number, x2: number, z2: number, foot: number, top: number) => {
    const y = ground((x1 + x2) / 2, (z1 + z2) / 2);
    if (top < y + LOW || foot > y + HIGH || Math.hypot(x2 - x1, z2 - z1) < 0.05) return;
    walls.push([pieces.length, x1, z1, x2, z2, Edge.Outer]);
    pieces.push({ place: null, kind: "floor", y: Math.min(foot, y), h: top - Math.min(foot, y), rings: [] });
  };
  for (const [, x1, z1, x2, z2, low, high] of fronts.walls) add(x2, z2, x1, z1, low, high);
  for (const { id, faces, over } of buildings) {
    if (over !== undefined || fronts.shapes[id]) continue;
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
      const [dx, dz] = [nz / flat, -nx / flat];
      const along = face.map(([x, , z]) => x * dx + z * dz);
      const [from, to] = [face[along.indexOf(Math.min(...along))]!, face[along.indexOf(Math.max(...along))]!];
      const heights = face.map((p) => p[1]);
      add(from[0], from[2], to[0], to[2], Math.min(...heights), Math.max(...heights));
    }
  }
  const { between, near } = new Barriers({ pieces, walls, doors: [], lifts: [], signs: [], outsides: [], nodes: [] });
  return { floorAt: ground, between, near };
}
