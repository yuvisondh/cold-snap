// Cuts the finished building models a little above the ground: the walls people meet, for data/find_porches.py.
//   node data/cut_models.mjs        needs web/public/models (npm run models), writes data/raw/walls.json
// And every upright face at the height of a person, for data/low_walls.py -> data/raw/fronts.json: x1, z1, x2, z2, its
// lower and its upper edge, with the outer side on the left hand of somebody who looks from the first point to the second.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root));
const frame = JSON.parse(read("data/city/terrain.json"));
const raw = read("data/city/terrain.bin");
const steps = new Uint16Array(raw.buffer, raw.byteOffset, raw.length / 2);
const survey = Float64Array.from(steps, (n) => n * frame.scale + frame.base);
function land(x, z, grid = survey) {
  const [u, v] = [(x - frame.x) / frame.cell, (z - frame.z) / frame.cell];
  const [c, r] = [Math.floor(u), Math.floor(v)];
  const at = (i, j) => grid[(r + j) * frame.cols + c + i];
  return (at(0, 0) * (1 - u + c) + at(1, 0) * (u - c)) * (1 - v + r) + (at(0, 1) * (1 - u + c) + at(1, 1) * (u - c)) * (v - r);
}

// Where people stand, as the page has it: the survey with its mended points, the floors of sunken ways, and the plaza over them.
const streets = JSON.parse(read("data/osm/streets.json"));
const ground = survey.slice();
for (const [i, y] of streets.lift) ground[i] = y;
const plaza = JSON.parse(read("data/city/plaza.json"));
const paved = Array.from({ length: plaza.i.length / 3 }, (_, t) => [0, 1, 2].map((k) => plaza.v.slice(plaza.i[t * 3 + k] * 3, plaza.i[t * 3 + k] * 3 + 3)))
  .filter(([a, b, c]) => Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])) > 1e-3);

/** The lowest and the highest ground at a point. */
function levels(x, z) {
  let low = land(x, z, ground), high = low;
  for (const { p, w, f } of streets.ramps) {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [dx, dz] = [p[i + 2] - p[i], p[i + 3] - p[i + 1]];
      const t = ((x - p[i]) * dx + (z - p[i + 1]) * dz) / (dx * dx + dz * dz);
      if (t < 0 || t > 1 || Math.abs((x - p[i]) * dz - (z - p[i + 1]) * dx) > (w / 2) * Math.hypot(dx, dz)) continue;
      low = high = Math.min(low, f[i / 2] * (1 - t) + f[i / 2 + 1] * t);
    }
  }
  for (const [a, b, c] of paved) {
    const all = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
    const v = ((x - a[0]) * (c[2] - a[2]) - (z - a[2]) * (c[0] - a[0])) / all, w = ((b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0])) / all;
    if (v < 0 || w < 0 || v + w > 1) continue;
    const y = a[1] + v * (b[1] - a[1]) + w * (c[1] - a[1]);
    [low, high] = [Math.min(low, y), Math.max(high, y)];
  }
  return [low, high];
}

const NUMBERS = { 5120: ["getInt8", 1, 127], 5121: ["getUint8", 1, 255], 5122: ["getInt16", 2, 32767], 5123: ["getUint16", 2, 65535], 5125: ["getUint32", 4, 1], 5126: ["getFloat32", 4, 1] };
await MeshoptDecoder.ready;
const walls = {};
const fronts = {};
/** Metres above the ground between which a wall meets a person. Edges of canopies above that stop nobody. */
const BAND = [0.5, 1.9];

/** The part of a flat shape above (side 1) or below (side -1) a height. */
const clip = (shape, height, side) => shape.flatMap((a, i) => {
  const b = shape[(i + 1) % shape.length];
  const [s, t] = [(a[1] - height) * side, (b[1] - height) * side];
  const cut = s * t < 0 ? [a.map((v, k) => v + ((b[k] - v) * s) / (s - t))] : [];
  return s >= 0 ? [a, ...cut] : cut;
});

/** An upright face within the band as a line on the ground, or nothing. */
function front(tri) {
  const [a, b, c] = tri;
  const [u, v] = [b, c].map((p) => p.map((n, k) => n - a[k]));
  const [nx, ny, nz] = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const flat = Math.hypot(nx, nz);
  if (flat < 1e-6 || Math.abs(ny) > flat) return [];
  const [x, z] = [nx / flat, nz / flat];
  // The ground where somebody stands before it.
  const spread = tri.map((p) => p[0] * -z + p[2] * x);
  const [start, end, far] = [Math.min(...spread), Math.max(...spread), a[0] * x + a[2] * z];
  const [least, most] = [Math.min(...tri.map((p) => p[1])), Math.max(...tri.map((p) => p[1]))];
  const about = land((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3);
  if (least > about + 8 || most < about - 8) return [];
  let [low, high] = [Infinity, -Infinity];
  for (let n = Math.ceil((end - start) / 2) + 1, i = 0; i < n; i++) {
    const t = start + ((end - start) * i) / (n - 1);
    for (const o of [far + 0.4, far + 1.2]) {
      const [l, h] = levels(o * x - t * z, o * z + t * x);
      [low, high] = [Math.min(low, l), Math.max(high, h)];
    }
  }
  const part = clip(clip(tri, low + BAND[0], 1), high + BAND[1], -1);
  if (part.length < 3) return [];
  const [along, out] = [part.map((p) => p[0] * -z + p[2] * x), part.map((p) => p[0] * x + p[2] * z)];
  const [from, to, o] = [Math.min(...along), Math.max(...along), Math.max(...out)];
  if (to - from < 0.01) return [];
  return [[from, to].flatMap((t) => [o * x - t * z, o * z + t * x]).concat(least, most).map((n) => Math.round(n * 1000) / 1000)];
}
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
  const [lines, faces] = [[], []];
  for (const { mesh, translation: t = [0, 0, 0], scale: s = [1, 1, 1] } of nodes) {
    for (const { attributes, indices } of meshes[mesh]?.primitives ?? []) {
      const [position, index] = [numbers(attributes.POSITION, 3), numbers(indices, 1)];
      const corner = (i) => {
        return [0, 1, 2].map((k) => position[index[i] * 3 + k] * s[k] + t[k]);
      };
      for (let i = 0; i < index.length; i += 3) {
        const whole = [corner(i), corner(i + 1), corner(i + 2)];
        faces.push(...front(whole));
        const tri = whole.map(([x, y, z]) => [x, y - land(x, z), z]);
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
  fronts[id] = { mark: createHash("sha256").update(file).digest("hex").slice(0, 8), faces };
}
mkdirSync(new URL("data/raw/", root), { recursive: true });
writeFileSync(new URL("data/raw/walls.json", root), JSON.stringify(walls));
writeFileSync(new URL("data/raw/fronts.json", root), JSON.stringify(fronts));
console.log(`${Object.keys(walls).length} models, ${Object.values(walls).flat().length} pieces of wall, ${Object.values(fronts).flatMap((m) => m.faces).length} upright faces at the height of a person`);
