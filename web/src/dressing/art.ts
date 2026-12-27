import { Color, IcosahedronGeometry, Vector3 } from "three";
import type { Shape } from "../streets/shape";
import { brushed, cast, iron, rect, TAU, type Kind, type P3 } from "./parts";
import { cap, crust, roundCap, saddle } from "./snow";

/*
 * Stand-ins for sculptures: same place, same size, same general shape, simplified on purpose.
 * They are not copies of the works. The real ones belong to their artists and to the university.
 */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Point on a smooth curve through four guide points. */
const curve = (p: P3, q: P3, r: P3, e: P3, t: number): P3 => {
  const u = 1 - t;
  return [0, 1, 2].map((i) => u * u * u * p[i]! + 3 * u * u * t * q[i]! + 3 * u * t * t * r[i]! + t * t * t * e[i]!) as P3;
};

/** A thin strip of sheet metal along a curve, `wide(t)` across in the direction `side`, seen from both sides. */
function blade(s: Shape, at: (t: number) => P3, wide: (t: number) => number, side: (t: number) => P3, steps: number): void {
  const n = s.near ? steps : Math.max(Math.round(steps / 3), 3);
  const rings: P3[][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [p, d, w] = [at(t), side(t), wide(t) / 2];
    const l = Math.hypot(...d) || 1;
    rings.push([[p[0] - (d[0] / l) * w, p[1] - (d[1] / l) * w, p[2] - (d[2] / l) * w], [p[0] + (d[0] / l) * w, p[1] + (d[1] / l) * w, p[2] + (d[2] / l) * w]]);
  }
  const along = rings.map((_, i) => i / n);
  s.sweep(rings, along).sweep(rings.map(([a, b]) => [b!, a!]), along);
}

