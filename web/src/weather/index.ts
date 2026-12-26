import type { Module, World } from "../world/world";

/** Stand-in until the weather module is built. */
export async function create(_world: World): Promise<Module> {
  return {};
}
