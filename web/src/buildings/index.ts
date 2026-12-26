import { BufferGeometry, Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import { buildingGeometry } from "../world/buildings";
import type { Module, World } from "../world/world";
import { cityParts } from "./city";
import { listModels, loadModel, type Model } from "./models";
import { geometryOf, type Part } from "./parts";
import { Pool } from "./pool";

/** University station: drawn by the vehicles module, inside and out. */
const NOT_MINE = "1371864";
/** Metres from the camera to a building's box where the near and the middle level start. */
const REACH = { laptop: [70, 210], phone: [18, 90] } as const;
/** Shadow cameras see layer 1 and the main camera does not (agreed with lighting). */
const SHADOW_ONLY = 1;

/** A detailed building close to the camera. */
interface Close {
  level: number;
  seen: Mesh;
  caster: Mesh;
}

/**
 * Buildings: models made in `blender/` near the camera; their simple copies and all other City
 * buildings further away. Everything far is one mesh per material family, each close building
 * is its own mesh. Shadows come from separate plain meshes on layer 1.
 */
export async function create(world: World): Promise<Module> {
  const material = (family: string) => world.material(`${family}#vertex`);
  const owners = new Map<string, Part[]>();
  const listed = await Promise.all((await listModels()).map(async (model) => {
    try {
      owners.set(model.id, await loadModel(model.id, 2));
      return model;
    } catch (error) {
      console.warn(error);
      return null;
    }
  }));
  const models = listed.filter((m) => m !== null);
  const replaced = new Set([NOT_MINE, ...models.flatMap((m) => m.shapes)]);
  const plain = world.buildings.filter((b) => !replaced.has(b.id) && b.faces.length > 0);
  for (const building of plain) owners.set(building.id, cityParts(building, world.terrain));
  const far = new Pool(owners, material);
  for (const mesh of far.meshes) mesh.receiveShadow = true;

  // Plain shapes that throw the shadows of everything in the pool.
  const shape = (ids: Set<string>): Part[] => {
    const position = buildingGeometry(world.buildings.filter((b) => ids.has(b.id))).getAttribute("position").array as Float32Array;
    const count = position.length / 3;
    return [{
      family: "caster", position, normal: new Int8Array(count * 4), uv: new Float32Array(count * 2),
      colour: new Uint8Array(count * 4), tint: new Uint8Array(count * 4), index: Uint32Array.from({ length: count }, (_, i) => i),
    }];
  };
  const caster = new MeshBasicNodeMaterial();
  const shapes = new Map(models.map((m) => [m.id, shape(new Set(m.shapes))]));
  shapes.set("city", shape(new Set(plain.map((b) => b.id))));
  const shadows = new Pool(shapes, () => caster);
  for (const mesh of shadows.meshes) shadowOnly(mesh);

  const close = new Map<string, Close>();
  const loading = new Set<string>();
  const reach = REACH[world.tier];

  const distance = ({ low, high }: Model): number => {
    const { x, y, z } = world.camera.position;
    const gap = (v: number, a: number, b: number) => Math.max(a - v, 0, v - b);
    return Math.hypot(gap(x, low[0], high[0]), gap(y, low[1], high[1]), gap(z, low[2], high[2]));
  };

  /** Shows a level of a model, and only then takes away what stood there. */
  const place = (id: string, next: Close | null) => {
    const old = close.get(id);
    if (next) {
      world.scene.add(next.seen, next.caster);
      close.set(id, next);
    } else close.delete(id);
    far.show(id, !next);
    shadows.show(id, !next);
    if (!old) return;
    world.scene.remove(old.seen, old.caster);
    old.seen.geometry.dispose();
    old.caster.geometry.dispose();
  };

  const load = async (id: string, level: number) => {
    loading.add(id);
    try {
      const parts = await loadModel(id, level);
      const geometry = geometryOf(parts);
      const seen = new Mesh(geometry, parts.map((p) => material(p.family)));
      seen.receiveShadow = true;
      const bare = new BufferGeometry().setAttribute("position", geometry.getAttribute("position")).setIndex(geometry.index);
      place(id, { level, seen, caster: shadowOnly(new Mesh(bare, caster)) });
    } catch (error) {
      console.warn(error);
    }
    loading.delete(id);
  };

  return {
    objects: [...far.meshes, ...shadows.meshes],
    update() {
      for (const model of models) {
        if (loading.has(model.id)) continue;
        const now = close.get(model.id)?.level ?? 2;
        const d = distance(model);
        // Levels change a little later on the way out than on the way in, so they never flicker.
        const want = [0, 1].find((level) => d < reach[level]! * (now <= level ? 1.15 : 1)) ?? 2;
        if (want === now) continue;
        if (want === 2) place(model.id, null);
        else if (loading.size < 2) void load(model.id, want);
      }
      far.update();
      shadows.update();
    },
  };
}

function shadowOnly(mesh: Mesh): Mesh {
  mesh.layers.set(SHADOW_ONLY);
  mesh.castShadow = true;
  return mesh;
}
