import { Box3, BufferGeometry, InstancedMesh, Matrix4, Mesh, Raycaster, Vector3 } from "three/webgpu";
import type { Route } from "../contracts";
import type { Indoor } from "../interiors";
import { isLift, isRide } from "../player/route";
import type { World } from "../world/world";

const DOWN = new Vector3(0, -1, 0);
/** Metres a floor may rise or drop between two looks, a metre apart. */
const UP = 0.6;
const DROP = 1.2;
/** Metres a line may run beside a deck before it counts as having left it. */
const GAP = 3;

/** Metres at the doors of a lift that may have no floor. */
const SILL = 1;

/** Heights around a floor where others may lie, close enough together to miss none. */
const HEIGHTS = Array.from({ length: 33 }, (_, i) => i - 16);

/** The campus in squares of 16 m, each with a number. */
const along = (metres: number) => Math.floor(metres / 16);
const squareAt = (col: number, row: number) => col * 4096 + row;
/** What a mesh has on each square: the numbers of its copies, or of the corners of its triangles, and from the first look on a mesh of only those. */
const squares = new WeakMap<Mesh, Map<number, number[] | Mesh>>();

/** Notes what a mesh has on each square. It stays true because these meshes never move: what somebody can push is not asked. */
function squaresOf(mesh: Mesh): Map<number, number[] | Mesh> {
  const found = new Map<number, number[]>(), box = new Box3(), at = new Matrix4(), corner = new Vector3();
  const note = (numbers: number[]) => {
    for (let col = along(box.min.x); col <= along(box.max.x); col++) for (let row = along(box.min.z); row <= along(box.max.z); row++) {
      const here = found.get(squareAt(col, row));
      if (here) here.push(...numbers);
      else found.set(squareAt(col, row), [...numbers]);
    }
  };
  const { geometry, matrixWorld } = mesh, { index, attributes: { position } } = geometry;
  if (mesh instanceof InstancedMesh) {
    geometry.computeBoundingBox();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, at);
      box.copy(geometry.boundingBox!).applyMatrix4(at.premultiply(matrixWorld));
      note([i]);
    }
  } else {
    for (let i = 0; i < (index ?? position!).count; i += 3) {
      const corners = [i, i + 1, i + 2].map((k) => index?.getX(k) ?? k);
      box.makeEmpty();
      for (const k of corners) box.expandByPoint(corner.fromBufferAttribute(position!, k).applyMatrix4(matrixWorld));
      note(corners);
    }
  }
  return found;
}

/** The part of a mesh around a place. A ray tries every copy and every triangle of what it is sent at, and there are thousands on campus. */
function partAt(mesh: Mesh, x: number, z: number): Mesh | undefined {
  let parts = squares.get(mesh);
  if (!parts) squares.set(mesh, (parts = squaresOf(mesh)));
  const square = squareAt(along(x), along(z)), here = parts.get(square);
  if (!Array.isArray(here)) return here;
  let part: Mesh;
  if (mesh instanceof InstancedMesh) {
    const copies = new InstancedMesh(mesh.geometry, mesh.material, here.length), at = new Matrix4();
    here.forEach((i, k) => (mesh.getMatrixAt(i, at), copies.setMatrixAt(k, at)));
    part = copies;
  } else {
    part = new Mesh(new BufferGeometry().setAttribute("position", mesh.geometry.attributes.position!).setIndex(here), mesh.material);
    // That of the whole mesh will do, and takes no look at every corner.
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    part.geometry.boundingSphere = mesh.geometry.boundingSphere;
  }
  part.matrixWorld = mesh.matrixWorld;
  parts.set(square, part);
  return part;
}

