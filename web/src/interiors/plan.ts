/** The indoor plan made by data/build_interiors.py: floors, walls, doors and lifts, in world metres. No three.js here. */

export interface Piece {
  /** Place id, or null in tunnels and buildings that are not in our list. */
  place: string | null;
  kind: "floor" | "ramp" | "stairs" | "lobby" | "hall";
  /** What a hall is for. */
  use?: "food" | "library" | "atrium" | "museum" | "foyer" | "ice" | "lounge" | "study" | "lobby";
  /** Ceiling lamps: x, z, and the direction of their long side, four numbers each. */
  lamps?: number[];
  /** Middles of furniture in a hall as x, z, x, z, ..., and the way it is turned. */
  spots?: number[];
  way?: [number, number];
  /** Height from floor to ceiling. */
  h: number;
  /** Outline first, then holes, as x, z, x, z, ... */
  rings: number[][];
  /** Height of a flat floor. */
  y?: number;
  /** A slope from (x, z, y) to (x, z, y). */
  slope?: [number, number, number, number, number, number];
}

/** What stands on the edge of a floor. */
export const enum Edge { Inner, Outer, Step, Header = 4 }

/** Piece index, x1, z1, x2, z2, kind of edge. The room is on the left when looking from 1 to 2 with +z towards you. */
export type Wall = [piece: number, x1: number, z1: number, x2: number, z2: number, kind: Edge];

export interface Door {
  place: string;
  kind: string;
  /** Middle of the sill on the building's front, and the way out. */
  x: number; y: number; z: number;
  ax: number; az: number;
  /** Its leaves turn into the building, because something stands in their way outside. */
  inwards?: boolean;
  /** Degrees its leaves turn, if not 90. */
  widest?: number;
  /** How far behind its front the rooms end, where that is more than the depth of its frame. */
  back?: number;
}

export interface Lift {
  place: string | null;
  x: number; z: number;
  /** The way its doors look. */
  ax: number; az: number;
  /** Floor heights it stops at, lowest first. */
  stops: number[];
}

/** A sign over the middle of a corridor for people who walk towards it, against (ax, az). */
export interface Sign {
  x: number; y: number; z: number;
  ax: number; az: number;
  lines: ["left" | "up" | "right", place: string][];
  /** The same for people who come from the other side. */
  back: Sign["lines"];
}

/**
 * The outline of a passage that no City building covers. Edge k runs from corner k to the next; `ends` lie inside a building.
 * `frames` carry it, clear of roads: x, z, the direction of the passage and from its middle to a column, five numbers each.
 * One with a `wall` colour closes the open slot between two buildings: it has no windows and stands on the ground.
 */
export interface Outside { y: number; h: number; ring: number[]; ends: number[]; frames: number[]; wall?: number }

export interface Plan {
  pieces: Piece[];
  walls: Wall[];
  doors: Door[];
  lifts: Lift[];
  signs: Sign[];
  outsides: Outside[];
  /** Index in data/osm/paths.json and floor height. */
  nodes: [number, number][];
}

/** How far a foot reaches up or down to the floor of a corridor. */
const UP = 0.4;
const DOWN = 1;
/** Neighbouring floors can lie a hair apart. */
const CRACK = 0.004;
const CELL = 4;
const key = (column: number, row: number) => column * 100_000 + row;

export function heightOf({ y, slope }: Piece, x: number, z: number): number {
  if (!slope) return y!;
  const [ax, az, ay, bx, bz, by] = slope;
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0), 1);
  return ay + (by - ay) * t;
}

/** Finds the indoor floor under a pair of feet. */
export class Floors {
  /** Pieces in each square of the campus, and whether they fill it. Only at edges is there anything to work out. */
  private readonly cells = new Map<number, { i: number; full: boolean }[]>();

  constructor(private readonly pieces: Piece[]) {
    pieces.forEach(({ rings }, i) => {
      const [minX, maxX, minZ, maxZ] = boxOf(rings[0]!);
      for (let c = Math.floor((minX - CRACK) / CELL); c <= Math.floor((maxX + CRACK) / CELL); c++) {
        for (let r = Math.floor((minZ - CRACK) / CELL); r <= Math.floor((maxZ + CRACK) / CELL); r++) {
          const [x, z] = [(c + 0.5) * CELL, (r + 0.5) * CELL];
          const full = toEdge(rings, x, z) > CELL * Math.SQRT1_2 + 2 * CRACK;
          if (full && !contains(rings, x, z)) continue;
          const list = this.cells.get(key(c, r));
          if (list) list.push({ i, full });
          else this.cells.set(key(c, r), [{ i, full }]);
        }
      }
    });
  }

  /** The piece a person with feet at height y stands on, or -1 outside. */
  under(x: number, z: number, y: number): number {
    const list = this.cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return -1;
    const found = this.look(list, x, z, y);
    if (found >= 0) return found;
    for (const [dx, dz] of [[CRACK, CRACK], [-CRACK, CRACK], [CRACK, -CRACK], [-CRACK, -CRACK]] as const) {
      const near = this.look(list, x + dx, z + dz, y);
      if (near >= 0) return near;
    }
    return -1;
  }

  floorAt = (x: number, z: number, y: number): number | null => {
    const i = this.under(x, z, y);
    return i < 0 ? null : heightOf(this.pieces[i]!, x, z);
  };

  private look(list: { i: number; full: boolean }[], x: number, z: number, y: number): number {
    let best = -Infinity;
    let found = -1;
    for (const { i, full } of list) {
      const piece = this.pieces[i]!;
      const floor = heightOf(piece, x, z);
      if (floor > best && floor <= y + UP && floor >= y - DOWN && (full || contains(piece.rings, x, z))) [best, found] = [floor, i];
    }
    return found;
  }
}

export function boxOf(ring: number[]): [minX: number, maxX: number, minZ: number, maxZ: number] {
  let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) {
    minX = Math.min(minX, ring[i]!);
    maxX = Math.max(maxX, ring[i]!);
    minZ = Math.min(minZ, ring[i + 1]!);
    maxZ = Math.max(maxZ, ring[i + 1]!);
  }
  return [minX, maxX, minZ, maxZ];
}

/** Metres from a point to the nearest edge of an area. */
function toEdge(rings: number[][], x: number, z: number): number {
  let least = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [ax, az, dx, dz] = [ring[j]!, ring[j + 1]!, ring[i]! - ring[j]!, ring[i + 1]! - ring[j + 1]!];
      const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0), 1);
      least = Math.min(least, Math.hypot(ax + dx * t - x, az + dz * t - z));
    }
  }
  return least;
}

/** Whether a point lies in an area with holes. Rings are x, z, x, z, ... */
export function contains(rings: number[][], x: number, z: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
    }
  }
  return inside;
}

/** What a camera can see of the rooms: it is in a "room", close enough to a "door" to look in, or out on the "street" with nothing to draw. */
export function sight(floors: Floors, doors: Door[], camera: { x: number; y: number; z: number }, indoors: boolean, doorstep: number): "room" | "door" | "street" {
  if (indoors || floors.floorAt(camera.x, camera.z, camera.y - 1.6) !== null) return "room";
  return doors.some((d) => Math.hypot(d.x - camera.x, d.z - camera.z) < doorstep && Math.abs(d.y - camera.y) < 12) ? "door" : "street";
}
