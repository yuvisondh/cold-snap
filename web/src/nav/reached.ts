import places from "../../../data/campus/places.json";
import doors from "../../../data/osm/doors.json";
import city from "./outlines.json";

/** Somebody has reached a building when they are inside it or this many metres from its walls. */
const REACH = 4;

interface Place { id: string; x: number; z: number; shapes: string[] }
type Ring = number[][];

/** The station is no building of the City's: both platforms and the gap between them. */
const PLACES: Place[] = [{ id: "STATION", x: 423, z: -251, shapes: ["STATION"] }, ...places];
const outlines: Record<string, Ring[]> = { ...city, STATION: [[[409, -262], [437, -262], [437, -240], [409, -240]]] };

/** Boxes around each outline, so most questions end early. */
const boxes = Object.entries(outlines).map(([shape, rings]) => {
  const xs = rings.flatMap((ring) => ring.map((p) => p[0]!));
  const zs = rings.flatMap((ring) => ring.map((p) => p[1]!));
  return {
    rings, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
    owners: PLACES.filter((place) => place.shapes.includes(shape)),
  };
});

/** True when a point has reached one particular place, even where two buildings touch. */
export function hasReached(id: string, x: number, z: number): boolean {
  return boxes.some((box) =>
    box.owners.some((place) => place.id === id) &&
    x >= box.minX - REACH && x <= box.maxX + REACH && z >= box.minZ - REACH && z <= box.maxZ + REACH &&
    nearestOwner(box.owners, x, z).id === id &&
    box.rings.some((ring) => gapTo(ring, x, z) <= REACH));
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
