import rows from "../../../data/campus/places.json";
import doors from "../../../data/osm/doors.json";
import type { Place } from "../contracts";
import city from "./outlines.json";

/** The C-Train station, which has no building code. This spot, for labels, is midway between Calgary Transit stops 6816 and 8566. */
export const STATION: Place = { id: "STATION", name: "University Station", use: "services", x: 423, z: -251, shapes: ["STATION"], also: [] };

/** Every place a race can use and a passport can stamp. */
export const PLACES: Place[] = [STATION, ...(rows as Place[])];

/** You have reached a building when you are inside it or this many metres from its walls. */
export const REACH = 4;

type Ring = number[][];
const outlines: Record<string, Ring[]> = {
  ...city.outlines,
  // Both platforms and the gap between them.
  STATION: [[[409, -262], [437, -262], [437, -240], [409, -240]]],
};
const starts = city.starts as unknown as Record<string, [number, number]>;

/** Boxes around each outline, so most distance questions end early. */
const boxes = Object.entries(outlines).map(([shape, rings]) => {
  const xs = rings.flatMap((ring) => ring.map((p) => p[0]!));
  const zs = rings.flatMap((ring) => ring.map((p) => p[1]!));
  return {
    rings, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
    owners: PLACES.filter((place) => place.shapes.includes(shape)),
  };
});

export const placeById = (id: string): Place | undefined => PLACES.find((place) => place.id === id);

/** The middle of the bridge deck, in front of the station's upper doors: the platform below has no way out that routes know. */
const STATION_START = { x: 423.9, z: -244.5, y: 10 };

/** Where a race from this place begins: open ground beside the building. `y` is given only above the ground. */
export function startOf(place: Place): { x: number; z: number; y?: number } {
  if (place.id === STATION.id) return STATION_START;
  const [x, z] = starts[place.id] ?? [place.x, place.z];
  return { x, z };
}

/** The place whose walls are within `metres` of a point, or null in the open. */
export function placeAt(x: number, z: number, metres = REACH): Place | null {
  let nearest: Place | null = null;
  let best = metres;
  for (const box of boxes) {
    if (x < box.minX - metres || x > box.maxX + metres || z < box.minZ - metres || z > box.maxZ + metres) continue;
    const gap = Math.min(...box.rings.map((ring) => gapTo(ring, x, z)));
    if (gap > best || (gap === best && nearest)) continue;
    best = gap;
    nearest = nearestOwner(box.owners, x, z);
  }
  return nearest;
}

/** True when a point has reached one particular place, even where two buildings touch. */
export function hasReached(id: string, x: number, z: number): boolean {
  return boxes.some((box) =>
    box.owners.some((place) => place.id === id) &&
    x >= box.minX - REACH && x <= box.maxX + REACH && z >= box.minZ - REACH && z <= box.maxZ + REACH &&
    nearestOwner(box.owners, x, z).id === id &&
    box.rings.some((ring) => gapTo(ring, x, z) <= REACH));
}

/** The outlines of a place in world metres, for drawing its goal. Shared buildings return the whole building. */
export function outlineOf(place: Place): Ring[] {
  return place.shapes.flatMap((shape) => outlines[shape] ?? []);
}

/** The middle of a place and, where it shares a shape with others, its doors. */
const spots = new Map(PLACES.map((p) => [p.id, [[p.x, p.z], ...((doors as Record<string, number[][]>)[p.id] ?? [])]]));

/** The Engineering blocks and Craigie Hall are one shape in the City data: each part belongs to the closest name or door. */
function nearestOwner(owners: Place[], x: number, z: number): Place {
  const away = (p: Place) => Math.min(...spots.get(p.id)!.map(([px, pz]) => (px! - x) ** 2 + (pz! - z) ** 2));
  return owners.reduce((a, b) => (away(b) < away(a) ? b : a));
}

/** Metres from a point to an outline, 0 inside it. */
function gapTo(ring: Ring, x: number, z: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j] as [number, number];
    const [bx, bz] = ring[i] as [number, number];
    if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
    const dx = bx - ax, dz = bz - az;
    const along = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    const gx = ax + along * dx - x, gz = az + along * dz - z;
    best = Math.min(best, gx * gx + gz * gz);
  }
  return inside ? 0 : Math.sqrt(best);
}
