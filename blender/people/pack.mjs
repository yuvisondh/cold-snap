// Packs data/raw/people/parts.* into three small files for the browser, one per distance.
//   node blender/people/pack.mjs
// people.json  every part: where its points and triangles are
// low.bin.gz   points and triangles for people further than a few metres
// near.bin.gz  the extra points and triangles for people close by
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { MeshoptSimplifier } from "meshoptimizer";

const RAW = "data/raw/people/";
const OUT = "web/public/people/";
/** Triangles wanted per part: close by, mid distance, far away. A whole person comes to about 8,000, 1,500 and 260. */
const WANT = {
  body: [4400, 900, 170], head: [2600, 460, 100], toque: [2700, 500, 120], pompom: [2800, 540, 130], legs: [1100, 280, 84], hands: [800, 110, 16],
  gloves: [640, 100, 16], jacket: [1900, 420, 84], hood: [400, 90, 18], hooded: [620, 130, 28], scarf: [500, 90, 14], gaiter: [220, 50, 12],
  boots: [640, 130, 32], pack: [700, 120, 26], phone: [32, 12, 12],
};
const SPAN = 3.4; // metres covered by 16 bits, from -1.2

const { parts, ...rest } = JSON.parse(readFileSync(`${RAW}parts.json`));
const raw = readFileSync(`${RAW}parts.bin`);
const floats = (at, n) => new Float32Array(raw.buffer.slice(raw.byteOffset + at, raw.byteOffset + at + n * 4));
await MeshoptSimplifier.ready;

const SPREAD = 6; // pos 3, uv 2, slot: these decide whether two points are one
function weld(part) {
  const n = part.points;
  const [pos, normal, uv, bone, weight, tag] = [["pos", 3], ["normal", 3], ["uv", 2], ["bone", 4], ["weight", 4], ["tag", 2]].map(([k, w]) => floats(part[k], n * w));
  const tri = new Uint32Array(raw.buffer.slice(raw.byteOffset + part.tri, raw.byteOffset + part.tri + part.triangles * 12));
  const seen = new Map();
  const first = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const key = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]].map((v) => Math.round(v * 2e4)).join() + [uv[i * 2], uv[i * 2 + 1]].map((v) => Math.round(v * 4e3)).join() +
      [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]].map((v) => Math.round(v * 6)).join() + tag[i * 2] + "," + tag[i * 2 + 1];
    if (!seen.has(key)) seen.set(key, i);
    first[i] = seen.get(key);
  }
  return { n, pos, normal, uv, bone, weight, tag, tri: tri.map((i) => first[i]) };
}

function simplify(mesh, tri, triangles, loose) {
  if (tri.length <= triangles * 3) return tri;
  const looks = new Float32Array(mesh.n * 6);
  for (let i = 0; i < mesh.n; i++) {
    looks.set(mesh.normal.subarray(i * 3, i * 3 + 3), i * 6);
    looks.set(mesh.uv.subarray(i * 2, i * 2 + 2), i * 6 + 3);
    looks[i * 6 + 5] = mesh.tag[i * 2] === 0 ? 1 : 0;
  }
  const far = triangles < 200;
  const prune = loose ? [] : ["Prune"]; // hair is loose strips: keep them
  const weights = far ? [0.1, 0.1, 0.1, 0.1, 0.1, 0.1] : [0.35, 0.35, 0.35, 0.6, 0.6, 0.4];
  let [out] = MeshoptSimplifier.simplifyWithAttributes(tri, mesh.pos, 3, looks, SPREAD, weights, null, triangles * 3, 1, far ? ["Permissive", ...prune] : prune);
  if (out.length > triangles * 4.5) [out] = MeshoptSimplifier.simplifyWithAttributes(tri, mesh.pos, 3, looks, SPREAD, weights, null, triangles * 3, 1, ["Permissive", ...prune]);
  if (out.length > triangles * 5) [out] = MeshoptSimplifier.simplifySloppy(tri, mesh.pos, 3, null, triangles * 3, 1);
  return out;
}

const HAT = rest.slots.indexOf("hat");
/** A hat and the head in it shrink on their own, so the hat stays round and closed. */
function shrink(mesh, tri, triangles, kind) {
  const loose = ["head", "toque", "pompom"].includes(kind);
  if (!["toque", "pompom"].includes(kind)) return simplify(mesh, tri, triangles, loose);
  const pick = (hat) => tri.filter((_, i) => (mesh.tag[tri[i - (i % 3)] * 2] === HAT) === hat);
  const share = triangles < 200 ? 0.42 : triangles < 1000 ? 0.34 : 0.22;
  return Uint32Array.from([...simplify(mesh, pick(true), Math.round(triangles * share), false), ...simplify(mesh, pick(false), Math.round(triangles * (1 - share)), true)]);
}

