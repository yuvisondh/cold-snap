import { Group, LinearFilter, LinearMipmapLinearFilter, Mesh, Texture, type BufferGeometry, type Material } from "three/webgpu";
import ground from "../../../data/distance/ground.webp?url";
import laptop from "../../../data/distance/laptop.bin?url";
import laptopMap from "../../../data/distance/laptop.webp?url";
import phone from "../../../data/distance/phone.bin?url";
import phoneMap from "../../../data/distance/phone.webp?url";
import { shared } from "../world/shared";
import { chipOnly } from "../world/upload";
import type { Module, World } from "../world/world";
import { Arc } from "./arc";
import { drawnHeight } from "./lie";
import { clearness, landLook, nearLook, roofLook, treeLook } from "./looks";
import { nearGeometry } from "./near";
import { landGeometry, meta, read, roofGeometry, treeGeometry } from "./shape";

/** The land beyond campus: hills, city and mountains. It arrives after the start, so nothing waits for it. */
export async function create(world: World): Promise<Module> {
  const group = new Group();
  group.name = "Distance";
  void build(world).then((meshes) => group.add(...meshes));
  return {
    objects: [group],
    update() {
      const { cloudCover, intensity } = world.weather;
      // Cold winter air is the clearest.
      clearness.value = (0.65 - 0.23 * shared.leaves.value) * (1 - cloudCover) * Math.max(1 - intensity * 20, 0);
    },
  };
}

async function build(world: World): Promise<Mesh[]> {
  const [bytes, map, first] = await Promise.all([
    fetch(world.tier === "phone" ? phone : laptop).then((r) => r.arrayBuffer()).then(unpack),
    picture(world.tier === "phone" ? phoneMap : laptopMap),
    picture(ground),
  ]);
  const data = read(bytes, world.tier);
  const campusHeight = (x: number, z: number) => world.terrain.heightAt(x, z);
  const land = landGeometry(data, campusHeight);
  const parts: [string, BufferGeometry, Material][] = [
    ["Land", land, landLook(world, map, first)],
    ["First blocks", nearGeometry(data.near, drawnHeight(land, data.spokes, campusHeight)), nearLook(world)],
    ["City roofs", roofGeometry(data), roofLook(world)],
    ["City trees", treeGeometry(data), treeLook(world)],
  ];
  const meshes = parts.map(([name, geometry, material]) => {
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    // It lies all around, so some of it is always in view: only the part before the camera is drawn.
    mesh.frustumCulled = false;
    new Arc(geometry, geometry.userData.pieces, meta.middle).watch(mesh);
    mesh.matrixAutoUpdate = false;
    return mesh;
  });
  // Shader programs are made in the background; until then the land stays out of the scene.
  for (const mesh of meshes) await world.renderer.compileAsync(mesh, world.camera, world.scene);
  return meshes;
}

/** Some hosts unpack such files themselves, so look at the first bytes. */
async function unpack(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  if (new DataView(bytes).getUint16(0) !== 0x1f8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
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
  return chipOnly(map);
}
