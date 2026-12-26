import { Raycaster, Vector3, type Mesh } from "three/webgpu";
import type { Route } from "../contracts";
import type { World } from "../world/world";

const DOWN = new Vector3(0, -1, 0);
/** Metres a floor may rise or drop between two looks, a metre apart. */
const UP = 0.6;
const DROP = 1.2;
/** Metres a line may run beside a deck before it counts as having left it. */
const GAP = 3;

/**
 * Gives every point of a route the height of the floor a walker has there, by following that floor from `start`.
 * The map knows only the ground, which is wrong on the station's bridge: the way crosses under itself there.
 */
export function followFloor(route: Route, start: number, world: Pick<World, "solids" | "indoor" | "heightAt">): void {
  const ray = new Raycaster();
  const solids = world.solids.filter((mesh: Mesh) => !["push", "room", "wall"].includes(mesh.userData.collider));
  let y = start, lost = 0;
  let last: { x: number; z: number } | null = null;
  const look = (x: number, z: number, inside: boolean, metres: number) => {
    const floor = inside ? world.indoor?.floorAt(x, z, y) : null;
    if (floor != null) return (y = floor);
    const ground = world.heightAt(x, z);
    ray.set(new Vector3(x, y + UP, z), DOWN);
    ray.far = UP + DROP;
    const deck = ray.intersectObjects(solids, false)[0]?.point.y;
    lost = deck === undefined && y - ground > DROP ? lost + metres : 0;
    if (deck !== undefined || !lost || lost > GAP) y = Math.max(deck ?? -Infinity, ground);
    return y;
  };
  for (const step of route.steps) {
    for (const p of step.points) {
      const from = last ?? p;
      const metres = Math.hypot(p.x - from.x, p.z - from.z);
      const looks = Math.max(1, Math.ceil(metres));
      for (let k = 1; k <= looks; k++) p.y = look(from.x + ((p.x - from.x) * k) / looks, from.z + ((p.z - from.z) * k) / looks, step.kind !== "outdoor", metres / looks);
      last = p;
    }
  }
}
