import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Ray, Vector3, type Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import { lineOf } from "../nav/graph";
import { nav } from "../player/walkers.testkit";
import { Floors, type Plan } from "./plan";

const ROOT = new URL("../../../", import.meta.url);
const MODELS = new URL("web/public/models/", ROOT);
const read = <T>(url: URL): T => JSON.parse(readFileSync(url, "utf8"));
const plan = read<Plan>(new URL("data/osm/indoor.json", ROOT));

const CELL = 2;
const STEP = 0.5;
/** Heights over the floor at which nothing may be in the way, from the shins to the eyes. */
const UP = [0.3, 0.7, 1.1, 1.5, 1.9];

/** Crossings that no hole can mend: the line itself has to change. */
const KNOWN: { id: string; x: number; z: number; metres: number; why: string }[] = [
  { id: "MFH", x: 39.4, z: 83.2, metres: 2, why: "a stair that comes up through the roof" },
  { id: "HNSC", x: 4.1, z: 27.9, metres: 2, why: "a stair that comes up through the underside of a floor" },
];

/** Models whose hidden walls are still to be opened. */
const LATER = new Set<string>(["ENG_CCIT_ICT", "ST", "MS", "SS", "MFH", "MH", "DC", "KNA", "KNB", "MT", "OO", "PF", "SB"]);

interface Stretch {
  from: Vector3;
  to: Vector3;
  place: string;
}

/** Every indoor walking line in short stretches at each height, by the squares of the map they are in. */
function stretches(): Map<string, Stretch[]> {
  const floors = new Floors(plan.pieces);
  const heights = new Map(plan.nodes);
  const cells = new Map<string, Stretch[]>();
  for (const e of nav.edges) {
    let floor = heights.get(e.a);
    if (e.in === undefined || e.on === "elevator" || floor === undefined) continue;
    let last: Vector3 | undefined;
    const line = lineOf(nav.nodes, e);
    for (const [i, [bx, bz]] of line.entries()) {
      const [ax, az] = line[Math.max(i - 1, 0)]!;
      const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / STEP));
      for (let k = 1; k <= count; k++) {
        const [x, z] = [ax + ((bx - ax) * k) / count, az + ((bz - az) * k) / count];
        const y = floors.floorAt(x, z, floor);
        const next = y === null ? undefined : new Vector3(x, y, z);
        if (last && next && last.distanceTo(next) > 0.01) {
          const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
          const list = cells.get(key) ?? [];
          cells.set(key, list);
          const { place } = plan.pieces[floors.under(x, z, floor)]!;
          for (const up of UP) list.push({ from: last.clone().setY(last.y + up), to: next.clone().setY(next.y + up), place: place ?? "a tunnel" });
        }
        last = next;
        floor = y ?? floor;
      }
    }
  }
  return cells;
}

/** The finished models that are not older than their source. Others are left to whoever builds them. */
async function current(): Promise<string[]> {
  const { stamps } = await import(/* @vite-ignore */ new URL("blender/stamp.mjs", ROOT).href);
  const stamp = stamps(fileURLToPath(ROOT));
  return read<{ id: string }[]>(new URL("index.json", MODELS)).map((m) => m.id).filter((id) => read<{ stamp: string }>(new URL(`${id}.json`, MODELS)).stamp === stamp(id));
}

test.runIf(existsSync(MODELS))("no wall of a building model stands across a corridor", { timeout: 240000 }, async () => {
  const cells = stretches();
  expect([...cells.values()].flat().length).toBeGreaterThan(50000);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const wrong = new Map<string, string>();
  const ray = new Ray();
  const hit = new Vector3();
  for (const id of (await current()).filter((id) => !LATER.has(id))) {
    const bytes = gunzipSync(readFileSync(new URL(`${id}-0.glb.gz`, MODELS)));
    const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, "");
    scene.updateMatrixWorld(true);
    scene.traverse((object) => {
      const { isMesh, geometry, matrixWorld, material } = object as Mesh;
      if (!isMesh) return;
      const { position } = geometry.attributes;
      const points = Array.from({ length: position!.count }, (_, i) => new Vector3().fromBufferAttribute(position!, i).applyMatrix4(matrixWorld));
      const index = geometry.index!;
      for (let t = 0; t < index.count; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => points[index.getX(t + k)]!) as [Vector3, Vector3, Vector3];
        const [low, high] = [Math.min(a.y, b.y, c.y), Math.max(a.y, b.y, c.y)];
        for (let col = Math.floor(Math.min(a.x, b.x, c.x) / CELL - 0.25); col <= Math.floor(Math.max(a.x, b.x, c.x) / CELL + 0.25); col++) {
          for (let row = Math.floor(Math.min(a.z, b.z, c.z) / CELL - 0.25); row <= Math.floor(Math.max(a.z, b.z, c.z) / CELL + 0.25); row++) {
            for (const { from, to, place } of cells.get(`${col},${row}`) ?? []) {
              if (Math.min(from.y, to.y) > high || Math.max(from.y, to.y) < low) continue;
              ray.origin.copy(from);
              ray.direction.subVectors(to, from).normalize();
              if (!ray.intersectTriangle(a, b, c, false, hit) || hit.distanceTo(from) > from.distanceTo(to)) continue;
              if (KNOWN.some((k) => k.id === id && Math.hypot(k.x - hit.x, k.z - hit.z) < k.metres)) continue;
              const what = Array.isArray(material) ? "" : material.name;
              wrong.set(`${id} ${Math.round(hit.x / 3)} ${Math.round(hit.z / 3)}`, `${id} in ${place} at ${hit.x.toFixed(1)}, ${hit.y.toFixed(1)}, ${hit.z.toFixed(1)}: ${what}`);
            }
          }
        }
      }
    });
  }
  if (wrong.size) console.log([...wrong.values()].join("\n"));
  expect([...wrong.values()]).toEqual([]);
});