/** Bright metal bird on the mound of Swann Mall: a crown of curved blades on three legs that run out into the grass. */
function bird(s: Shape): void {
  const shine = () => s.use("tinted", "#b9bcbd", { rough: 0.24, metal: 0.95, dirt: 0.03 }).at();
  shine();
  const ring = (y: number, r: number): P3[] => Array.from({ length: 20 }, (_, i) => [Math.cos((i / 20) * TAU) * r, y, Math.sin((i / 20) * TAU) * r]);
  s.tube(ring(2.82, 0.88), 0.045, 8, true).tube(ring(2.62, 0.8), 0.025, 6, true);
  // Legs: three pairs of sheets meeting at a keel, wide at the ground.
  for (const a of [0.35, 0.35 + TAU / 3, 0.35 + (2 * TAU) / 3]) {
    const [c, q] = [Math.cos(a), Math.sin(a)];
    const out = (t: number) => 0.62 + 0.22 * t + 2.0 * Math.max(t - 0.25, 0) ** 2.6 * 1.6;
    const half = (t: number) => 0.13 + 0.1 * t + 0.62 * t ** 3;
    const n = s.near ? 12 : 4;
    const rings: P3[][] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const y = lerp(2.86, -0.25, t);
      const [r, w] = [out(t), half(t)];
      const inner = r - 0.16 - w * 0.75;
      const p = (rr: number, ww: number): P3 => [c * rr - q * ww, y, q * rr + c * ww];
      rings.push([p(inner, -w), p(r, 0), p(inner, w), p(inner + 0.12, 0), p(inner, -w)]);
    }
    const along = rings.map((_, i) => i / n);
    s.sweep(rings.map((r) => [...r].reverse()), along);
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    s.tube([[Math.cos(a) * 0.62, 2.2, Math.sin(a) * 0.62], [Math.cos(a) * 0.36, 3.1, Math.sin(a) * 0.36], [Math.cos(a) * 0.2, 3.7, Math.sin(a) * 0.2]], 0.022, 5);
  }
  // Two leaning hoops with blades curling out to them.
  const hoop = (x: number, y: number, r: number, lean: number, turn: number) => (a: number, k = 1): P3 => {
    const [u, v] = [Math.cos(a) * r * k, Math.sin(a) * r * k];
    const z = v * Math.sin(lean);
    return [x + u * Math.cos(turn) + z * Math.sin(turn), y + v * Math.cos(lean), z * Math.cos(turn) - u * Math.sin(turn)];
  };
  const [big, small] = [hoop(-0.05, 3.88, 1.62, 0.32, 0.25), hoop(1.75, 3.62, 1.15, -0.5, -0.35)];
  s.tube(Array.from({ length: 34 }, (_, i) => big(-0.5 + (i / 33) * 4.6)), 0.032, 7);
  s.tube(Array.from({ length: 28 }, (_, i) => small(-0.9 + (i / 27) * 4.0)), 0.028, 7);
  const leaf = (from: P3, to: P3, curl: number, wide: number) => {
    const mid = (t: number): P3 => [lerp(from[0], to[0], t), lerp(from[1], to[1], t), lerp(from[2], to[2], t)];
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const bow = (t: number): P3 => {
      const p = mid(t);
      const o = Math.sin(t * Math.PI) * curl;
      return [p[0] - dy * o, p[1] + dx * o, p[2]];
    };
    blade(s, bow, (t) => wide * Math.sin(Math.min(t * 1.08 + 0.12, 1) * Math.PI) ** 0.8 + 0.01, (t) => [dy * 0.35 * Math.cos(t * 2.2), -dx * 0.35 * Math.cos(t * 2.2), 0.5 + 0.8 * t], 9);
  };
  for (let i = 0; i < 10; i++) leaf([0.1 - i * 0.02, 3.2 + 0.04 * i, 0.12 * Math.sin(i * 2)], big(-0.35 + i * 0.42), -0.32, 0.3);
  for (let i = 0; i < 7; i++) leaf([0.75, 3.05 + i * 0.03, 0.1 * Math.cos(i * 3)], small(-0.6 + i * 0.5), -0.28, 0.24);
  // Long feathers sweeping out and up to one side.
  for (let i = 0; i < 6; i++) {
    const f = i / 5;
    const tip: P3 = [lerp(-3.75, -2.75, f), lerp(3.65, 4.45, f), lerp(-0.7, 0.75, f)];
    const start: P3 = [-0.4, 3.35 - 0.1 * f, lerp(-0.35, 0.35, f)];
    blade(s, (t) => curve(start, [-1.4, lerp(2.0, 3.0, f), start[2] * 2], [lerp(-2.8, -2.2, f), lerp(2.3, 3.4, f), tip[2]], tip, t), (t) => 0.34 * Math.sin(Math.min(t + 0.16, 1) * Math.PI) ** 0.7 + 0.01, () => [0.12, 0.45, 0.9], 12);
  }
  // Pointed plates on the other side.
  for (let i = 0; i < 3; i++) {
    const tip = ([[2.05, 4.35, -0.35], [2.5, 3.72, 0.05], [3.1, 3.12, 0.4]] as P3[])[i]!;
    const [root, low] = [[0.85, 2.82, -0.3 + i * 0.3], [1.9 + i * 0.35, 2.42 + i * 0.12, -0.15 + i * 0.3]] as [P3, P3];
    s.face([root, low, tip]).face([root, tip, low]);
  }
}

