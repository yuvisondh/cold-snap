import { Group, LinearFilter, LinearMipmapLinearFilter, Mesh, Texture, type BufferGeometry, type Material } from "three/webgpu";
import laptop from "../../../data/distance/laptop.bin?url";
import laptopMap from "../../../data/distance/laptop.webp?url";
import phone from "../../../data/distance/phone.bin?url";
import phoneMap from "../../../data/distance/phone.webp?url";
import type { Module, World } from "../world/world";
import { landLook, roofLook, treeLook } from "./looks";
import { landGeometry, read, roofGeometry, treeGeometry } from "./shape";

/** The land beyond campus: hills, city and mountains. It arrives after the start, so nothing waits for it. */
export async function create(world: World): Promise<Module> {
  const group = new Group();
  group.name = "Distance";
  void build(world).then((meshes) => group.add(...meshes));
  return { objects: [group] };
}

async function build(world: World): Promise<Mesh[]> {
  const [bytes, map] = await Promise.all([
    fetch(world.tier === "phone" ? phone : laptop).then((r) => r.arrayBuffer()),
    picture(world.tier === "phone" ? phoneMap : laptopMap),
  ]);
  const data = read(bytes, world.tier);
  const parts: [string, BufferGeometry, Material][] = [
    ["Land", landGeometry(data, (x, z) => world.terrain.heightAt(x, z)), landLook(world, map)],
    ["City roofs", roofGeometry(data), roofLook(world)],
    ["City trees", treeGeometry(data), treeLook(world)],
  ];
  const meshes = parts.map(([name, geometry, material]) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    // It lies all around, so some of it is always in view.
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    return mesh;
  });
  // Shader programs are made in the background; until then the land stays out of the scene.
  for (const mesh of meshes) await world.renderer.compileAsync(mesh, world.camera, world.scene);
  return meshes;
}

/** Shares of roof (red), paving (green) and trees (blue), all three for water. Not a colour, so no colour conversion. */
async function picture(url: string): Promise<Texture> {
  const image = await fetch(url).then((r) => r.blob()).then((blob) => createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" }));
  const map = new Texture(image);
  map.flipY = false;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}
