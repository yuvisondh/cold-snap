import { type Color, type Node } from "three/webgpu";
import { attribute, float, Fn, uv, vec3 } from "three/tsl";
import { shared } from "../world/shared";
import { CAMPUS, type Module, type World } from "../world/world";
import { glassMaterial, vehicleGlass, vehicleSnow } from "./glass";
import { groundMaterial } from "./ground";
import { loadTextures, type Textures } from "./load";
import { grassMaterial, iceMaterial, leafMaterial, snowMaterial, waterMaterial } from "./natural";
import { roomGraph } from "./room";
import { dress, fenceShare, meshShare, sheer, solidGraph, vehicleGraph, type Kind, type Look } from "./solid";
import { connect, local, out, sampler, SurfaceMaterial, surfaceTint, surfaceWear, type F, type Sampler, type V4 } from "./surface";

export type { Inputs } from "./surface";
export type { SurfaceMaterial };

/** Hard surfaces. Every row is numbers only; rows of one kind share a shader program. */
export const LOOKS: Record<string, Look & { kind?: Kind }> = {
  concrete: { colour: 0xb5ada0, layer: "concrete", bump: 1, rough: 0.86, porous: 0.75, blotch: 0.16, streak: 0.3, edge: 0xa79c8a },
  precast: { colour: 0xcfc6b4, layer: "concrete", size: 1.1, bump: 1.5, rough: 0.84, porous: 0.6, blotch: 0.1, streak: 0.26, edge: 0xb9ae9a },
  stucco: { colour: 0xd8cfbd, layer: "stone", size: 0.7, bump: 0.45, rough: 0.93, porous: 0.7, blotch: 0.1, streak: 0.28, edge: 0x9f978a },
  metal: { colour: 0xb8bcc0, layer: "metal", bump: 1, rough: 0.4, metal: 0.45, porous: 0.05, blotch: 0.05, streak: 0.14, edge: 0xc9cbcc },
  roof: { colour: 0x7f7a70, layer: "gravel", bump: 0.7, rough: 0.95, porous: 0.8, blotch: 0.3, streak: 0, edge: 0x8c867a },
  stone: { colour: 0x9a9288, layer: "stone", bump: 1, relief: 0.02, rough: 0.85, porous: 0.55, units: [0.9, 0.45, 0.008, 0.5], uneven: 0.2, blotch: 0.14, streak: 0.2, edge: 0xb0a898, fill: 0x857e72, kind: "relief" },
  brick: { colour: 0x8a5a44, layer: "brick", bump: 1, relief: 0.008, rough: 0.9, porous: 0.85, units: [0.2032, 0.067733, 0, 0.5], uneven: 0.34, blotch: 0.12, streak: 0.24, edge: 0xb08468, fill: 0xa39a8c, kind: "relief" },
  paving: { colour: 0x9a9187, layer: "paver", bump: 1, relief: 0.009, rough: 0.82, porous: 0.8, units: [0.2, 0.1, 0, 0.5], uneven: 0.2, blotch: 0.16, streak: 0, edge: 0xada498, fill: 0x5f564a, kind: "relief" },
  gravel: { colour: 0x8f8b84, layer: "gravel", bump: 1, relief: 0.02, rough: 0.94, porous: 0.8, blotch: 0.2, streak: 0, edge: 0x9a958c, fill: 0x4c463e, kind: "relief" },
  wood: { colour: 0x8b5e3c, layer: "wood", bump: 1, rough: 0.72, porous: 0.7, blotch: 0.12, streak: 0.16, edge: 0x9c9184 },
  tile: { colour: 0xdcdcd6, layer: "metal", bump: 0.3, rough: 0.22, porous: 0.05, units: [0.2, 0.1, 0.004, 0], uneven: 0.1, blotch: 0.05, streak: 0.1, edge: 0xb0a89c, fill: 0x8a857c },
  asphalt: { colour: 0x55534f, layer: "asphalt", bump: 1, rough: 0.88, porous: 0.85, blotch: 0.2, streak: 0, edge: 0x7a766f },
  rubber: { colour: 0x353536, layer: "concrete", size: 0.6, bump: 0.5, rough: 0.82, porous: 0.1, blotch: 0.08, streak: 0.05 },
  plastic: { colour: 0xd0d0cc, layer: "concrete", size: 0.5, bump: 0.12, rough: 0.42, porous: 0.02, blotch: 0.04, streak: 0.1, tidy: 1 },
  fabric: { colour: 0x6b7280, layer: "fabric", bump: 1, rough: 0.94, porous: 0.75, blotch: 0.08, streak: 0, fuzz: 0.55 },
  fence: { colour: 0x9aa0a4, layer: "metal", bump: 0.4, rough: 0.45, metal: 0.6, porous: 0, blotch: 0.06, streak: 0.1, edge: 0x7a5a44 },
  // Indoors.
  terrazzo: { colour: 0xb9b2a6, layer: "gravel", size: 0.3, bump: 0, rough: 0.15, porous: 0.1, units: [1.2, 1.2, 0.005, 0], blotch: 0.05, streak: 0, edge: 0x9c958a, fill: 0x7d6540, kind: "polished" },
  ceiling: { colour: 0xdad9d3, layer: "concrete", size: 0.8, bump: 0.6, rough: 0.95, porous: 0.6, units: [0.61, 0.61, 0.024, 0], uneven: 0.05, blotch: 0, streak: 0, edge: 0xb5a88c, fill: 0xd2d2ce, kind: "room" },
  wallpaint: { colour: 0xe2dfd6, layer: "concrete", size: 0.35, bump: 0.9, rough: 0.55, porous: 0.2, blotch: 0, streak: 0, edge: 0xd6d0c2, kind: "room" },
  floortile: { colour: 0xc9c2b4, layer: "stone", size: 1.4, bump: 0.08, rough: 0.28, porous: 0.1, units: [0.3, 0.3, 0.003, 0], uneven: 0.04, blotch: 0, streak: 0, edge: 0xb0a898, fill: 0x7d7a74, kind: "room" },
  carpet: { colour: 0x5b6068, layer: "fabric", size: 0.18, bump: 1.2, rough: 0.96, porous: 0.75, units: [0.5, 0.5, 0.003, 0], uneven: 0.12, blotch: 0.1, streak: 0, fill: 0x33353a, fuzz: 0.35 },
  mesh: { colour: 0xa4a6a6, layer: "metal", bump: 0.4, rough: 0.5, metal: 0.5, porous: 0, blotch: 0.06, streak: 0.1, edge: 0x8a7a6a },
  bark: { colour: 0x6b5d4f, layer: "bark", bump: 1, rough: 0.95, porous: 0.8, blotch: 0.16, streak: 0.05, edge: 0x8a7a66, kind: "bark" },
  skin: { colour: 0xc58c6d, layer: "concrete", size: 0.14, bump: 0.35, rough: 0.52, porous: 0, blotch: 0.08, streak: 0, fuzz: 0.15, kind: "skin" },
  paint: { colour: 0xe6e4de, layer: "concrete", size: 1.2, bump: 0.5, rough: 0.55, porous: 0.2, blotch: 0.08, streak: 0.14, tidy: 1, edge: 0x8a857c, kind: "paint" },
};