/** A lump of rock with snow on top. `paint` lays patches of colour over it, coat over coat. */
function rock(s: Shape, at: P3, size: P3, seed: number, base: string, paint: string[] = [], square = 1): void {
  const small = size[0] < 0.55;
  const ball = new IcosahedronGeometry(1, s.near ? (small ? 4 : 7) : small ? 1 : 2);
  const position = ball.getAttribute("position");
  s.use("tinted", base, { rough: paint.length ? 0.62 : 0.88, dirt: 0.12 }).at();
  const part = s.parts.get("tinted")!;
  const p = new Vector3();
  const q = new Vector3();
  const rand = (i: number) => {
    const v = Math.sin(seed * 91.7 + i * 47.3) * 43758.5;
    return v - Math.floor(v);
  };
  // Flat faces cut off a ball make a broken boulder.
  const cuts = Array.from({ length: 13 }, (_, i) => {
    const [a, y] = [rand(i) * TAU, rand(i + 40) * 1.7 - 0.7];
    const r = Math.sqrt(Math.max(1 - y * y, 0.05));
    return { n: new Vector3(Math.cos(a) * r, y, Math.sin(a) * r).normalize(), d: 0.72 + rand(i + 80) * 0.24 };
  });
  const push = (v: Vector3): P3 => {
    let k = 1;
    for (const { n, d } of cuts) {
      const f = n.dot(v);
      if (f > d) k = Math.min(k, lerp(d / f, 1, 0.12));
    }
    const rough = 1 + 0.022 * Math.sin(v.x * 11 + seed) * Math.sin(v.y * 13) + 0.016 * Math.sin(v.z * 23 + v.x * 17);
    // Below 1 the ball bulges into a block.
    const [x, y, z] = [v.x, v.y, v.z].map((c) => Math.sign(c) * Math.abs(c) ** square * k * rough) as P3;
    return [at[0] + x * size[0], at[1] + y * size[1], at[2] + z * size[2]];
  };
  const patches = paint.map((hex, i) => {
    const [a, y] = [rand(i + 200) * TAU, rand(i + 240) * 1.3 - 0.35];
    const r = Math.sqrt(Math.max(1 - y * y, 0.05));
    return { n: new Vector3(Math.cos(a) * r, y, Math.sin(a) * r).normalize(), reach: 0.62 + rand(i + 280) * 0.3, colour: new Color(hex) };
  });
  const first = part.position.length / 3;
  const snow: { normal: number[]; high: number[] } = { normal: [], high: [] };
  // Round on top, thin at its edge, and lower on small stones.
  const share = Math.min(0.3 + size[0] * 0.8, 0.9);
  const lies = (v: Vector3) => {
    const t = Math.min(Math.max((v.y + 0.06 * Math.sin(v.x * 5 + seed) * Math.sin(v.z * 6) - 0.46) / 0.5, 0), 1);
    return Math.sqrt(t * (2 - t)) * t ** 0.4 * share;
  };
  /** The same place on the snow of a cold week. */
  const above = (v: Vector3): P3 => {
    const [x, y, z] = push(v);
    return [x, y + lies(v) * 0.2, z];
  };
  const slope = ([x, y, z]: P3, a: P3, b: P3) => new Vector3(a[0] - x, a[1] - y, a[2] - z).cross(new Vector3(b[0] - x, b[1] - y, b[2] - z)).normalize();
  const e = 0.03;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).normalize();
    const here = push(p);
    // Slope from two neighbours on the ball.
    const side = Math.abs(p.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const u = new Vector3().crossVectors(side, p).normalize();
    const w = new Vector3().crossVectors(p, u);
    const [a, b] = [q.copy(p).addScaledVector(u, e).normalize().clone(), q.copy(p).addScaledVector(w, e).normalize().clone()];
    const n = slope(here, push(a), push(b));
    const m = slope(above(p), above(a), above(b));
    snow.normal.push(m.x, m.y, m.z);
    snow.high.push(lies(p));
    let hue: Color | null = null;
    for (const c of patches) if (p.dot(c.n) + 0.13 * Math.sin(p.x * 9 + c.reach * 40) * Math.sin(p.z * 11) > c.reach) hue = c.colour;
    part.position.push(...here);
    part.normal.push(n.x, n.y, n.z);
    part.uv.push(p.x, p.z);
    const mixed = hue ?? new Color(base);
    const shade = 0.85 + 0.3 * rand(i % 97);
    part.tint.push(...[mixed.r, mixed.g, mixed.b].map((v) => Math.min(Math.round(v * shade * 255), 255)), 255);
    part.wear.push(hue ? 140 : 225, 0, 255, hue ? 12 : 60);
    part.glow.push(0, 0, 0, 0);
  }
  for (let i = 0; i < position.count; i++) part.index.push(first + i);
  crust(s, part.position.slice(first * 3), snow.normal, snow.high);
}

