import type { Module, World } from "../world/world";

/** Stand-in until the ui module is built. */
export async function create(_world: World): Promise<Module> {
  return {};
}
