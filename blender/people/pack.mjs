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
/** Triangles wanted per part: close by, mid distance, far away. A whole person comes to about 8,000, 1,300 and 230. */
const WANT = {
  body: [4400, 800, 120], head: [2600, 640, 110], wrapped: [2600, 640, 110], toque: [2700, 640, 110], pompom: [2800, 640, 110], legs: [1100, 230, 56], hands: [800, 90, 10],
  gloves: [640, 80, 10], jacket: [1900, 360, 60], hood: [400, 70, 12], hooded: [620, 110, 20], scarf: [500, 80, 10], gaiter: [220, 40, 8],
  boots: [640, 110, 20], pack: [700, 70, 12], phone: [32, 12, 2], umbrella: [330, 130, 34],
};
/** Bare, with the ends of a headscarf in the collar, and under two kinds of hat. */
const HEADS = ["head", "wrapped", "toque", "pompom"];
const STREAK = 3; // times the usual stretch of the picture on a part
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

/** `lock` keeps points where they are: true for all along an open edge, or a mark for each point. */
function simplify(mesh, tri, triangles, loose, lock, worst = 1) {
  if (tri.length <= triangles * 3) return tri;
  const looks = new Float32Array(mesh.n * 6);
  for (let i = 0; i < mesh.n; i++) {
    looks.set(mesh.normal.subarray(i * 3, i * 3 + 3), i * 6);
    looks.set(mesh.uv.subarray(i * 2, i * 2 + 2), i * 6 + 3);
    looks[i * 6 + 5] = mesh.tag[i * 2] === 0 ? 1 : 0;
  }
  const far = triangles < 200;
  const prune = lock === true ? ["LockBorder"] : lock || loose ? [] : ["Prune"]; // hair is loose strips: keep them
  const weights = far ? [0.1, 0.1, 0.1, 0.1, 0.1, 0.2] : [0.35, 0.35, 0.35, 0.6, 0.6, 0.4];
  let [out] = MeshoptSimplifier.simplifyWithAttributes(tri, mesh.pos, 3, looks, SPREAD, weights, lock === true ? null : lock ?? null, triangles * 3, worst, far ? ["Permissive", ...prune] : prune);
  if (lock) return out;
  if (out.length > triangles * 4.5) [out] = MeshoptSimplifier.simplifyWithAttributes(tri, mesh.pos, 3, looks, SPREAD, weights, null, triangles * 3, 1, ["Permissive", ...prune]);
  if (out.length > triangles * 5) [out] = MeshoptSimplifier.simplifySloppy(tri, mesh.pos, 3, null, triangles * 3, 1);
  return out;
}

/**
 * Leaves out skin that only looks at other skin a finger away: gums, teeth, the backs of eyelids.
 * Seen from a few metres they are hidden, and shrinking would pull them through the lips as dark spots.
 */
function open(mesh, tri) {
  const skin = [];
  for (let t = 0; t < tri.length; t += 3) if (mesh.tag[tri[t] * 2] === 0) skin.push(t);
  const at = (i) => mesh.pos.subarray(i * 3, i * 3 + 3);
  const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const faces = skin.map((t) => {
    const [a, b, c] = [at(tri[t]), at(tri[t + 1]), at(tri[t + 2])];
    const [e1, e2] = [minus(b, a), minus(c, a)];
    const n = cross(e1, e2), size = Math.hypot(...n) || 1;
    return { t, a, e1, e2, n: n.map((v) => v / size), middle: [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3) };
  });
  const hidden = new Set();
  for (const face of faces) {
    for (const wall of faces) {
      if (wall === face || Math.hypot(...minus(wall.middle, face.middle)) > 0.045) continue;
      const p = cross(face.n, wall.e2), det = dot(wall.e1, p);
      if (Math.abs(det) < 1e-12) continue;
      const s = minus(face.middle, wall.a), u = dot(s, p) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(s, wall.e1), v = dot(face.n, q) / det;
      const far = dot(wall.e2, q) / det;
      if (v >= 0 && u + v <= 1 && far > 1e-4 && far < 0.03) { hidden.add(face.t); break; }
    }
  }
  return tri.filter((_, i) => !hidden.has(i - (i % 3)));
}