/** White memorial with five square columns on a gentle curve, a beam in two parts and a glass disc between them. */
function colonnade(s: Shape): void {
  const white = "#d9d6cd";
  // Along the curve, in metres from the middle of the gap under the disc.
  const columns = [-2.75, -1.25, 1.25, 2.85, 4.45];
  const bend = 11;
  const spot = (t: number): { x: number; z: number; turn: number } => ({ x: Math.sin(t / bend) * bend - 0.85, z: (1 - Math.cos(t / bend)) * bend - 0.3, turn: -t / bend });
  for (const t of columns) {
    const { x, z, turn } = spot(t);
    s.use("concrete", white, { dirt: 0.1 }).at(x, -0.15, z, turn).box(0.62, 0.17, 0.62, 0.015).at(x, 0.02, z, turn).box(0.44, 2.83, 0.44, 0.02);
    s.at(x, 2.85, z, turn).box(0.34, 0.05, 0.34, 0.01);
    s.at(x, 3.02, z).lathe([[0, -0.13], [0.09, -0.095], [0.13, 0], [0.09, 0.095], [0, 0.13]], 14);
  }
  for (const [from, to, tip] of [[-3.35, -0.62, -1], [0.62, 5.15, 1]] as const) {
    const cuts = Array.from({ length: s.near ? 9 : 3 }, (_, i, { length } = { length: s.near ? 9 : 3 }) => lerp(from, to, i / (length - 1)));
    const rings = cuts.map((t): P3[] => {
      const { x, z, turn } = spot(t);
      // The outer ends rise a little; the ends at the disc are scooped out.
      const rise = 0.1 * Math.max(t * tip, 0) / 3;
      const near = Math.max(1 - Math.abs(t - (tip > 0 ? from : to)) / 0.6, 0);
      const [low, high] = [3.14 + rise, 3.68 + rise * 1.4 - 0.34 * near ** 1.6];
      const p = (o: number, y: number): P3 => [x + Math.sin(turn) * o, y, z + Math.cos(turn) * o];
      return [p(0.2, low), p(0.2, low + 0.1), p(0.26, high - 0.1), p(0.26, high), p(-0.26, high), p(-0.26, high - 0.1), p(-0.2, low + 0.1), p(-0.2, low), p(0.2, low)];
    });
    s.use("concrete", white, { dirt: 0.12 }).at().sweep(rings.map((r) => [...r].reverse()), cuts);
    s.face([...rings[0]!.slice(0, 8)].reverse()).face(rings.at(-1)!.slice(0, 8));
    const m = spot((from + to) / 2);
    cap(s, m.x, 3.7, m.z, to - from - 0.5, 0.44, m.turn, 0.8);
  }
  for (const [a, b] of [[0, 1], [2, 3], [3, 4]] as const) {
    const [p, q] = [spot(columns[a]!), spot(columns[b]!)];
    const wide = columns[b]! - columns[a]! - 0.42;
    s.use("tinted", "#111214", { rough: 0.12, metal: 0.1 }).at((p.x + q.x) / 2, 0.62, (p.z + q.z) / 2 - 0.02, (p.turn + q.turn) / 2).box(wide, 1.32, 0.09, 0.01);
    if (!s.near) continue;
    // Rows of small engraved lines, too fine to read.
    s.use("tinted", "#54575a", { rough: 0.6 });
    for (let c = 0; c < 3; c++) for (let l = 0; l < 22; l++) s.at((p.x + q.x) / 2, 0.72 + l * 0.05, (p.z + q.z) / 2 + 0.026, (p.turn + q.turn) / 2).sheet(row(-wide / 2 + 0.08 + (c * (wide - 0.12)) / 3, 0, ((wide - 0.2) / 3) * (0.55 + 0.4 * s.chance()), 0.014), 0);
  }
  const m = spot(0);
  brushed(s).at(m.x, 4.02, m.z).tube(Array.from({ length: 32 }, (_, i): P3 => [Math.cos((i / 32) * TAU) * 0.83, Math.sin((i / 32) * TAU) * 0.83, 0]), 0.022, 8, true);
  s.tube(Array.from({ length: 32 }, (_, i): P3 => [Math.cos((i / 32) * TAU) * 0.67, Math.sin((i / 32) * TAU) * 0.67, 0]), 0.028, 8, true);
  for (let i = 0; i < 8; i++) s.tube([[Math.cos((i / 8) * TAU) * 0.67, Math.sin((i / 8) * TAU) * 0.67, 0], [Math.cos((i / 8) * TAU) * 0.83, Math.sin((i / 8) * TAU) * 0.83, 0]], 0.014, 5);
  s.use("tinted", "#4f93ad", { rough: 0.08, metal: 0.25 }).at(m.x, 4.02, m.z - 0.008, 0, Math.PI / 2).lathe([[0, 0], [0.66, 0], [0.66, 0.016], [0, 0.016]], 32);
  if (s.near) {
    s.use("tinted", "#bfe0ea", { rough: 0.3 });
    for (let i = 0; i < 16; i++) for (const f of [1, -1]) s.at(m.x, 4.02, m.z + 0.0095 * f, f > 0 ? 0 : Math.PI, 0, (i / 16) * TAU).sheet([[-0.02, 0.2], [0.02, 0.2], [0.045, 0.52], [0, 0.6], [-0.045, 0.52]], 0);
  }
  iron(s, "#8d9194").at(m.x - 0.6, 3.4, m.z).tube([[0, 0, 0], [0.18, 0.2, 0]], 0.03, 6).at(m.x + 0.6, 3.4, m.z).tube([[0, 0, 0], [-0.18, 0.2, 0]], 0.03, 6);
}
const row = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** White concrete ring in the lawn with a dark surface inside. */
function gardenRing(s: Shape): void {
  const n = s.near ? 72 : 24;
  const [inner, outer, high] = [4.0, 5.0, 0.42];
  const rings: P3[][] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    const [c, q] = [Math.cos(a), Math.sin(a)];
    const p = (r: number, y: number): P3 => [c * r, y, q * r];
    rings.push([p(inner, -0.2), p(inner, high - 0.015), p(inner + 0.015, high), p(outer - 0.015, high), p(outer, high - 0.015), p(outer, -0.3)]);
  }
  const along = rings.map((_, i) => (i / n) * TAU * 4.5);
  s.use("concrete", "#d6d3ca", { dirt: 0.1 }).at().sweep(rings, along, (i, lane) => [lane === 1 || lane === 3 ? 0.4 : 0.05, lane === 0 || lane === 4 ? 0.3 : 0.12, i % 9 === 0 ? 0.86 : 1]);
  s.use("tinted", "#17181a", { rough: 0.35, dirt: 0.12 }).at(0, 0.12, 0).lathe([[4.02, 0], [0, 0.02]], 40);
  if (s.near) {
    s.use("concrete", "#8d8a82", { dirt: 0.5 });
    for (let i = 0; i < 24; i++) s.at(Math.cos((i / 24) * TAU) * 4.5, high + 0.0015, Math.sin((i / 24) * TAU) * 4.5, -(i / 24) * TAU).face([[-0.5, 0, 0.007], [0.5, 0, 0.007], [0.5, 0, -0.007], [-0.5, 0, -0.007]]);
  }
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * TAU;
    cap(s, Math.cos(a) * 4.5, high, Math.sin(a) * 4.5, 2.3, 0.92, -a + Math.PI / 2);
  }
}

