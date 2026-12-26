import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Box3, Triangle, Vector3, type Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import type { Door, Plan } from "./plan";

const MODELS = new URL("../../public/models/", import.meta.url);
const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));

/** Doors that stand in no building's wall: in a corridor under the walk of Professional Faculties, which has its own walls,
    and at the library, where the way to Hunter Student Commons still runs along the ground under its bridge. */
const OWN_WALLS = [[92.87, 73.46], [-10.194, 27.306], [-13.031, 35.61], [-15.657, 32.87], [-33.3, 41.34]];

/** Three corners of a wall as metres to the right of a door, above its sill and out from it. */
type Face = [Vector3, Vector3, Vector3];

/** Every wall of every finished model around each door. Doors without a model near them are left out. */
async function facesAround(doors: Door[]): Promise<Map<Door, Face[]>> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const found = new Map<Door, Face[]>();
  for (const file of readdirSync(MODELS).filter((f) => f.endsWith("-0.glb.gz"))) {
    const bytes = gunzipSync(readFileSync(new URL(file, MODELS)));
    const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, "");
    scene.updateMatrixWorld(true);
    scene.traverse((object) => {
      const { isMesh, geometry, matrixWorld } = object as Mesh;
      if (!isMesh) return;
      const { position } = geometry.attributes;
      const points = Array.from({ length: position!.count }, (_, i) => new Vector3().fromBufferAttribute(position!, i).applyMatrix4(matrixWorld));
      const index = geometry.index!;
      const box = new Box3().setFromPoints(points).expandByScalar(4);
      for (const door of doors.filter((d) => box.containsPoint(new Vector3(d.x, d.y, d.z)))) {
        const seen = points.map(({ x, y, z }) => new Vector3((x - door.x) * door.az - (z - door.z) * door.ax, y - door.y, (x - door.x) * door.ax + (z - door.z) * door.az));
        for (let t = 0; t < index.count; t += 3) {
          const face = [0, 1, 2].map((k) => seen[index.getX(t + k)]!) as Face;
          if (Math.min(...face.map((p) => p.x)) > 1.5 || Math.max(...face.map((p) => p.x)) < -1.5) continue;
          if (Math.min(...face.map((p) => p.y)) > 2.8 || Math.max(...face.map((p) => p.y)) < 1) continue;
          if (Math.min(...face.map((p) => p.z)) > 2 || Math.max(...face.map((p) => p.z)) < -3) continue;
          const list = found.get(door);
          if (list) list.push(face);
          else found.set(door, [face]);
        }
      }
    });
  }
  return found;
}

/** How far out the first wall stands for someone who looks at the door from 2 m away, or undefined where there is none. */
function firstWall(faces: Face[], right: number, up: number): number | undefined {
  let first: number | undefined;
  for (const [a, b, c] of faces) {
    // Walls seen from behind, or more than 30 degrees off the door's direction, do not count.
    if (Triangle.getNormal(a, b, c, new Vector3()).z < 0.86) continue;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    const s = ((right - a.x) * (c.y - a.y) - (c.x - a.x) * (up - a.y)) / area;
    const t = ((b.x - a.x) * (up - a.y) - (right - a.x) * (b.y - a.y)) / area;
    if (s < 0 || t < 0 || s + t > 1) continue;
    const out = a.z + s * (b.z - a.z) + t * (c.z - a.z);
    if (out < 2 && out > (first ?? -3)) first = out;
  }
  return first;
}

test.runIf(existsSync(MODELS))("every door stands in the wall of its building, with no wall before it", { timeout: 120000 }, async () => {
  const wrong: string[] = [];
  const doors = plan.doors.filter((d) => !OWN_WALLS.some(([x, z]) => Math.hypot(d.x - x!, d.z - z!) < 0.1));
  for (const [door, faces] of await facesAround(doors)) {
    // The door has cut its own hole, so its wall is what is left beside and above it.
    const walls = [[-1.35, 1.3], [1.35, 1.3], [-0.8, 2.7], [0, 2.7], [0.8, 2.7]].map(([right, up]) => firstWall(faces, right!, up!)).filter((out) => out !== undefined);
    const before = [-0.8, 0, 0.8].map((right) => firstWall(faces, right, 1.3) ?? 0);
    if (!walls.length || Math.min(...walls.map(Math.abs)) > 0.2 || Math.max(...before) > 0.2) {
      wrong.push(`${door.place} ${door.x}, ${door.z}: wall at ${walls.map((out) => (-out).toFixed(2)).join(" ")}, before it ${before.map((out) => out.toFixed(2)).join(" ")}`);
    }
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});