const HAT = rest.slots.indexOf("hat");
/** Trousers with only `sides` points left around each leg where they are cut, and marks for these, so the bands above and below still meet there. */
function rings(mesh, tri, cuts, sides) {
  const at = (i) => mesh.pos.subarray(i * 3, i * 3 + 3), uv = (i) => mesh.uv.subarray(i * 2, i * 2 + 2);
  const apart = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));
  const nearest = (list, from) => list.reduce((best, i) => (from(i) < from(best) ? i : best));
  const moved = new Map(), marks = new Uint8Array(mesh.n);
  for (const cut of cuts) for (const leg of [-1, 1]) {
    const ring = [...new Set(tri)].filter((i) => Math.abs(at(i)[1] - cut) < 1e-3 && at(i)[0] * leg > 0);
    const [x, z] = [0, 2].map((k) => ring.reduce((sum, i) => sum + at(i)[k], 0) / ring.length);
    const kept = Array.from({ length: sides }, (_, k) => (k * 2 * Math.PI) / sides).map((a) => nearest(ring, (i) => -((at(i)[0] - x) * Math.cos(a) + (at(i)[2] - z) * Math.sin(a))));
    for (const i of ring) {
      const to = nearest(kept, (k) => apart(at(k), at(i)));
      // The same spot can carry two places in the picture: stay on this side of the seam.
      moved.set(i, nearest(ring.filter((k) => apart(at(k), at(to)) < 1e-6), (k) => apart(uv(k), uv(i))));
    }
  }
  const out = [];
  for (let t = 0; t < tri.length; t += 3) {
    const three = [0, 1, 2].map((k) => moved.get(tri[t + k]) ?? tri[t + k]);
    if ([[0, 1], [1, 2], [2, 0]].every(([a, b]) => apart(at(three[a]), at(three[b])) > 1e-6)) out.push(...three);
  }
  for (const i of moved.values()) marks[i] = 1;
  return [Uint32Array.from(out), marks];
}

/** Leaves out the turned-in hem and the inside of the collar, which would come through a simpler jacket as dark notches. */
function outer(mesh, tri) {
  const torso = 0.56; // the lower edge of a jacket's body in its picture (`rect` in wardrobe.py). Sleeves lie below it.
  const middle = tri.reduce((sum, i) => sum + mesh.pos[i * 3 + 2], 0) / tri.length;
  return tri.filter((_, i) => {
    const three = tri.subarray(i - (i % 3), i - (i % 3) + 3);
    return three.some((p) => mesh.uv[p * 2 + 1] > torso) || three.reduce((sum, p) => sum + mesh.normal[p * 3] * mesh.pos[p * 3] + mesh.normal[p * 3 + 2] * (mesh.pos[p * 3 + 2] - middle), 0) > 0;
  });
}

/** The number of the piece of cloth each triangle belongs to: a shirt's hem, trousers and shoes may touch without being joined. */
function cloths(mesh, tri) {
  const parent = new Map(), place = (p, i) => `${mesh.tag[tri[i - (i % 3)] * 2]},${[0, 1, 2].map((k) => Math.round(mesh.pos[p * 3 + k] * 2e4))}`;
  const top = (key) => {
    while (parent.get(key) !== key) key = parent.get(key);
    return key;
  };
  const names = Array.from(tri, place);
  for (const name of names) parent.set(name, name);
  for (let i = 0; i < names.length; i += 3) for (const k of [1, 2]) parent.set(top(names[i + k]), top(names[i]));
  return (i) => top(names[i]);
}

/** Adds points that only a simpler shape has: each is a copy of point `from` with some values changed. Returns the number of the first. */
function addPoints(mesh, extra) {
  const first = mesh.n;
  for (const [key, wide] of [["pos", 3], ["normal", 3], ["uv", 2], ["bone", 4], ["weight", 4], ["tag", 2]]) {
    const longer = new Float32Array((first + extra.length) * wide);
    longer.set(mesh[key]);
    extra.forEach(([from, look], i) => longer.set(look[key] ?? mesh[key].subarray(from * wide, (from + 1) * wide), (first + i) * wide));
    mesh[key] = longer;
  }
  mesh.n += extra.length;
  return first;
}

