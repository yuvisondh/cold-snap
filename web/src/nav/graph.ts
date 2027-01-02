/** The walking graph in data/osm/paths.json, and quick lookups by position. */

export interface PathNode {
  x: number;
  z: number;
  /** Floor inside a building. Buildings count their floors differently. */
  level?: number;
  /** 1 or 2 on a bridge deck, -1 in a tunnel. */
  layer?: number;
  /** Height of the modelled floor, in world metres. Only indoors. */
  y?: number;
}

export interface PathEdge {
  a: number;
  b: number;
  /** Metres along the edge. */
  m: number;
  kind: "outdoor" | "indoor" | "stairs";
  on: "path" | "sidewalk" | "crossing" | "road" | "parking" | "plaza" | "bridge" | "corridor" | "tunnel" | "elevator";
  /** Present only under a roof: the place id, or null in tunnels and buildings that are not in our list. */
  in?: string | null;
  /** Bends between a and b, as x and z. */
  pts?: [number, number][];
  /** The bends that people take instead, where a corner of the rooms sticks into the line they were drawn along. */
  walk?: [number, number][];
  /** On the map, but the building model has no opening or no room for it. Nobody is sent this way. */
  shut?: boolean;
  name?: string;
  /** Stairs: true when they climb from a to b. */
  up?: boolean;
  slope?: number;
  layer?: number;
  /** The map says wheelchairs cannot use it or has a raised curb there, or a flight of steps in the model lies on it. */
  noWheels?: boolean;
  /** All that bars wheels here is a known ramp steeper than 1:12: its slope in percent. */
  ramp?: number;
  /** Parts that rise more than 1:12 over a full 2 m as drawn, curbs left out: where each begins and ends. From wheels.test.ts. */
  steep?: [XZ, XZ][];
  /** Goes over a curb, and the map does not say that it is lowered. From wheels.test.ts. */
  curb?: boolean;
  /** Modelled flights on a line that the map does not call stairs: where each begins and ends, as x and z. */
  steps?: [XZ, XZ][];
  /** Joins a door to the nearest path; not in the map. */
  guess?: boolean;
  /** Listed by the university but not in the map; not verified on site. */
  byHand?: boolean;
}

export interface Entrance {
  node: number;
  /** "inside" means the place is only reached through its neighbours. */
  kind: "main" | "yes" | "secondary" | "shop" | "parking" | "staircase" | "service" | "inside";
  x: number;
  z: number;
  /** Where the door stands, as x and z: the modelled one, or else the nearest point of the City wall. */
  wall: [number, number];
  /** Compass degrees you face when you walk out. */
  facing: number;
  /** A residence door that needs a key. */
  private?: boolean;
  guess?: boolean;
  /** The building model has no way in here. */
  closed?: boolean;
  /** Whole centimetres from the doorstep down to the ground as drawn, where that is more than 5. From wheels.test.ts. */
  step?: number;
}

/** What is known of a room besides its doors. */
export interface Room {
  /** As the building counts its floors: "1", "B1". */
  floor?: string;
  /** Nobody knows its door: the way ends on its floor, or at the building where not even that is known. */
  door?: false;
}

export interface PathsFile {
  nodes: PathNode[];
  edges: PathEdge[];
  /** `door` is the modelled door, as x, z and facing, where it is not the spot on the City wall. */
  places: Record<string, Room & { entrances: (Omit<Entrance, "x" | "z"> & { door?: [number, number, number] })[] }>;
}

export type XZ = [number, number];

/** The full line of an edge, from its node a to its node b. */
export function lineOf(nodes: PathNode[], e: PathEdge): XZ[] {
  const a = nodes[e.a]!;
  const b = nodes[e.b]!;
  return [[a.x, a.z], ...(e.walk ?? e.pts ?? []), [b.x, b.z]];
}

/** Distance from a point to a line, and how far along the line the nearest spot is. */
export function project(line: XZ[], x: number, z: number): { distance: number; along: number } {
  let best = Infinity;
  let along = 0;
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1]!;
    const dx = line[i]![0] - ax;
    const dz = line[i]![1] - az;
    const length = Math.hypot(dx, dz);
    const t = length ? Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (length * length), 0), 1) : 0;
    const distance = Math.hypot(ax + t * dx - x, az + t * dz - z);
    if (distance < best) {
      best = distance;
      along = walked + t * length;
    }
    walked += length;
  }
  return { distance: best, along };
}

/** From where to where along a line these stretches of its edge reach. Those beside a part of an edge do not. */
export function reaches(line: XZ[], stretches: [XZ, XZ][] = []): [number, number][] {
  return stretches.map((ends) => ends.map(([x, z]) => project(line, x, z).along).sort((a, b) => a - b) as [number, number])
    .filter(([from, to]) => to - from > 0.1);
}

/** Finds out whether a position is in a corridor, without looking at every edge. */
export class IndoorMap {
  private static readonly CELL = 8;
  /** How far from a corridor's centre line still counts as inside. */
  private static readonly REACH = 4;
  /** Cell key to line pieces: x, z, x, z, then 1 indoors or 0 outdoors, then 1 when above or below ground. */
  private readonly cells = new Map<number, number[]>();

  constructor(nodes: PathNode[], edges: PathEdge[]) {
    const { CELL, REACH } = IndoorMap;
    for (const e of edges) {
      const line = lineOf(nodes, e);
      const away = e.layer || e.on === "tunnel" ? 1 : 0;
      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1]!;
        const [bx, bz] = line[i]!;
        for (let c = Math.floor((Math.min(ax, bx) - REACH) / CELL); c <= Math.floor((Math.max(ax, bx) + REACH) / CELL); c++) {
          for (let r = Math.floor((Math.min(az, bz) - REACH) / CELL); r <= Math.floor((Math.max(az, bz) + REACH) / CELL); r++) {
            const cell = this.cells.get(key(c, r));
            const piece = [ax, az, bx, bz, e.in === undefined ? 0 : 1, away];
            if (cell) cell.push(...piece);
            else this.cells.set(key(c, r), piece);
          }
        }
      }
    }
  }

  has(x: number, z: number, offGround: boolean): boolean {
    const cell = this.cells.get(key(Math.floor(x / IndoorMap.CELL), Math.floor(z / IndoorMap.CELL)));
    if (!cell) return false;
    let inside = IndoorMap.REACH ** 2;
    let outside = Infinity;
    for (let i = 0; i < cell.length; i += 6) {
      if (cell[i + 5] && !offGround) continue;
      const ax = cell[i]!;
      const az = cell[i + 1]!;
      const dx = cell[i + 2]! - ax;
      const dz = cell[i + 3]! - az;
      const size = dx * dx + dz * dz;
      const t = size ? Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / size, 0), 1) : 0;
      const d = (ax + t * dx - x) ** 2 + (az + t * dz - z) ** 2;
      if (cell[i + 4]) inside = Math.min(inside, d);
      else outside = Math.min(outside, d);
    }
    return inside < IndoorMap.REACH ** 2 && inside <= outside;
  }
}

const key = (col: number, row: number) => col * 100_000 + row;
