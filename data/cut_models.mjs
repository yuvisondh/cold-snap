// Cuts the finished building models a little above the ground: the walls people meet, for data/find_porches.py.
//   node data/cut_models.mjs        needs web/public/models (npm run models), writes data/raw/walls.json
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const frame = JSON.parse(read("data/city/terrain.json"));
const raw = read("data/city/terrain.bin");
const steps = new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
function land(x, z) {
  const [u, v] = [(x - frame.x) / frame.cell, (z - frame.z) / frame.cell];
  const [c, r] = [Math.floor(u), Math.floor(v)];
  const at = (i, j) => steps[(r + j) * frame.cols + c + i] * frame.scale + frame.base;
  return (at(0, 0) * (1 - u + c) + at(1, 0) * (u - c)) * (1 - v + r) + (at(0, 1) * (1 - u + c) + at(1, 1) * (u - c)) * (v - r);
}

const NUMBERS = { 5120: ["getInt8", 1, 127], 5121: ["getUint8", 1, 255], 5122: ["getInt16", 2, 32767], 5123: ["getUint16", 2, 65535], 5125: ["getUint32", 4, 1], 5126: ["getFloat32", 4, 1] };
await MeshoptDecoder.ready;
const walls = {};
for (const { id } of JSON.parse(read("web/public/models/index.json"))) {
  const file = gunzipSync(read(`web/public/models/${id}-0.glb.gz`));
  const length = file.readUInt32LE(12);
  const { accessors, bufferViews, meshes, nodes } = JSON.parse(file.subarray(20, 20 + length));
  const bin = file.subarray(28 + length);
  const views = bufferViews.map((view) => {
    const { byteOffset = 0, byteLength, byteStride, count, mode, filter } = view.extensions?.EXT_meshopt_compression ?? view;
    const bytes = bin.subarray(byteOffset, byteOffset + byteLength);
    if (!mode) return { bytes, byteStride };
    const out = new Uint8Array(count * byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, count, byteStride, bytes, mode, filter);
    return { bytes: out, byteStride };
  });
  const numbers = (index, wide) => {
    const { bufferView, componentType, count, normalized, byteOffset = 0 } = accessors[index];
    const { bytes, byteStride } = views[bufferView];
    const [get, size, most] = NUMBERS[componentType];
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    return Float64Array.from({ length: count * wide }, (_, i) => view[get](byteOffset + Math.floor(i / wide) * (byteStride ?? size * wide) + (i % wide) * size, true) / (normalized ? most : 1));
  };
  const lines = [];
  for (const { mesh, translation: t = [0, 0, 0], scale: s = [1, 1, 1] } of nodes) {
    for (const { attributes, indices } of meshes[mesh]?.primitives ?? []) {
      const [position, index] = [numbers(attributes.POSITION, 3), numbers(indices, 1)];
      const corner = (i) => {
        const [x, y, z] = [0, 1, 2].map((k) => position[index[i] * 3 + k] * s[k] + t[k]);
        return [x, y - land(x, z), z];
      };
      for (let i = 0; i < index.length; i += 3) {
        const tri = [corner(i), corner(i + 1), corner(i + 2)];
        for (const up of [0.6, 1.2, 1.8]) {
          const cut = tri.flatMap((a, k) => {
            const b = tri[(k + 1) % 3];
            if (a[1] < up === b[1] < up) return [];
            const part = (up - a[1]) / (b[1] - a[1]);
            return [a[0] + (b[0] - a[0]) * part, a[2] + (b[2] - a[2]) * part];
          });
          if (cut.length === 4 && Math.hypot(cut[0] - cut[2], cut[1] - cut[3]) > 0.02) lines.push(cut.map((v) => Math.round(v * 100) / 100));
        }
      }
    }
  }
  walls[id] = lines;
}
mkdirSync(new URL("data/raw/", root), { recursive: true });
writeFileSync(new URL("data/raw/walls.json", root), JSON.stringify(walls));
console.log(`${Object.keys(walls).length} models, ${Object.values(walls).flat().length} pieces of wall`);