/** Rust-brown arch over the path west of the library quad, two figures pushing at either foot. */
function olympicArch(s: Shape): void {
  const n = s.near ? 30 : 12;
  const rings: P3[][] = [];
  const along: number[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = Math.PI * (1 - t);
    // Taller than half a circle, narrower at its feet than at the crown.
    const [x, y] = [Math.cos(a) * 3.35, Math.sin(a) ** 0.92 * 5.55];
    const [nx, ny] = [Math.cos(a), Math.sin(a) * 1.15];
    const l = Math.hypot(nx, ny);
    const [half, thick] = [lerp(0.62, 1.2, Math.sin(a)), 0.32];
    const p = (o: number, z: number): P3 => [x + (nx / l) * o, y + (ny / l) * o + 0.05, z];
    rings.push([p(0, -half), p(thick, -half * 0.92), p(thick * 0.7, -half * 0.3), p(thick * 0.7, half * 0.3), p(thick, half * 0.92), p(0, half), p(-0.1, 0), p(0, -half)]);
    along.push(t * 13);
  }
  s.use("tinted", "#4a2a1f", { rough: 0.55, metal: 0.45, dirt: 0.2 }).at().sweep(rings.map((r) => [...r].reverse()), along);
  for (const side of [1, -1]) {
    s.use("concrete", "#c9c5bb", { dirt: 0.2 }).at(side * 3.9, -0.16, 0).box(2.4, 0.2, 3.2, 0.02);
    for (const z of [0.55, -0.55]) figure(s, side * 4.25, z, side);
  }
}