export const FAMILIES = [
  ...Object.keys(LOOKS), "glass", "curtainwall", "ground", "grass", "leaf", "snow", "ice", "water", "lamp", "light", "tinted", "vehicle", "vehicleglass", "vehiclesnow",
];

/** Makes and remembers materials by name: "family", "family#rrggbb" or "family#vertex" (colour from the mesh's `tint`). */
export function createLibrary(textures: Textures, laptop: boolean, ground: (tex: Sampler) => SurfaceMaterial): (name: string) => SurfaceMaterial {
  const tex = sampler(textures.layers);
  const graphs = new Map<Kind, Node<"vec3">>();
  const basics = new Map<string, SurfaceMaterial>();
  const made = new Map<string, SurfaceMaterial>();

  const build = (family: string): SurfaceMaterial => {
    const known = LOOKS[family];
    if (known) {
      const kind = known.kind ?? "plain";
      let graph = graphs.get(kind);
      if (!graph) graphs.set(kind, (graph = kind === "room" ? roomGraph(tex) : solidGraph(tex, kind, laptop)));
      const material = dress(new SurfaceMaterial(), known, graph, kind);
      if (kind === "paint") Object.assign(material, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
      if (family === "fence" || family === "mesh") {
        const share = family === "fence" ? fenceShare : meshShare;
        // Mesh is a single sheet close to what it hides and counts as a wall. Fences bring a back of their own, stand in the open
        // and must not hide things drawn after them.
        Object.assign(material, { side: family === "mesh" ? 2 : 0, transparent: true, forceSinglePass: true, depthWrite: family === "mesh" });
        sheer(material, share(uv()));
      }
      return material;
    }
    const [tint, finish, glow, paint, power] = ["tint", "finish", "glow", "paint", "power"].map((name) => attribute<"vec4">(name, "vec4")) as unknown as [V4, V4, V4, V4, V4];
    switch (family) {
      case "ground": return ground(tex);
      case "glass": return tinted(glassMaterial(tex, false, laptop), 0x1f2a30);
      case "curtainwall": return tinted(glassMaterial(tex, true, laptop), 0x2a3a44);
      case "snow": return snowMaterial(tex);
      case "ice": return iceMaterial(tex);
      case "water": return waterMaterial(tex);
      case "leaf": return leafMaterial(tex, textures.leaves);
      case "grass": return grassMaterial(tex);
      case "lamp": return lampMaterial(shared.night.mul(10));
      case "light": return lampMaterial(float(5));
      case "tinted": return connect(new SurfaceMaterial(), vehicleGraph(tex, false, { tint, finish, glow, paint, power }), { glow: true, street: true });
      case "vehicle": return connect(new SurfaceMaterial(), vehicleGraph(tex, true, { tint, finish, glow, paint, power }), { glow: true, street: true });
      case "vehicleglass": return vehicleGlass(tex, power, paint, finish);
      case "vehiclesnow": return vehicleSnow(tex, finish);
      default: throw new Error(`Unknown material family "${family}". Known: ${FAMILIES.join(", ")}`);
    }
  };

  return (name) => {
    const existing = made.get(name);
    if (existing) return existing;
    const [family, tint] = name.split("#") as [string, string?];
    if (tint !== undefined && tint !== "vertex" && !/^[0-9a-f]{6}$/i.test(tint)) throw new Error(`Bad colour in material name "${name}"`);
    let basic = basics.get(family);
    if (!basic) basics.set(family, (basic = build(family)));
    const material = tint ? basic.clone() : basic;
    if (tint) material.color.set(tint === "vertex" ? 0xffffff : `#${tint}`);
    material.name = name;
    made.set(name, material);
    return material;
  };
}

function tinted(material: SurfaceMaterial, hex: number): SurfaceMaterial {
  (material.color as Color).setHex(hex);
  return material;
}

/** Glowing glass. `lamp` is milky by day and lit at night; `light` is a ceiling light that is always on. */
function lampMaterial(strength: F): SurfaceMaterial {
  return connect(new SurfaceMaterial({ color: 0xffe2b8 }), Fn(() => {
    const tint = surfaceTint().toVar();
    out.rough.assign(0.35);
    out.metal.assign(0);
    out.normal.assign(vec3(0, 0, 1));
    out.open.assign(1);
    out.glow.assign(tint.mul(strength));
    return tint.mul(0.5).add(vec3(0.3)).mul(surfaceWear().r);
  })(), { glow: true });
}

export async function create(world: World): Promise<Module> {
  const laptop = world.tier === "laptop";
  const { textures, leaves, all } = loadTextures(world.renderer, { tier: world.tier, rect: CAMPUS });
  const library = createLibrary(textures, laptop, (tex) => groundMaterial(tex, textures, CAMPUS, laptop));
  world.material = (name) => {
    const material = library(name);
    material.ready = name.startsWith("leaf") ? leaves : all;
    return material;
  };
  const board = new URLSearchParams(location.search).has("board") ? (await import("./board")).createBoard(world) : undefined;

  return {
    objects: board,
    update() {
      const { temperature, precipitation, intensity } = world.weather;
      // No frost or ice while trees are in leaf, even if a chosen date and today's temperature disagree.
      const bare = 1 - shared.leaves.value;
      local.frozen.value = Math.min(1, Math.max(0, (-0.5 - temperature) / 2)) * bare;
      local.frost.value = Math.min(1, Math.max(0, (-4 - temperature) / 12)) * 0.8 * bare;
      const melting = Math.min(1, Math.max(0, temperature / 4)) * Math.min(1, shared.snowDepth.value * 40);
      local.stream.value = Math.max(precipitation === "rain" ? intensity : 0, melting);
      local.rain.value = precipitation === "rain" ? intensity : 0;
    },
  };
}
