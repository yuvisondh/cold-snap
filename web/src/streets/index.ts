import { Mesh } from "three/webgpu";
import { CAMPUS, type Module, type World } from "../world/world";

/** Stand-in: bare terrain. */
export async function create(world: World): Promise<Module> {
  const ground = new Mesh(world.terrain.geometry(CAMPUS, 2), world.material("ground"));
  ground.receiveShadow = true;
  return { objects: [ground] };
}