/**
 * Triangles that ended up between two distant places of the picture show a streak of everything in between. They get one
 * plain colour instead: what the detailed shape shows nearest to their middle, on the same side of the body.
 */
function plain(mesh, tri, detail, where = () => true) {
  const mean = (list, t, of, wide) => Array.from({ length: wide }, (_, k) => (of[list[t] * wide + k] + of[list[t + 1] * wide + k] + of[list[t + 2] * wide + k]) / 3);
  const apart = (a, b, of, wide) => Math.hypot(...Array.from({ length: wide }, (_, k) => of[a * wide + k] - of[b * wide + k]));
  const stretch = (list, t) => Math.max(...[[0, 1], [1, 2], [2, 0]].map(([a, b]) => apart(list[t + a], list[t + b], mesh.uv, 2) / Math.max(apart(list[t + a], list[t + b], mesh.pos, 3), 0.01)));
  const known = Array.from({ length: detail.length / 3 }, (_, t) => ({ at: mean(detail, t * 3, mesh.pos, 3), faces: mean(detail, t * 3, mesh.normal, 3), uv: mean(detail, t * 3, mesh.uv, 2), tag: mesh.tag.slice(detail[t * 3] * 2, detail[t * 3] * 2 + 2), stretch: stretch(detail, t * 3) }));
  const most = known.map((k) => k.stretch).sort((a, b) => a - b)[known.length >> 1] * STREAK;
  const sound = known.filter((k) => k.stretch < most);
  const out = Uint32Array.from(tri), extra = [];
  for (let t = 0; t < tri.length; t += 3) {
    if (stretch(tri, t) < most || ![0, 1, 2].every((k) => where(tri[t + k]))) continue;
    const at = mean(tri, t, mesh.pos, 3), faces = mean(tri, t, mesh.normal, 3);
    let best, least = Infinity;
    for (const k of sound) {
      const off = Math.hypot(...at.map((v, i) => v - k.at[i])) + (faces.reduce((sum, v, i) => sum + v * k.faces[i], 0) < 0.2 ? 0.2 : 0);
      if (off < least) [best, least] = [k, off];
    }
    for (let k = 0; k < 3; k++) {
      out[t + k] = mesh.n + extra.length;
      extra.push([tri[t + k], best]);
    }
  }
  addPoints(mesh, extra);
  return out;
}

/** Where the neck comes out of a collar, metres above the ground. */
const NECK = { f: 1.46, m: 1.53 };
/** How much of their width the neck and the lower half of the head keep when they shrink: the worst of ten slices, seen from the front and the side. */
function keeps(mesh, before, after, from) {
  const width = (tri, y, k) => {
    let [low, high] = [Infinity, -Infinity];
    for (let t = 0; t < tri.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const [p, q] = [tri[t + a] * 3, tri[t + b] * 3], s = (y - mesh.pos[p + 1]) / (mesh.pos[q + 1] - mesh.pos[p + 1]);
      if (!(s >= 0 && s <= 1)) continue;
      const at = mesh.pos[p + k] + (mesh.pos[q + k] - mesh.pos[p + k]) * s;
      [low, high] = [Math.min(low, at), Math.max(high, at)];
    }
    return Math.max(high - low, 0);
  };
  return Math.min(...Array.from({ length: 10 }, (_, i) => from + i * 0.018).flatMap((y) => [0, 2].map((k) => width(after, y, k) / width(before, y, k))));
}

/** The two eyeballs of a head: the largest loose pieces of skin about three centimetres wide. Each is the list of its points. */
function eyeballs(mesh) {
  const piece = cloths(mesh, mesh.tri), pieces = new Map();
  for (let i = 0; i < mesh.tri.length; i++) {
    if (mesh.tag[mesh.tri[i] * 2] !== 0) continue;
    const key = piece(i - (i % 3));
    pieces.set(key, (pieces.get(key) ?? new Set()).add(mesh.tri[i]));
  }
  const wide = (points, k) => Math.max(...points.map((p) => mesh.pos[p * 3 + k])) - Math.min(...points.map((p) => mesh.pos[p * 3 + k]));
  return [...pieces.values()].map((set) => [...set]).filter((points) => [0, 1].every((k) => wide(points, k) > 0.024 && wide(points, k) < 0.04)).sort((a, b) => b.length - a.length).slice(0, 2);
}

