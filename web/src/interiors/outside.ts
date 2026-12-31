import type { BufferGeometry } from "three/webgpu";
import { Builder, chance, join, Spot, whole, type Surface, type UV, type V3, type XZ } from "./build";
import type { Door, Outside, Plan } from "./plan";
import { HOLE, SILL } from "./shell";
import { triangles } from "./solids";

/** Craigie Hall's own materials: the longest of these passages leads there. No photo shows any of them. */
const CRAIGIE: Surface = ["concrete#b3a58d", 0xb3a58d];
const GLASS: Surface = ["glass#4e585c", 0x4e585c];
const FLAT: Surface = ["roof#b9b2a3", 0xb9b2a3];
/** Doorsteps, whatever the floor behind the door, and the metal under the leaves. They share one draw. */
const STEP: Surface = ["concrete#vertex", 0xaaa69d];
const METAL: Surface = ["concrete#vertex", 0x7b8084];
/** Metres that the sides of a doorstep go down. The ground before a door lies up to 0.16 m below it. */
const DEEP = 0.25;
/** Doors whose hole took the foot of the pier to their right: it hangs over the step. `wide` metres from the middle its own front begins again. */
const PIERS = [{ x: 163.282, z: -152.453, wide: 1.264, high: 0.09, out: 0.622 }];
const PIER: Surface = ["concrete#vertex", 0xad9e8d];
/** Metres of floor and roof beyond the room itself. */
const UNDER = 0.35;
const OVER = 0.35;
/** The outer wall stands this far behind the inner one, as in data/build_interiors.py. */
const SKIN = 0.22;

/** A window of the room: its lower left corner on the inner wall, seen from inside. */
export interface Pane { spot: Spot; wide: number; high: number }

/** One mesh to be. Beyond `seen` metres nobody can make it out. */
export interface Skin { material: string; geometry: BufferGeometry; seen: number }

/** Connectors stand deep in a slot between two buildings. */
const SEEN = 80;

/**
 * The outside of passages that stand free between two buildings and belong to neither: walls, windows, underside,
 * roof and piers, one geometry per material; and a small one for each connector. All sheets look outwards, so people inside never see them.
 */
export function outside({ outsides }: Plan, panes: readonly Pane[], ground: (x: number, z: number) => number): Skin[] {
  const bridges = outsides.filter((o) => o.wall === undefined);
  return [...skins(bridges, panes, ground), ...outsides.filter((o) => o.wall !== undefined).flatMap((o) => skins([o], [], ground).map((skin) => ({ ...skin, seen: SEEN })))];
}

/** The steps before all doors, one mesh. Sun, lamps, rain and snow reach them like the ground beside them. */
export function doorsteps(doors: readonly Door[], steps: Iterable<V3[]>): Skin {
  const build = new Builder();
  build.open = 0.9;
  const byDoor = new Map<Door, V3[][]>();
  for (const part of steps) {
    const [x, , z] = part[0]!;
    const door = doors.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));
    byDoor.set(door, [...(byDoor.get(door) ?? []), part]);
  }
  for (const [door, parts] of byDoor) for (const part of parts) {
    build.polygon(STEP, part, (p) => [p[0], p[2]], 0.1, 0.17);
    part.forEach((p, i) => {
      const q = part[(i + 1) % part.length]!;
      const [dx, dz] = [q[0] - p[0], q[2] - p[2]];
      const m = Math.hypot(dx, dz);
      if (m < 0.01) return;
      // Where the step ends, but not behind the frame, a side goes down into the ground.
      const [x, z] = [(p[0] + q[0]) / 2 - (dz / m) * 0.01, (p[2] + q[2]) / 2 + (dx / m) * 0.01];
      if ((x - door.x) * door.ax + (z - door.z) * door.az < SILL || parts.some((other) => other !== part && within(other, x, z))) return;
      build.upright(STEP, p[0], p[2], q[0], q[2], [p[1] - DEEP, q[1] - DEEP], [p[1], q[1]], 0, 0.25, 0.17);
    });
  }
  for (const { x, y, z, ax, az } of doors) {
    const s = new Spot(x, y, z, az, -ax);
    s.box(build, METAL, -HOLE, HOLE, 0, 0.012, SILL, 0.15, "ft", 0.1);
    for (const { wide, high, out } of PIERS.filter((p) => Math.hypot(p.x - x, p.z - z) < 0.1)) s.box(build, PIER, HOLE, wide, -0.02, high, -0.15, out, "fl", 0.25);
  }
  return finished(build)[0]!;
}

/** Whether a place lies in a flat, convex piece that looks up. */
const within = (part: readonly V3[], x: number, z: number) => part.every(([ax, , az], i) => {
  const [bx, , bz] = part[(i + 1) % part.length]!;
  return (bx - ax) * (z - az) - (bz - az) * (x - ax) < 1e-6;
});

