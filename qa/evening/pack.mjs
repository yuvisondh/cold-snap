/*
 * Makes the pictures of qa/evening/take.mjs ready for the page: small WebP files, and for every window its own number.
 *   node qa/evening/pack.mjs <pictures> web/public/ranked
 * Written are <season>/full, 2560 points wide, and <season>/small, 1920 points wide, for a phone and for whoever saves data.
 * far-rooms.png and near-rooms.png: red and green are the number of the window (red + 256 * green), 0 is no window.
 * <season>/windows.json: [x, y, size, tower] of each number, x and y as shares of the far picture, size in its points, tower 1 on MacKimmie Tower.
 * The same window has the same number in both pictures.
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { NEAR, TOWER } from "./views.mjs";

const [from, to] = process.argv.slice(2);
const SIZES = [["full", 2560, 80], ["small", 1920, 78]];
/** As many numbers as the page's table of lamps holds. */
const MOST = 4095;

/**
 * Points at most `gap` apart belong to one room, although bars and branches cut it up: they have the same number, and
 * the way from the left wall and from the floor, which begins anew in every room, does not jump between them.
 */
const JUMP = 110;
function rooms({ data, info: { width: w, height: h } }, gap) {
  const up = new Int32Array(w * h).map((_, i) => i);
  const top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const steps = [];
  for (let y = 0; y <= gap; y++) for (let x = y ? -gap : 1; x <= gap; x++) steps.push([x, y]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!data[i * 3]) continue;
    for (const [dx, dy] of steps) {
      const [a, b] = [x + dx, y + dy];
      const j = b * w + a;
      if (a < 0 || a >= w || b >= h || data[j * 3] !== data[i * 3] || Math.abs(data[j * 3 + 1] - data[i * 3 + 1]) > JUMP || Math.abs(data[j * 3 + 2] - data[i * 3 + 2]) > JUMP) continue;
      const [p, q] = [top(i), top(j)];
      if (p !== q) up[Math.max(p, q)] = Math.min(p, q);
    }
  }
  return { w, h, of: up.map((_, i) => (data[i * 3] ? top(i) : -1)) };
}
/** Light spills over the frame of a window, so the points around it get its number too. */
function spread(ids, w, h, times) {
  let edge = [];
  for (let i = 0; i < ids.length; i++) if (ids[i]) edge.push(i);
  for (let t = 0; t < times; t++) {
    const next = [];
    for (const i of edge) {
      const x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < ids.length && !ids[j]) { ids[j] = ids[i]; next.push(j); }
    }
    edge = next;
  }
}