/** The front of each eyeball as eight triangles. Shrinking gives the balls up, and hair or a hat behind would show between the lids. */
function eyes(mesh, balls) {
  const out = [];
  for (const points of balls) {
    const [x, y] = [0, 1].map((k) => (Math.max(...points.map((p) => mesh.pos[p * 3 + k])) + Math.min(...points.map((p) => mesh.pos[p * 3 + k]))) / 2);
    const front = points.filter((p) => mesh.normal[p * 3 + 2] > 0);
    const nearest = (u, v) => front.reduce((best, p) => (Math.hypot(mesh.pos[p * 3] - u, mesh.pos[p * 3 + 1] - v) < Math.hypot(mesh.pos[best * 3] - u, mesh.pos[best * 3 + 1] - v) ? p : best));
    const rim = Array.from({ length: 8 }, (_, i) => nearest(x + 0.0135 * Math.cos((i * Math.PI) / 4), y + 0.0075 * Math.sin((i * Math.PI) / 4)));
    rim.forEach((p, i) => out.push(nearest(x, y), p, rim[(i + 1) % 8]));
  }
  return out;
}

/** What meets the eye first at 25 x 36 spots from chin to hat, from the front and from both sides: skin, hair or hat, and where in the picture. */
function glance(mesh, tri, eye) {
  const out = [], size = 25, rows = 36, deep = mesh.middle;
  for (const turn of [-0.6, 0, 0.6]) {
    const [c, s] = [Math.cos(turn), Math.sin(turn)], depth = new Float32Array(size * rows).fill(-9), hit = Array(size * rows).fill(null);
    const flat = (i) => {
      const [x, y, z] = [mesh.pos[i * 3], mesh.pos[i * 3 + 1], mesh.pos[i * 3 + 2] - deep];
      return [(x * c - z * s + 0.06) / 0.005, (y - eye + 0.075) / 0.005, x * s + z * c];
    };
    for (let t = 0; t < tri.length; t += 3) {
      const [p, q, r] = [flat(tri[t]), flat(tri[t + 1]), flat(tri[t + 2])], area = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
      if (Math.abs(area) < 1e-9) continue;
      const [from, to] = [0, 1].map((k) => [Math.max(0, Math.ceil(Math.min(p[k], q[k], r[k]))), Math.min([size, rows][k] - 1, Math.floor(Math.max(p[k], q[k], r[k])))]).reduce((a, [low, high]) => [[...a[0], low], [...a[1], high]], [[], []]);
      for (let y = from[1]; y <= to[1]; y++) for (let x = from[0]; x <= to[0]; x++) {
        const u = ((x - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (y - p[1])) / area, v = ((q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1])) / area, w = 1 - u - v;
        const z = p[2] * w + q[2] * u + r[2] * v;
        if (u < 0 || v < 0 || w < 0 || z <= depth[y * size + x]) continue;
        depth[y * size + x] = z;
        hit[y * size + x] = { z, slot: mesh.tag[tri[t] * 2], uv: [0, 1].map((k) => mesh.uv[tri[t] * 2 + k] * w + mesh.uv[tri[t + 1] * 2 + k] * u + mesh.uv[tri[t + 2] * 2 + k] * v) };
      }
    }
    out.push(...hit);
  }
  return out;
}
/** The share of these spots where a simpler head shows something else: hair for skin, or skin from another place. */
function astray(before, after) {
  const seen = before.map((b, i) => [b, after[i]]).filter(([b]) => b);
  return seen.filter(([b, a]) => !a || a.slot !== b.slot || (b.slot === 0 && Math.hypot(a.uv[0] - b.uv[0], a.uv[1] - b.uv[1]) > 0.06)).length / seen.length;
}

const [GAP, HANGS] = [6, 0.3];
/** The share of these spots where one looks through a gap in a simpler head at its inside. Hair over eyes and cheeks counts for a part. */
function spoilt(before, after) {
  const seen = before.map((b, i) => [b, after[i], Math.floor((i % 900) / 25)]).filter(([b]) => b);
  return seen.reduce((sum, [b, a, row]) => sum + (!a || a.z < b.z - 0.04 ? 1 : row < 22 && b.slot === 0 && a.slot !== 0 ? HANGS : 0), 0) / seen.length;
}

