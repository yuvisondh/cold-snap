import { Mesh } from "three/webgpu";
import { buildingGeometry } from "../world/buildings";
import type { Module, World } from "../world/world";

/** The City's plain building shapes. Detailed models replace them as they are made. */
export async function create(world: World): Promise<Module> {
  const shapes = new Mesh(buildingGeometry(world.buildings), world.material("concrete"));
  shapes.castShadow = shapes.receiveShadow = true;
  return { objects: [shapes] };
}