function skins(outsides: readonly Outside[], panes: readonly Pane[], ground: (x: number, z: number) => number): Skin[] {
  const build = new Builder();
  const flat = (p: V3): UV => [p[0], p[2]];
  for (const { y, h, ring, ends, frames, wall } of outsides) {
    // A connector is small: its walls and roof share one material, each with its own colour.
    const [WALL, ROOF] = wall === undefined ? [CRAIGIE, FLAT] : [["concrete#vertex", wall] as Surface, ["concrete#vertex", FLAT[1]] as Surface];
    const corners = Array.from({ length: ring.length / 2 }, (_, k): XZ => [ring[k * 2]!, ring[k * 2 + 1]!]);
    const low = wall === undefined ? y - UNDER : Math.min(...corners.map(([x, z]) => ground(x, z))) - 0.3;
    const top = y + h + OVER;
    corners.forEach((p, k) => {
      if (ends.includes(k)) return;
      const q = corners[(k + 1) % corners.length]!;
      const m = Math.hypot(q[0] - p[0], q[1] - p[1]);
      // Against the outline, so that the open air is on the left.
      const s = new Spot(q[0], 0, q[1], (p[0] - q[0]) / m, (p[1] - q[1]) / m);
      build.open = 0.6;
      build.upright(WALL, q[0], q[1], p[0], p[1], [low, low], [top, top], 0, (v) => 0.15 + 0.2 * chance(v[0], v[2], 5));
      build.open = 1;
      s.box(build, ROOF, -0.06, m + 0.06, top - 0.02, top + 0.1, -0.12, 0.06, "fktb", 0.2, 0.4);
    });
    for (const [a, b, c] of triangles([ring])) {
      const at = ([x, z]: XZ, up: number): V3 => [x, up, z];
      build.open = 1;
      build.polygon(ROOF, [at(c, top), at(b, top), at(a, top)], flat, 0.2);
      if (wall !== undefined) continue;
      build.open = 0.25;
      build.polygon(WALL, [at(a, low), at(b, low), at(c, low)], flat, 0.35);
    }
    for (let k = 0; k < frames.length; k += 5) {
      const s = new Spot(frames[k]!, 0, frames[k + 1]!, frames[k + 2]!, frames[k + 3]!);
      const half = frames[k + 4]!;
      build.open = 0.5;
      for (const o of [-half, half]) {
        const foot = s.moved(0, 0, o);
        s.box(build, WALL, -0.18, 0.18, ground(foot.x, foot.z) - 0.4, low, o - 0.15, o + 0.15, "fklr", 0.35, 0.3);
      }
      s.box(build, WALL, -0.18, 0.18, low - 0.35, low, -half - 0.15, half + 0.15, "fklrb", 0.3, 0.3);
      s.box(build, WALL, -0.18, 0.18, low, low + 0.01, -half - 0.15, half + 0.15, "t", 0.3, 0.3);
    }
  }
  for (const { spot, wide, high } of panes) {
    if (!outsides.some(({ y, ring }) => Math.abs(y - spot.y) < 3 && near(ring, spot.x, spot.z))) continue;
    const s = spot.moved(wide, 0, -SKIN - 0.03).turned(180);
    const random = Math.floor(chance(spot.x, spot.z, 6) * 255) / 255;
    build.open = 0.6;
    for (const half of [0, 1]) {
      const [a, b] = [(half * wide) / 2, ((half + 1) * wide) / 2];
      build.polygon(GLASS, [s.at(a, 0, 0), s.at(b, 0, 0), s.at(b, high, 0), s.at(a, high, 0)], (p, i) => [i === 1 || i === 2 ? b : a, 0.85 + p[1] - s.y], (p) => (p[1] - s.y > high / 2 ? 0.1 : 0.35), [0, 1, 1, 0], random);
    }
    // A frame in front, with a bar in the middle and a sill.
    for (const u of [-0.06, wide / 2 - 0.03, wide]) s.box(build, CRAIGIE, u, u + 0.06, -0.06, high + 0.06, -0.03, 0.03, "flr", 0.1, 0.4);
    s.box(build, CRAIGIE, 0, wide, high, high + 0.06, -0.03, 0.03, "fb", 0.1, 0.4);
    s.box(build, CRAIGIE, -0.1, wide + 0.1, -0.08, 0, -0.03, 0.08, "flrtb", 0.2, 0.5);
  }
  return finished(build);
}

function finished(build: Builder): Skin[] {
  return [...build.done()].map(([material, part]) => {
    const geometry = whole(join([part]));
    // Only rooms carry their own light.
    geometry.deleteAttribute("sheet");
    return { material, geometry, seen: Infinity };
  });
}

/** Whether a point lies within half a metre of an outline. */
function near(ring: readonly number[], x: number, z: number): boolean {
  for (let k = 0; k < ring.length; k += 2) {
    const [ax, az, bx, bz] = [ring[k]!, ring[k + 1]!, ring[(k + 2) % ring.length]!, ring[(k + 3) % ring.length]!];
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0), 1);
    if (Math.hypot(ax + dx * t - x, az + dz * t - z) < 0.5) return true;
  }
  return false;
}