/** Marks the points along which these pieces of a head meet, so that they still do when each has shrunk on its own. */
function seams(mesh, pieces) {
  const place = (i) => [0, 1, 2].map((k) => Math.round(mesh.pos[i * 3 + k] * 1e4)).join(), at = pieces.map((tri) => new Set([...new Set(tri)].map(place)));
  return Uint8Array.from({ length: mesh.n }, (_, i) => (at.filter((set) => set.has(place(i))).length > 1 ? 1 : 0));
}

/** Triangles of the largest surface with skin on it: the face and the scalp behind it, without loose strips of hair. */
function closed(mesh, tri) {
  const names = new Map(), root = [], find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  const at = Array.from(tri, (i) => { const key = [0, 1, 2].map((k) => Math.round(mesh.pos[i * 3 + k] * 1e4)).join(); if (!names.has(key)) names.set(key, root.push(root.length) - 1); return names.get(key); });
  for (let t = 0; t < at.length; t += 3) for (const k of [1, 2]) root[find(at[t + k])] = find(at[t]);
  const skin = new Map();
  for (let t = 0; t < at.length; t += 3) if (mesh.tag[tri[t] * 2] === 0) skin.set(find(at[t]), (skin.get(find(at[t])) ?? 0) + 1);
  const most = [...skin].sort((a, b) => b[1] - a[1])[0]?.[0];
  return Array.from({ length: at.length / 3 }, (_, t) => find(at[t * 3]) === most);
}

/**
 * Shrinking a head likes to pull a strip of hair across the face, and gives up the neck now and then. So skin, hair and hat
 * shrink on their own, and a few budgets and shares are tried, with and without fixed seams, or with the scalp left on the face,
 * until one keeps the face and the neck and shows no gap.
 */
function shrinkHead(mesh, tri, triangles, part, face, eye) {
  const cap = !["toque", "pompom"].includes(part.kind) ? 0 : triangles < 200 ? 0.42 : 0.34;
  const which = (i) => (mesh.tag[tri[i - (i % 3)] * 2] === 0 ? 0 : cap && mesh.tag[tri[i - (i % 3)] * 2] === HAT ? 2 : 1), one = closed(mesh, tri);
  const cut = [0, 1, 2].map((group) => tri.filter((_, i) => which(i) === group)), whole = [0, 1, 2].map((group) => tri.filter((_, i) => (which(i) === 1 && one[Math.floor(i / 3)] ? 0 : which(i)) === group));
  let best, least = Infinity, gap;
  for (const [[skin, hair, hat], lock] of [[cut, null], [cut, seams(mesh, cut)], [whole, null]]) for (const more of [1, 1.15, 1.3, 1.5]) for (const share of [0.45, 0.55, 0.65, 0.75]) {
    const budget = triangles * more, bare = budget * (1 - cap);
    const small = Uint32Array.from([...simplify(mesh, skin, Math.round(bare * share), true, lock), ...simplify(mesh, hair, Math.round(bare * (1 - share)), true, lock), ...simplify(mesh, hat, Math.round(budget * cap), false, lock)]);
    const seen = glance(mesh, small, eye), gone = spoilt(face, seen);
    const off = astray(face, seen) + GAP * gone + Math.max(0, 0.75 - keeps(mesh, tri, small, NECK[part.sex])) + 0.08 * (small.length / 3 / triangles - 1);
    if (off < least) [best, least, gap] = [small, off, gone];
  }
  console.log(`${part.kind} ${part.name}`.padEnd(26), triangles, "->", best.length / 3, "astray", least.toFixed(2), "spoilt", gap.toFixed(3));
  return best;
}

const STRAP = [26, 4]; // rows and columns of points in each strap of a pack, the last pieces wardrobe.py makes
/** The straps of a pack as plain ribbons of `steps` pieces, moved off the jacket, whose simpler shape would swallow them. */
function straps(mesh, part, steps, off) {
  const [rows, cols] = STRAP, extra = [], out = [];
  for (const strap of [2, 1]) for (let step = 0; step <= steps; step++) {
    const row = part.points - strap * rows * cols + Math.round((step * (rows - 1)) / steps) * cols, [a, b] = [row + 1, row + 2];
    const normal = [0, 1, 2].map((k) => mesh.normal[a * 3 + k] + mesh.normal[b * 3 + k]), size = Math.hypot(...normal);
    for (const p of [a, b]) extra.push([p, { normal: normal.map((v) => v / size), pos: normal.map((v, k) => mesh.pos[p * 3 + k] + (v / size) * off) }]);
    const n = mesh.n + extra.length - 4;
    if (step) out.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
  }
  addPoints(mesh, extra);
  return out;
}