for (const season of ["snow", "july"]) {
  for (const [size] of SIZES) mkdirSync(`${to}/${season}/${size}`, { recursive: true });
  const raw = (name) => sharp(`${from}/${season}-${name}-rooms.png`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const near = rooms(await raw("near"), 6), far = rooms(await raw("far"), 3), { w, h } = far;
  const number = new Map(), sizes = new Map();
  const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  // A far point inside the near picture belongs to the room that lies there. Rooms cut by its rim take the number most of their points have.
  const [left, top, wide, high] = NEAR, key = new Array(w * h).fill(null), votes = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (far.of[i] < 0) continue;
    const [u, v] = [((x + 0.5) / w - left) / wide, ((y + 0.5) / h - top) / high];
    if (u <= 0 || v <= 0 || u >= 1 || v >= 1) continue;
    const [a, b] = [Math.floor(u * w), Math.floor(v * h)];
    for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [4, 3], [-4, -3]]) {
      const n = near.of[Math.min(h - 1, Math.max(0, b + dy)) * w + Math.min(w - 1, Math.max(0, a + dx))];
      if (n < 0) continue;
      key[i] = `n${n}`;
      const all = votes.get(far.of[i]) ?? votes.set(far.of[i], new Map()).get(far.of[i]);
      count(all, key[i]);
      break;
    }
  }
  const best = new Map([...votes].map(([room, all]) => [room, [...all].sort((a, b) => b[1] - a[1])[0][0]]));
  for (let i = 0; i < key.length; i++) if (far.of[i] >= 0) count(sizes, (key[i] ??= best.get(far.of[i]) ?? `f${far.of[i]}`));
  const kept = [...sizes].filter(([, size]) => size >= 8).sort((a, b) => b[1] - a[1]).slice(0, MOST);
  kept.forEach(([name], i) => number.set(name, i + 1));
  const sum = Array.from({ length: kept.length + 1 }, () => [0, 0, 0]);
  const farIds = new Uint16Array(w * h), nearIds = new Uint16Array(w * h);
  for (let i = 0; i < farIds.length; i++) {
    const n = (key[i] && number.get(key[i])) || 0;
    if (n) { farIds[i] = n; sum[n][0] += (i % w) + 0.5; sum[n][1] += Math.floor(i / w) + 0.5; sum[n][2]++; }
    if (near.of[i] >= 0) nearIds[i] = number.get(`n${near.of[i]}`) ?? 0;
  }
  const windows = sum.map(([x, y, size]) => {
    if (!size) return [0, 0, 0, 0];
    const at = [x / size / w, y / size / h];
    return [+at[0].toFixed(4), +at[1].toFixed(4), size, at[0] > TOWER[0] && at[1] > TOWER[1] && at[0] < TOWER[0] + TOWER[2] && at[1] < TOWER[1] + TOWER[3] ? 1 : 0];
  });
  spread(farIds, w, h, 4);
  spread(nearIds, w, h, 9);
  for (const [name, ids] of [["far", farIds], ["near", nearIds]]) {
    const out = Buffer.alloc(w * h * 3);
    ids.forEach((n, i) => { out[i * 3] = n & 255; out[i * 3 + 1] = n >> 8; });
    // Numbers cannot be mixed, so the small picture takes the nearest one for each of its points.
    for (const [size, wide] of SIZES) await sharp(out, { raw: { width: w, height: h, channels: 3 } }).resize(wide, null, { kernel: "nearest" }).png({ compressionLevel: 9, palette: false }).toFile(`${to}/${season}/${size}/${name}-rooms.png`);
    // One number may only be in one place: a wrong one would light two windows where the last light should be alone.
    const back = await sharp(`${to}/${season}/full/${name}-rooms.png`).raw().toBuffer(), box = new Map();
    ids.forEach((n, i) => {
      if (back[i * 3] + 256 * back[i * 3 + 1] !== n) throw new Error(`${season} ${name}: number ${n} was not kept`);
      if (!n) return;
      const x = i % w, y = Math.floor(i / w), b = box.get(n) ?? box.set(n, [x, y, x, y, 0]).get(n);
      b[0] = Math.min(b[0], x); b[2] = Math.max(b[2], x); b[3] = y; b[4]++;
    });
    const torn = [...box].filter(([, b]) => b[4] > 150 && (b[2] - b[0] + 1) * (b[3] - b[1] + 1) > b[4] * 4);
    console.log(season, name, box.size, "numbers,", torn.length, "of them torn", torn.slice(0, 5).map(([n, b]) => `${n}: ${b.join(" ")}`).join("; "));
  }
  writeFileSync(`${to}/${season}/windows.json`, JSON.stringify(windows));
  for (const [size, wide, quality] of SIZES) {
    for (const name of ["day", "gold", "dusk", "far-dark", "far-lit", "near-dark", "near-lit"]) await sharp(`${from}/${season}-${name}.png`).resize(wide).webp({ quality, effort: 6, smartSubsample: true }).toFile(`${to}/${season}/${size}/${name}.webp`);
    const kb = readdirSync(`${to}/${season}/${size}`).map((file) => [file, Math.round(statSync(`${to}/${season}/${size}/${file}`).size / 1024)]);
    console.log(season, size, kb.map(([file, size]) => `${file} ${size}`).join(", "), "=", kb.reduce((sum, [, size]) => sum + size, 0), "KB");
  }
  console.log(season, windows.length - 1, "windows,", windows.filter((one) => one[3]).length, "on the tower");
}
