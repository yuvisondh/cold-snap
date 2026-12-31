import { BufferGeometry, Mesh, MeshBasicNodeMaterial } from "three/webgpu";
import { chipOnlyShape } from "../world/upload";
import type { Module, World } from "../world/world";
import { cityParts } from "./city";
import { geometryOf } from "./geometry";
import { listModels, loadModel, type Model } from "./models";
import { join, type Part } from "./parts";
import { Pool } from "./pool";

/** University station: drawn by the vehicles module, inside and out. */
const NOT_MINE = "1371864";
/** Metres from the camera to a building's box where the near and the middle level start. */
export const REACH = { laptop: [70, 210], phone: [18, 90] } as const;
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

  // One mesh that throws the shadows of everything in the pool. It has to follow the drawn walls exactly,
  // or they would shade themselves, so models use their own far level and not the City shape.
  const together = (parts: Part[]): Part[] => join(parts.map((p) => ({ ...p, family: "caster" })));
  const shapes = new Map([...owners].map(([id, parts]) => [id, together(parts)]));
  const caster = new MeshBasicNodeMaterial();
  const shadows = new Pool(shapes, () => caster);
  shadows.watch(shapes);
  for (const mesh of shadows.meshes) {
    shadowOnly(mesh);
    // The sun only asks where walls are. What it never asks for would never leave the script's memory either.
    for (const name of ["normal", "uv", "color", "tint"]) mesh.geometry.deleteAttribute(name);
  }
  // Both pools have copies of their own, and the functions below would keep these for good.
  owners.clear();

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
      // The near level throws its shadow with the middle level's shape: the same walls and reveals, far fewer triangles.
      const [parts, simple] = await Promise.all([loadModel(id, level), level === 0 ? loadModel(id, 1) : null]);
      const geometry = chipOnlyShape(geometryOf(parts));
      const shade = simple ? geometryOf(simple) : geometry;
      const seen = new Mesh(geometry, parts.map((p) => material(p.family)));
      seen.receiveShadow = true;
      const bare = chipOnlyShape(new BufferGeometry().setAttribute("position", shade.getAttribute("position")).setIndex(shade.index));
      const thrown = shadowOnly(new Mesh(bare, caster));
      // The old level stays in view until the new one can be drawn without holding up a frame.
      await Promise.all([world.prepare(seen), world.prepare(thrown)]);
      place(id, { level, seen, caster: thrown });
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
    },
  };
}

function shadowOnly(mesh: Mesh): Mesh {
  mesh.layers.set(SHADOW_ONLY);
  mesh.castShadow = true;
  return mesh;
}
