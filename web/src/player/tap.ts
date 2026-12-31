import type { Under } from "./camera";
import type { Footing } from "./walker";

interface XYZ { x: number; y: number; z: number }
type Land = Pick<Footing, "floorAt" | "heightAt">;

/** Metres that a floor may lie below the ground and still be seen from outside, through a door. */
const SUNK = 0.6;
/** The ground can rise this much between two looks. More is a wall of earth, and the place is at its foot. */
const BANK = 1.5;
/** Metres between two looks at the floor on a straight way, and the highest step between them. */
const LOOK = 0.3;
const EDGE = 1;
/** Outer radius of the ring shown at the place, and how far it floats above the floor. */
export const RING = 0.42;
const FLOAT = 0.05;
/** From this slope on there may be steps. Their treads stand out half a riser above the slope that feet follow. */
const FLIGHT = 0.2;
const TREAD = 0.09;

/**
 * Where a look from `from` along `direction` meets what people walk on, or null, and whether that is the floor of a room.
 * `far` is how far it goes until a wall. Somebody `inside` taps on the floor of that storey, not on the ground below it or above it.
 */
export function tapped(from: XYZ, direction: XYZ, far: number, inside: boolean, under: Under, heightAt: Land["heightAt"]): XYZ & { room: boolean } | null {
  // A little higher than the look, so that a floor is still found by the first step below it.
  const below = (x: number, y: number, z: number) => {
    const { top, room } = under(x, y + 0.3, z);
    const ground = heightAt(x, z);
    return room && (inside || top > ground - SUNK) ? { floor: top, room } : { floor: ground, room: false };
  };
  let before = { reach: 0, above: 0, floor: -Infinity };
  for (let d = 1; d < 90; d += 0.25 + d * 0.01) {
    const reach = Math.min(d, far);
    const [x, y, z] = [from.x + direction.x * reach, from.y + direction.y * reach, from.z + direction.z * reach];
    let { floor, room } = below(x, y, z);
    // At the edge of a floor the step may already have gone through it. Otherwise the look has left through a door: from there on it meets the ground.
    if (inside && !room && y <= before.floor) [floor, room] = [before.floor, true];
    if (floor - y > BANK && before.reach) {
      const back = reach - before.reach;
      return { x: x - direction.x * back, y: before.floor, z: z - direction.z * back, room: inside };
    }
    if (y <= floor) {
      const back = (reach - before.reach) * (before.above > 0 ? (floor - y) / (before.above + floor - y) : 0);
      const at = { x: x - direction.x * back, y: floor, z: z - direction.z * back, room };
      const there = below(at.x, floor, at.z);
      return there.room === room ? { ...at, y: there.floor } : at;
    }
    if (d >= far) return { x, y: floor, z, room };
    inside &&= room;
    before = { reach, above: y - floor, floor };
  }
  return null;
}

/** Whether the floor under a straight way leads from one place to the other: up and down stairs, but not over the edge of a gallery. */
export function leads(from: XYZ, to: XYZ, { floorAt, heightAt }: Land): boolean {
  const far = Math.hypot(to.x - from.x, to.z - from.z);
  let { y } = from;
  for (let d = LOOK; d < far + LOOK; d += LOOK) {
    const t = Math.min(d / far, 1);
    const [x, z] = [from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t];
    const next = floorAt(x, z, y) ?? heightAt(x, z);
    if (Math.abs(next - y) > EDGE) return false;
    y = next;
  }
  return Math.abs(y - to.y) < SUNK;
}

/** How the ring lies at a place: its slope towards the east and the south, and how far up its middle is, so that no step covers any of it. */
export function lying({ x, y, z, room }: XYZ & { room: boolean }, { floorAt, heightAt }: Land): { east: number; south: number; up: number } {
  /** Metres that the floor rises from the middle to the rim. Over an edge it counts as level. */
  const rise = (a: number, b: number) => {
    const [rx, rz] = [x + a * RING, z + b * RING];
    const there = (room ? floorAt(rx, rz, y) ?? y : heightAt(rx, rz)) - y;
    return Math.abs(there) > RING ? 0 : there;
  };
  const [east, south] = [(rise(1, 0) - rise(-1, 0)) / (2 * RING), (rise(0, 1) - rise(0, -1)) / (2 * RING)];
  let over = 0;
  for (let k = 0; k < 16; k++) {
    const [a, b] = [Math.sin((k * Math.PI) / 8), Math.cos((k * Math.PI) / 8)];
    over = Math.max(over, rise(a, b) - (east * a + south * b) * RING);
  }
  return { east, south, up: over + FLOAT + (Math.hypot(east, south) > FLIGHT ? TREAD : 0) };
}
