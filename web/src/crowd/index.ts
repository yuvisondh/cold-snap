import type { Module, World } from "../world/world";
import { lineUp } from "./board";
import { Library } from "./library";
import { Motion } from "./motion";

export async function create(world: World): Promise<Module> {
  const [library, motion] = await Promise.all([Library.load(world.tier === "laptop" ? 512 : 256), Motion.load(import.meta.env.BASE_URL)]);
  const options = new URLSearchParams(location.search).get("people")?.split(",") ?? [];
  const board = lineUp(world, library, motion, options);
  Object.assign(window, { crowd: board.renderer });
  return { objects: board.renderer.objects, update: board.update };
}