const octahedral = (x, y, z) => {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let [u, v] = [x / s, y / s];
  if (z < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
  return [u, v].map((a) => Math.round((a * 0.5 + 0.5) * 255));
};

/** Columns of whole numbers, stored as differences: they squeeze far better than raw points. */
const columns = () => Array.from({ length: 17 }, () => []);
const WIDE = [0, 1, 2, 3, 4]; // position and uv take 16 bits, the rest 8
function addPoint(into, mesh, i) {
  const p = [0, 1, 2].map((k) => Math.round(((mesh.pos[i * 3 + k] + 1.2) / SPAN) * 65535));
  const uv = [0, 1].map((k) => Math.round(mesh.uv[i * 2 + k] * 65535));
  const w = [0, 1, 2, 3].map((k) => Math.round(mesh.weight[i * 4 + k] * 255));
  w[0] += 255 - w.reduce((a, b) => a + b);
  const row = [...p, ...uv, ...octahedral(...mesh.normal.subarray(i * 3, i * 3 + 3)), ...[0, 1, 2, 3].map((k) => (w[k] ? mesh.bone[i * 4 + k] : 0)), ...w, mesh.tag[i * 2], mesh.tag[i * 2 + 1]];
  row.forEach((v, c) => into[c].push(v));
}
function writeColumns(cols) {
  const out = [];
  cols.forEach((col, c) => {
    const wide = WIDE.includes(c);
    const low = Buffer.alloc(col.length), high = Buffer.alloc(wide ? col.length : 0);
    let last = 0;
    col.forEach((v, i) => {
      const d = (v - last) & (wide ? 0xffff : 0xff);
      last = v;
      const z = wide ? ((d << 1) ^ (d & 0x8000 ? 0xffff : 0)) & 0xffff : ((d << 1) ^ (d & 0x80 ? 0xff : 0)) & 0xff; // small steps either way become small numbers
      low[i] = z & 255;
      if (wide) high[i] = z >> 8;
    });
    out.push(low, high);
  });
  return Buffer.concat(out);
}
function writeIndices(list) {
  const low = Buffer.alloc(list.length), high = Buffer.alloc(list.length);
  let last = 0;
  list.forEach((v, i) => {
    const d = (v - last) & 0xffff;
    last = v;
    const z = ((d << 1) ^ (d & 0x8000 ? 0xffff : 0)) & 0xffff;
    low[i] = z & 255;
    high[i] = z >> 8;
  });
  return Buffer.concat([low, high]);
}

const [lowPoints, nearPoints] = [columns(), columns()];
const [lowTris, nearTris] = [[], []];
const totals = {};
const index = parts.map((part) => {
  const mesh = weld(part);
  const near = shrink(mesh, mesh.tri, WANT[part.kind][0], part.kind);
  const mid = shrink(mesh, near, WANT[part.kind][1], part.kind);
  const far = shrink(mesh, mid, WANT[part.kind][2], part.kind);
  const local = new Map();
  const start = [lowPoints[0].length, nearPoints[0].length];
  for (const [tris, into] of [[far, lowPoints], [mid, lowPoints], [near, nearPoints]]) for (const i of tris) if (!local.has(i)) (local.set(i, local.size), addPoint(into, mesh, i));
  const at = [nearTris.length, lowTris.length, lowTris.length + mid.length];
  for (const i of near) nearTris.push(local.get(i));
  for (const i of mid) lowTris.push(local.get(i));
  for (const i of far) lowTris.push(local.get(i));
  (totals[part.kind] ??= []).push([near.length / 3, mid.length / 3, far.length / 3]);
  const { name, kind, sex, person, style, tone, hem, skin } = part;
  // points: [first in low, how many, first in near]; tris: [start, length] for near, mid and far.
  return { name, kind, sex, person, style, tone, hem, skin, points: [start[0], lowPoints[0].length - start[0], start[1]], tris: [[at[0], near.length], [at[1], mid.length], [at[2], far.length]] };
});
for (const [kind, rows] of Object.entries(totals)) console.log(kind.padEnd(8), rows.length, [0, 1, 2].map((k) => Math.round(rows.reduce((a, r) => a + r[k], 0) / rows.length)).join(" "));

for (const [name, points, tris] of [["low", lowPoints, lowTris], ["near", nearPoints, nearTris]]) {
  const data = gzipSync(Buffer.concat([writeColumns(points), writeIndices(tris)]), { level: 9 });
  writeFileSync(`${OUT}${name}.bin.gz`, data);
  console.log(name, points[0].length, "points", tris.length / 3, "triangles", Math.round(data.length / 1e3), "kB");
}
const counts = { low: [lowPoints[0].length, lowTris.length], near: [nearPoints[0].length, nearTris.length] };
writeFileSync(`${OUT}people.json`, JSON.stringify({ ...rest, span: SPAN, counts, parts: index }));