/** A person leaning hard against something towards the middle: rounded limbs, no face. */
function figure(s: Shape, x: number, z: number, side: number): void {
  const dir = -side;
  s.use("tinted", "#262a28", { rough: 0.42, metal: 0.6, dirt: 0.15 }).at();
  const p = (f: number, y: number, o = 0): P3 => [x + dir * f, y, z + o];
  const limb = (points: P3[], r: number) => {
    s.tube(points, r, 8);
    if (!s.near) return;
    for (const q of [points[0]!, points.at(-1)!]) s.at(...q).lathe([[0, -r], [r * 0.75, -r * 0.65], [r, 0], [r * 0.75, r * 0.65], [0, r]], 8).at();
  };
  limb([p(-0.15, 0.92), p(0.12, 1.12), p(0.36, 1.26)], 0.135);
  limb([p(0.36, 1.26), p(0.46, 1.3)], 0.15);
  limb([p(-0.15, 0.9, 0.09), p(0.12, 0.52, 0.1), p(-0.2, 0.1, 0.1)], 0.075);
  limb([p(-0.18, 0.9, -0.09), p(-0.5, 0.52, -0.1), p(-0.92, 0.1, -0.1)], 0.075);
  limb([p(-0.2, 0.09, 0.1), p(-0.02, 0.07, 0.1)], 0.05);
  limb([p(-0.92, 0.09, -0.1), p(-0.76, 0.07, -0.1)], 0.05);
  for (const o of [0.17, -0.17]) limb([p(0.42, 1.3, o), p(0.62, 1.12, o * 1.2), p(0.86, 1.18, o)], 0.05);
  s.at(...p(0.6, 1.42)).lathe([[0, -0.13], [0.085, -0.09], [0.105, 0.01], [0.08, 0.1], [0, 0.135]], 12);
}

/** Short piece of a vault, open to rings of cut stone and brick at both ends, lying in a bed like something dug up. */
function vault(s: Shape, long: number, wide: number, high: number): void {
  const at = (k: number, a: number, z: number): P3 => [Math.cos(a) * (wide / 2) * k, Math.sin(a) * high * k, z];
  const shade = (hexes: string[]) => s.use("concrete", hexes[Math.floor(s.chance() * hexes.length)]!, { dirt: 0.1 + s.chance() * 0.25 });
  const grey = ["#8b8a83", "#7f7e78", "#96948b", "#86857f"];
  // The back: courses of long grey slabs.
  s.at(0, -0.06, 0);
  const courses = s.near ? 13 : 7;
  for (let i = 0; i < courses; i++) {
    const [a, b] = [(i / courses) * Math.PI, ((i + 1) / courses) * Math.PI];
    const cuts = s.near ? [0, 0.22 + 0.2 * s.chance(), 0.6 + 0.2 * s.chance(), 1] : [0, 1];
    for (let j = 0; j < cuts.length - 1; j++) {
      const [z, y] = [(cuts[j]! - 0.5) * long, (cuts[j + 1]! - 0.5) * long];
      const k = s.near ? 1 - 0.012 * s.chance() : 1;
      shade(grey).face([at(k, a, z), at(k, b, z), at(k, b, y), at(k, a, y)]);
    }
  }
  // The ends: each ring lies a little deeper than the one outside it.
  const rows: [number, number, number, string[]][] = [
    [1, 0.85, 13, grey], [0.85, 0.72, 15, ["#4c4f51", "#424547", "#56595a"]], [0.72, 0.55, 11, ["#b09468", "#a3875d", "#bba176"]],
    [0.55, 0.38, 13, ["#a88b60", "#9a7d55"]], [0.38, 0.2, 9, ["#8a5a3a", "#7b4e33", "#96653f"]], [0.2, 0, 3, ["#6d4630"]],
  ];
  for (const turn of [0, Math.PI]) {
    s.at(0, -0.06, 0, turn);
    if (!s.near) {
      rows.slice(0, 5).forEach(([out, inner, , hexes], k) => {
        const [z, low] = [long / 2, k < 4 ? inner : 0];
        for (let i = 0; i < 6; i++) {
          const [a, b] = [(i / 6) * Math.PI, ((i + 1) / 6) * Math.PI];
          s.use("concrete", hexes[i % hexes.length]!, { dirt: 0.2 }).face([at(out, a, z), at(out, b, z), at(low, b, z), at(low, a, z)]);
        }
      });
      continue;
    }
    rows.forEach(([out, inner, count, hexes], i) => {
      const z = long / 2 - i * 0.05;
      for (let j = 0; j < count; j++) {
        const [a, b] = [(j / count) * Math.PI, ((j + 1) / count) * Math.PI];
        const joint = Math.min(0.006 / out, (b - a) / 6);
        shade(hexes).face([at(out, a + joint, z), at(out, b - joint, z), at(inner + 0.008, b - joint, z), at(inner + 0.008, a + joint, z)]);
        if (i < rows.length - 1) s.face([at(inner, a, z - 0.05), at(inner, a, z), at(inner, b, z), at(inner, b, z - 0.05)]);
      }
      // Mortar behind the joints.
      s.use("concrete", "#6b665d", { dirt: 0.3 });
      for (let j = 0; j < 8; j++) s.face([at(out, (j / 8) * Math.PI, z - 0.004), at(out, ((j + 1) / 8) * Math.PI, z - 0.004), at(inner, ((j + 1) / 8) * Math.PI, z - 0.004), at(inner, (j / 8) * Math.PI, z - 0.004)]);
    });
  }
  s.at();
  saddle(s, wide / 2, high - 0.06, long - 0.04);
}

