import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Box3, Vector3, type Material, type Mesh } from "three/webgpu";
import { behind } from "./doors";
import type { Door } from "./plan";

/** The finished building models. They are built on this machine and not in git, so tests with them run only where they are. */
export const MODELS = new URL("../../public/models/", import.meta.url);

/** Three corners as metres to the right of a door, above its sill and out from it, and what they belong to. */
export interface Face { what: string; at: [Vector3, Vector3, Vector3] }

/** Every face of every near building model within a few metres of each door, and how far behind the door its wall stands. Doors without a model near them are left out. */
export async function modelsAround(doors: Door[]): Promise<Map<Door, { faces: Face[]; depth: number }>> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const found = new Map<Door, { faces: Face[]; depth: number }>();
  for (const file of readdirSync(MODELS).filter((f) => f.endsWith("-0.glb.gz"))) {
    const id = file.slice(0, -"-0.glb.gz".length);
    const { scene } = await loader.parseAsync(Uint8Array.from(gunzipSync(readFileSync(new URL(file, MODELS)))).buffer, "");
    const rows: [x: number, z: number, metres: number][] = JSON.parse(readFileSync(new URL(`${id}.json`, MODELS), "utf8")).doors ?? [];
    scene.updateMatrixWorld(true);
    scene.traverse((object) => {
      const { isMesh, geometry, matrixWorld, material } = object as Mesh;
      if (!isMesh) return;
      const { position } = geometry.attributes;
      const points = Array.from({ length: position!.count }, (_, i) => new Vector3().fromBufferAttribute(position!, i).applyMatrix4(matrixWorld));
      const index = geometry.index!;
      const box = new Box3().setFromPoints(points).expandByScalar(4);
      const what = `${id}: ${(material as Material).name.split("#")[0]}`;
      for (const door of doors.filter((d) => box.containsPoint(new Vector3(d.x, d.y, d.z)))) {
        const seen = points.map(({ x, y, z }) => new Vector3((x - door.x) * door.az - (z - door.z) * door.ax, y - door.y, (x - door.x) * door.ax + (z - door.z) * door.az));
        for (let t = 0; t < index.count; t += 3) {
          const at = [0, 1, 2].map((k) => seen[index.getX(t + k)]!) as Face["at"];
          if (Math.min(...at.map((p) => p.x)) > 3.1 || Math.max(...at.map((p) => p.x)) < -3.1) continue;
          if (Math.min(...at.map((p) => p.y)) > 3.4 || Math.max(...at.map((p) => p.y)) < 0) continue;
          if (Math.min(...at.map((p) => p.z)) > 2 || Math.max(...at.map((p) => p.z)) < -3) continue;
          let own = found.get(door);
          if (!own) found.set(door, (own = { faces: [], depth: 0 }));
          own.faces.push({ what, at });
        }
      }
    });
    for (const row of rows) for (const [door, own] of found) own.depth = behind(door, row) ?? own.depth;
  }
  return found;
}
