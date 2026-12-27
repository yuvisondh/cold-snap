/*
 * Finds plants that stand in a finished building model: on or through a deck, or up into a canopy or a roof.
 *   node data/plants_in_models.mjs [folder of models] < plants.json > numbers.json
 * Reads [[x, z, height, reach], ...] and writes the numbers of the plants that are in the way, counted from 0.
 * `reach` is how far a plant spreads just above the ground, in metres. Called by data/fetch_planting.py.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { Vector3 } from "three/webgpu";

const here = fileURLToPath(new URL(".", import.meta.url));
const folder = process.argv[2] ?? join(here, "../web/public/models");
const files = existsSync(folder) ? readdirSync(folder).filter((f) => f.endsWith("-0.glb.gz")) : [];
if (!files.length) throw new Error(`No models in ${folder}: run "npm run models" first, or name another folder`);

/** Paving and steps of a model lie about this far above the City's ground or lower. Trees may stand in those. */
const PAVING = 0.2;
/** Under anything lower than this nobody plants a shrub, however small. */
const HEADROOM = 3;

const meta = JSON.parse(readFileSync(join(here, "city/terrain.json"), "utf8"));
const heights = new Uint16Array(Uint8Array.from(readFileSync(join(here, "city/terrain.bin"))).buffer);
const groundAt = (x, z) => {
  const [c, r] = [Math.round((x - meta.x) / meta.cell), Math.round((z - meta.z) / meta.cell)];
  return heights[Math.min(Math.max(r, 0), meta.rows - 1) * meta.cols + Math.min(Math.max(c, 0), meta.cols - 1)] * meta.scale + meta.base;
};

/** The middle of each plant and four points around it, sorted into squares of the map. */
const SQUARE = 4;
const squares = new Map();
JSON.parse(readFileSync(0, "utf8")).forEach(([x, z, height, reach], plant) => {
  for (const [dx, dz] of reach ? [[0, 0], [reach, 0], [-reach, 0], [0, reach], [0, -reach]] : [[0, 0]]) {
    const key = `${Math.floor((x + dx) / SQUARE)},${Math.floor((z + dz) / SQUARE)}`;
    const low = groundAt(x, z);
    squares.set(key, [...(squares.get(key) ?? []), { plant, x: x + dx, z: z + dz, low: low + PAVING, high: low + Math.max(height, HEADROOM) }]);
  }
});

const found = new Set();
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
for (const file of files) {
  const { scene } = await loader.parseAsync(Uint8Array.from(gunzipSync(readFileSync(join(folder, file)))).buffer, "");
  scene.updateMatrixWorld(true);
  scene.traverse(({ isMesh, geometry, matrixWorld }) => {
    if (!isMesh) return;
    const { position } = geometry.attributes;
    const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(matrixWorld));
    for (let t = 0; t < geometry.index.count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => points[geometry.index.getX(t + k)]);
      const twice = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z);
      // Walls and thin bars cover no ground.
      if (Math.abs(twice) < 0.02) continue;
      const [x0, x1, z0, z1] = [Math.min(a.x, b.x, c.x), Math.max(a.x, b.x, c.x), Math.min(a.z, b.z, c.z), Math.max(a.z, b.z, c.z)];
      for (let i = Math.floor(x0 / SQUARE); i <= Math.floor(x1 / SQUARE); i++) {
        for (let j = Math.floor(z0 / SQUARE); j <= Math.floor(z1 / SQUARE); j++) {
          for (const { plant, x, z, low, high } of squares.get(`${i},${j}`) ?? []) {
            const u = ((x - a.x) * (c.z - a.z) - (c.x - a.x) * (z - a.z)) / twice;
            const v = ((b.x - a.x) * (z - a.z) - (x - a.x) * (b.z - a.z)) / twice;
            if (u < 0 || v < 0 || u + v > 1) continue;
            const y = a.y + (b.y - a.y) * u + (c.y - a.y) * v;
            if (y > low && y < high) {
              found.add(plant);
              if (process.env.SHOW) console.error(file, plant, x.toFixed(1), z.toFixed(1), (y - low + PAVING).toFixed(2));
            }
          }
        }
      }
    }
  });
}
console.log(JSON.stringify([...found].sort((a, b) => a - b)));
