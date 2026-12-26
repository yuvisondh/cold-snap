import { Color, MeshStandardNodeMaterial, type Material } from "three/webgpu";
import type { Module, World } from "../world/world";

const BASE: Record<string, [colour: number, roughness: number, metalness: number]> = {
  ground: [0x77725a, 1, 0], concrete: [0xb5ada0, 0.9, 0], brick: [0x8a5a44, 0.9, 0], metal: [0xb8bcc0, 0.45, 0.6],
  glass: [0x1c262e, 0.08, 0], roof: [0x55524e, 0.95, 0], stone: [0x9a9288, 0.85, 0], wood: [0x8b5e3c, 0.7, 0],
};

/** Stand-in library: plain colours. Names are "family" or "family#rrggbb". */
export async function create(world: World): Promise<Module> {
  const made = new Map<string, Material>();
  world.material = (name) => {
    const existing = made.get(name);
    if (existing) return existing;
    const [family, tint] = name.split("#");
    const [colour, roughness, metalness] = BASE[family!] ?? BASE["concrete"]!;
    const material = new MeshStandardNodeMaterial({ color: new Color(tint ? `#${tint}` : colour), roughness, metalness });
    made.set(name, material);
    return material;
  };
  return {};
}
