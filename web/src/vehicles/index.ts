import { InstancedMesh, Mesh, type BufferGeometry, type Material } from "three/webgpu";
import type { Module, World } from "../world/world";
import { look, surface, thinWires } from "./looks";
import { Signs } from "./signs";
import { buildStation } from "./station";
import { redLine, trackPieces } from "./track";

export async function create(world: World): Promise<Module> {
  const objects: Mesh[] = [];
  const add = (geometry: BufferGeometry, material: Material, options: { cast?: boolean; receive?: boolean } = {}) => {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = options.cast ?? false;
    mesh.receiveShadow = options.receive ?? true;
    objects.push(mesh);
    return mesh;
  };
  const tinted = look(world, "tinted");
  const t0 = performance.now();
  const station = buildStation(world.heightAt, world.tier);
  add(station.brick.surfaceGeometry(), surface(world, "brick#8a4a35"));
  add(station.concrete.surfaceGeometry(), surface(world, "concrete#b0aa9e"));
  add(station.roof.surfaceGeometry(), surface(world, "metal#46759e"));
  add(station.trim.geometry(), tinted);
  add(station.glass.geometry(), look(world, "vehicleglass"));
  const shadow = add(station.shadow.surfaceGeometry(), surface(world, "concrete#b0aa9e"), { cast: true });
  shadow.layers.set(1);
  world.lamps.push(...station.lamps);
  world.solids.push(new Mesh(station.solid.surfaceGeometry(), surface(world, "concrete")));

  const { north, south, crossovers } = redLine(world.heightAt);
  const wires = thinWires(tinted);
  for (const piece of trackPieces(north, south, crossovers, world.heightAt, world.tier)) {
    add(piece.trim.geometry(), wires);
    add(piece.ballast.surfaceGeometry(), surface(world, "gravel#8f8b84"));
  }
  const signs = new Signs(64);
  station.signs.forEach((sign, i) => signs.set(i, sign));
  signs.mesh.count = station.signs.length;
  objects.push(signs.mesh as InstancedMesh);
  console.log("built", performance.now() - t0, Object.fromEntries(Object.entries(station).filter(([, v]) => v.triangles).map(([k, v]) => [k, v.triangles])));
  return { objects };
}