/** Folded steel cloak on two legs, with a few leaves for a head, on a drum of concrete. */
function cloak(s: Shape): void {
  s.use("concrete", "#aba598", { dirt: 0.2, wear: 0.05 }).at().lathe([[0.96, -0.15], [0.96, 0.585], [0.945, 0.6], [0, 0.6]], s.near ? 40 : 16);
  s.use("tinted", "#47605c", { rough: 0.5, metal: 0.55, dirt: 0.2 });
  for (const x of [-0.24, 0.26]) {
    s.at(x, 0.6, 0).lathe([[0.1, 0], [0.085, 0.08], [0.13, 0.5], [0.105, 0.72], [0.17, 1.2], [0.19, 1.75]], s.near ? 14 : 7);
    s.at(x, 0.6, 0.11).box(0.16, 0.09, 0.36, 0.03);
  }
  const top: P3 = [0.12, 5.62, 0];
  const hem: P3[] = [[0.55, 2.25, 0.5], [0.78, 2.7, -0.55], [-0.5, 2.5, -0.95], [-1.3, 3.3, 0.2]];
  s.use("tinted", "#3c403e", { rough: 0.55, metal: 0.55, dirt: 0.14 }).at();
  hem.forEach((p, i) => {
    const q = hem[(i + 1) % hem.length]!;
    s.face([top, p, q]).face([top, q, p]);
  });
  // The loose corner hangs lower.
  const low: [P3, P3, P3] = [[-1.05, 3.1, 0.22], [-0.2, 2.6, 0.38], [-1.32, 2.35, -0.1]];
  s.face(low).face([low[0], low[2], low[1]]);
  s.tube([[0.1, 5.5, 0], [0.02, 6.0, 0.03], [0.1, 6.35, 0]], 0.022, 6).tube([[0.14, 5.45, 0], [0.4, 5.72, 0.05], [0.5, 5.7, 0.02]], 0.02, 6);
  s.use("tinted", "#3f7d49", { rough: 0.45, metal: 0.25, dirt: 0.08 });
  for (const [x, y, l, lean] of [[-0.1, 5.62, 0.72, 0.12], [0.3, 5.12, 0.42, -0.9]] as const) {
    s.at(x, y, 0.04, 0, 0, lean).sheet([[0, 0], [l * 0.2, l * 0.3], [l * 0.17, l * 0.68], [0, l], [-l * 0.17, l * 0.68], [-l * 0.2, l * 0.3]], 0.015);
  }
  roundCap(s, 0, 0.6, 0, 0.9, 0.9);
}