/** Places one metre apart along the first part of a line. */
function metresOf(points: { x: number; z: number }[], most: number): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (let i = 1; i < points.length && out.length < most; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const n = Math.floor(Math.hypot(b.x - a.x, b.z - a.z));
    for (let k = 1; k <= n && out.length < most; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  return out;
}

/** A lift on a route: which step it is, where it stands, and the heights of the floors it joins. `floor` is the name of the one it goes to, where that is known. */
export interface Ride { step: number; x: number; z: number; from: number; to: number; floor?: string }

/** Metres from a lift where people are told to take it. */
const NEAR = 15;

/** The lift someone has to take next, once they are close to it and still on the floor where it starts. */
export const rideHere = (rides: Ride[], me: { x: number; y: number; z: number; indoors: boolean }): Ride | undefined =>
  rides.find((r) => me.indoors && Math.abs(me.y - r.from) < 1.5 && Math.abs(me.y - r.to) > 1.5 && Math.hypot(r.x - me.x, r.z - me.z) < NEAR);

/** "up to floor 8", or else "down 1 floor", reckoned: floors on campus are about four metres apart. */
export function rideWords(from: number, to: number, floor?: string): string {
  if (floor) return `${to < from ? "down" : "up"} to ${floor.startsWith("B") ? "the basement" : `floor ${floor}`}`;
  const floors = Math.max(1, Math.round(Math.abs(to - from) / 4));
  return `${to < from ? "down" : "up"} ${floors} ${floors === 1 ? "floor" : "floors"}`;
}

/**
 * Gives every point of a route the height of the floor a walker has there, by following that floor from `start`.
 * The map knows only the ground, which is wrong on the station's bridge: the way crosses under itself there.
 * Returns the lifts on the way, and says in their steps where they go.
 */
export function followFloor(route: Route, start: number, world: Pick<World, "solids" | "heightAt"> & { indoor: Pick<Indoor, "floorAt"> | null }): Ride[] {
  const rides: Ride[] = [];
  const ray = new Raycaster();
  const solids = world.solids.filter((mesh: Mesh) => !["push", "room", "furniture", "wall"].includes(mesh.userData.collider));
  let y = start, lost = 0, bare = Infinity, lift = false;
  let last: { x: number; z: number } | null = null;
  const look = (x: number, z: number, inside: boolean, metres: number) => {
    const floor = inside ? world.indoor?.floorAt(x, z, y) : null;
    if (floor != null) return (bare = 0), (y = floor);
    // The doors of a lift lie in a wall, where there is no floor.
    if (lift && (bare += metres) < SILL) return y;
    const ground = world.heightAt(x, z);
    ray.set(new Vector3(x, y + UP, z), DOWN);
    ray.far = UP + DROP;
    const deck = ray.intersectObjects(solids.flatMap((mesh) => partAt(mesh, x, z) ?? []), false)[0]?.point.y;
    lost = deck === undefined && y - ground > DROP ? lost + metres : 0;
    if (deck !== undefined || !lost || lost > GAP) y = Math.max(deck ?? -Infinity, ground);
    return y;
  };
  for (const [i, step] of route.steps.entries()) {
    // A lift goes to the other floor that carries the next metres of the way.
    if (isLift(step) && world.indoor) {
      const from = y;
      // The graph knows the floor on which the next step begins. Only where it does not, the way itself has to tell.
      const after = route.steps[i + 1]?.points[0] ?? step.points.at(-1)!;
      const known = world.indoor.floorAt(after.x, after.z, after.y) ?? (step.points.some((p) => isRide(p, after)) ? after.y : null);
      if (known !== null && Math.abs(known - from) > 1) y = known;
      else {
        const next = metresOf(route.steps.slice(i + 1).flatMap((s) => s.points), 8);
        const floors = new Set(next.flatMap((p) => HEIGHTS.map((h) => world.indoor!.floorAt(p.x, p.z, y + h))));
        const carries = (floor: number) => next.filter((p) => world.indoor!.floorAt(p.x, p.z, floor) !== null).length;
        y = [...floors].filter((f) => f !== null && Math.abs(f - from) > 1).reduce<number>((best, f) => (best === from || carries(f!) > carries(best) ? f! : best), from);
      }
      // One steps in on the old floor and out on the new one, where the doors may stand elsewhere.
      const out = step.points.findIndex((p, k) => k > 0 && Math.abs(step.points[k - 1]!.y - from) < 1 && Math.abs(p.y - from) > 1);
      step.points.forEach((p, k) => (p.y = out < 0 || k < out ? from : y));
      last = step.points.at(-1) ?? last;
      if (last && y !== from) {
        rides.push({ step: i, x: last.x, z: last.z, from, to: y });
        step.text = step.text.replace(/^Take the elevator/, `Take the elevator ${rideWords(from, y)}`);
      }
      continue;
    }
    lift = [route.steps[i - 1], route.steps[i + 1]].some((beside) => beside && isLift(beside));
    // A door can lie at the end of a deck that is not drawn yet. The graph knows the floor behind it.
    const [door] = step.points;
    if (door && step.kind !== "outdoor" && route.steps[i - 1]?.kind === "outdoor" && world.indoor?.floorAt(door.x, door.z, y) === null) y = world.indoor.floorAt(door.x, door.z, door.y) ?? y;
    for (const p of step.points) {
      const from = last ?? p;
      const metres = Math.hypot(p.x - from.x, p.z - from.z);
      // The way out begins in the door, on its floor, even where the ground beside it lies a storey higher.
      if (step.kind === "outdoor" && last && !metres && world.heightAt(p.x, p.z) > y + UP) {
        p.y = y;
        continue;
      }
      // Stairs rise by more in a metre than a foot reaches, and the floor would be lost.
      const looks = Math.max(1, Math.ceil(step.kind === "outdoor" ? metres : metres * 2));
      for (let k = 1; k <= looks; k++) p.y = look(from.x + ((p.x - from.x) * k) / looks, from.z + ((p.z - from.z) * k) / looks, step.kind !== "outdoor", metres / looks);
      last = p;
    }
  }
  return rides;
}