/**
 * A hat and the head in it shrink on their own, so the hat stays round and closed. Trousers shrink in bands between the
 * heights where a coat or a boot may end, and keep the points two bands share, so what is covered can be left out without a
 * hole. So does every piece of cloth, or a shirt's hem would run into the trousers. Far away each leg also shrinks on its own,
 * or one of them would vanish.
 */
function shrink(mesh, tri, triangles, { kind, cuts }) {
  if (cuts) {
    const far = triangles < 100;
    let lock = true;
    if (far) [tri, lock] = rings(mesh, tri, cuts, 6);
    const pieces = new Map(), cloth = far ? null : cloths(mesh, tri);
    for (let i = 0; i < tri.length; i += 3) {
      const three = tri.subarray(i, i + 3), middle = (k) => (mesh.pos[three[0] * 3 + k] + mesh.pos[three[1] * 3 + k] + mesh.pos[three[2] * 3 + k]) / 3;
      const band = cuts.filter((cut) => cut < middle(1)).length;
      const key = cloth ? `${band} ${cloth(i)}` : band < cuts.length && middle(0) < 0 ? -1 - band : band;
      if (!pieces.has(key)) pieces.set(key, []);
      pieces.get(key).push(...three);
    }
    return Uint32Array.from([...pieces.values()].flatMap((piece) => [...simplify(mesh, Uint32Array.from(piece), Math.max(Math.round((triangles * piece.length) / tri.length), 8), true, lock, far || triangles > 500 ? 1 : 0.05)]));
  }
  const loose = HEADS.includes(kind);
  if (!["toque", "pompom"].includes(kind)) return simplify(mesh, tri, triangles, loose);
  const pick = (hat) => tri.filter((_, i) => (mesh.tag[tri[i - (i % 3)] * 2] === HAT) === hat);
  const share = 0.22;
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
  const near = shrink(mesh, mesh.tri, WANT[part.kind][0], part);
  const face = HEADS.includes(part.kind);
  const [, middle, away] = WANT[part.kind];
  let mid, far;
  if (face) {
    const balls = eyeballs(mesh), loose = new Set(balls.flat());
    mesh.middle = near.reduce((sum, i) => sum + mesh.pos[i * 3 + 2], 0) / near.length;
    const eye = balls.flat().reduce((sum, p) => sum + mesh.pos[p * 3 + 1], 0) / loose.size, seen = glance(mesh, near, eye);
    const head = open(mesh, near.filter((_, i) => !loose.has(near[i - (i % 3)])));
    const rough = shrinkHead(mesh, head, middle, part, seen, eye), sight = eyes(mesh, balls);
    far = plain(mesh, shrinkHead(mesh, head, away, part, seen, eye), near);
    // A strand that shows a streak of forehead is a light patch in dark hair. Lashes and brows stay as they are.
    mid = [...plain(mesh, rough, near, (i) => ![0, HAT].includes(mesh.tag[i * 2]) && mesh.pos[i * 3 + 1] > eye + 0.035), ...sight];
  } else if (part.kind === "pack") {
    const bag = near.filter((_, i) => near[i - (i % 3)] < part.points - 2 * STRAP[0] * STRAP[1]), small = shrink(mesh, bag, middle, part);
    mid = [...small, ...straps(mesh, part, 10, 0.012)];
    far = [...shrink(mesh, small, away, part), ...straps(mesh, part, 4, 0.022)];
  } else {
    const clothed = (tri) => (part.kind === "legs" || part.kind === "body" ? plain(mesh, tri, near) : tri);
    const small = shrink(mesh, part.kind === "body" ? open(mesh, near) : part.kind === "jacket" ? outer(mesh, near) : near, middle, part);
    [mid, far] = [clothed(small), clothed(shrink(mesh, small, away, part))];
  }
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