export const ART: Record<string, Kind> = {
  /** n long, w wide. */
  vault: { far: 260, box: ({ n = 2.6, w = 2 }) => [w * 0.94, w / 2 + 0.25, n], make: (s, { n = 2.6, w = 2 }) => vault(s, n, w, w / 2 + 0.41) },
  cloak: { far: 600, post: () => 0.96, make: cloak },
  bird: { far: 900, box: () => [3.2, 3, 3.2], make: bird },
  /** The Rock: painted again and again; colours made up, no words. */
  painted_rock: {
    far: 260, box: () => [1.9, 1.6, 1.4],
    make(s) {
      rock(s, [0, 0.62, 0], [1.05, 1.0, 0.8], 3, "#7d5a40", ["#c9432e", "#e6e2d6", "#2c5c8f", "#d8b32a", "#1d1e20", "#e4ddca", "#c7b51f", "#1f4f3c", "#d9d13c"]);
      rock(s, [1.75, 0.22, 0.15], [0.58, 0.52, 0.42], 8, "#8a5f42", ["#b03226", "#d9b52c"]);
    },
  },
  /** Natural stone; n is its width, w its height. */
  stone: {
    far: 200, post: ({ n = 1 }) => n * 0.45,
    make(s, { n = 1, w = n * 0.62, x = 0, c = "#9a8d78" }) {
      rock(s, [0, w * 0.323, 0], [n * 0.52, w * 0.677, n * 0.42], Math.abs(x) % 17, c);
    },
  },
  /** Rough block of pale sandstone at the edge of a plaza. n is its length. */
  sandstone: {
    far: 200, post: ({ n = 1 }) => n * 0.42,
    make(s, { n = 1, x = 0, c = "#c2a883" }) {
      rock(s, [0, n * 0.24, 0], [n * 0.47, n * 0.32, n * 0.33], Math.abs(x) % 17, c, [], 0.62);
    },
  },
  colonnade: { far: 500, box: () => [8, 3, 0.7], make: colonnade },
  garden_ring: { far: 420, make: gardenRing },
  olympic_arch: { far: 700, make: olympicArch },
  /** Round vent of a tunnel: cast ring with a grating. n is its width. */
  /** Steel edge round a planted island in the paving. */
  island: {
    far: 90, post: ({ n = 3 }) => n / 2,
    make(s, { n = 3 }) {
      const r = n / 2;
      s.use("tinted", "#4a4139", { rough: 0.75, metal: 0.3, dirt: 0.3 }).at().lathe([[r + 0.008, -0.05], [r + 0.008, 0.035], [r - 0.008, 0.035], [r - 0.008, -0.05]], s.near ? 40 : 20);
    },
  },
  vent: {
    far: 260, post: ({ n = 2.6 }) => n / 2,
    make(s, { n = 2.6, c }) {
      const r = n / 2;
      if (c === "plates") {
        for (const h of [205, 335]) {
          const a = Math.PI - (h * Math.PI) / 180;
          s.use("tinted", "#a8181f", { rough: 0.4, dirt: 0.08 }).at(Math.sin(a) * (r + 0.012), 0.44, Math.cos(a) * (r + 0.012), a).box(0.52, 0.64, 0.012, 0.002, -0.3);
          if (s.near) for (let i = 0; i < 4; i++) s.use("tinted", "#e8e2da", { rough: 0.5 }).at(Math.sin(a) * (r + 0.0195), 0.64 - i * 0.1, Math.cos(a) * (r + 0.0195), a).sheet(rect(-0.18, 0, 0.36 - (i % 3) * 0.07, 0.03), 0);
        }
      }
      // Two rings of precast concrete, with a joint between them.
      s.use("concrete", "#aca598", { dirt: 0.2 }).at().lathe([[r, -0.1], [r, 0.62], [r - 0.012, 0.625], [r - 0.012, 0.637], [r, 0.642], [r, 0.88], [r - 0.02, 0.9], [r - 0.18, 0.9], [r - 0.2, 0.88], [r - 0.2, 0.7]], 36);
      s.use("tinted", "#4d3a2c", { rough: 0.7, metal: 0.35, dirt: 0.25 }).at(0, 0.8, 0).lathe([[r - 0.19, 0], [0, 0.002]], 30);
      if (s.near) {
        const bars = Math.round(n / 0.14);
        for (let i = 1; i < bars; i++) {
          const o = -r + 0.2 + ((n - 0.4) * i) / bars;
          const half = Math.sqrt(Math.max((r - 0.2) ** 2 - o * o, 0));
          s.at(0, 0.803, o).box(half * 2, 0.03, 0.02, 0.002);
        }
      }
      roundCap(s, 0, 0.84, 0, r - 0.2, 0.7);
    },
  },
  /** Low cast wall that ends a bed or a stair; n long, w high. */
  low_wall: {
    far: 260, box: ({ n = 3, w = 0.5 }) => [n, w, 0.35],
    make(s, { n = 3, w = 0.5 }) {
      cast(s, n, w + 0.25, 0.35, 0, "#b3ada1", -0.25);
      cap(s, 0, w, 0, n - 0.02, 0.33);
    },
  },
};
