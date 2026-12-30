import type { Shape } from "../streets/shape";
import { iron, TAU, type Kind, type P3 } from "./parts";

/** Tennis courts and playing fields: what is painted on asphalt, and what stands there. Nets, fences and lines on grass are in rails.ts. */

const LINE = 0.05;

/** The same heights as the paint on roads: close by it follows every bump of the asphalt. */
const over = (s: Shape) => (s.near ? 0.004 : 0.02);

/** A painted rectangle from one corner to the other, cut so that it can follow the ground. */
function painted(s: Shape, x0: number, z0: number, x1: number, z1: number): void {
  const y = over(s);
  const [w, d] = [x1 - x0, z1 - z0];
  const n = Math.max(Math.ceil(Math.max(w, d) / (s.near ? 1 : 2)), 1);
  for (let i = 0; i < n; i++) {
    const [a, b] = [i / n, (i + 1) / n];
    const [xa, xb, za, zb] = w > d ? [x0 + w * a, x0 + w * b, z0, z1] : [x0, x1, z0 + d * a, z0 + d * b];
    s.face([[xa, y, za], [xa, y, zb], [xb, y, zb], [xb, y, za]]);
  }
}

/** Lines of a tennis court, 23.77 by 10.97 metres. Its net stands across the middle. */
function court(s: Shape): void {
  s.use("paint", "#dcdad2", { wear: 0.32, dirt: 0.3 }).at();
  const [long, wide, single, service] = [11.885, 5.485, 4.115, 6.4];
  for (const side of [1, -1]) {
    for (const z of [wide, single]) painted(s, -long, side * z - LINE / 2, long, side * z + LINE / 2);
    painted(s, side * long - LINE, -wide, side * long + LINE, wide);
    painted(s, side * service - LINE / 2, -single, side * service + LINE / 2, single);
    painted(s, side * (long - 0.1) - 0.1, -LINE / 2, side * (long - 0.1) + 0.1, LINE / 2);
  }
  painted(s, -service, -LINE / 2, service, LINE / 2);
}

/** How far the ring hangs in front of its post. */
const REACH = 1.25;

/** Yellow lane and half circle in front of a hoop. The post stands on the origin. */
function lane(s: Shape): void {
  s.use("paint", "#d3a21c", { wear: 0.42, dirt: 0.3 }).at();
  const [half, from, to] = [2.45, REACH - 0.6, REACH + 4.6];
  for (const side of [1, -1]) painted(s, side * half - LINE / 2, from, side * half + LINE / 2, to);
  painted(s, -half, to - LINE / 2, half, to + LINE / 2);
  const n = s.near ? 16 : 8;
  const on = (k: number, r: number): P3 => [Math.cos((k / n) * Math.PI) * r, over(s), to + Math.sin((k / n) * Math.PI) * r];
  for (let i = 0; i < n; i++) s.face([on(i, 1.775), on(i + 1, 1.775), on(i + 1, 1.825), on(i, 1.825)]);
}

/** Basketball hoop on a bent steel post, with a fan-shaped board. */
function hoop(s: Shape): void {
  const sides = s.near ? 10 : 5;
  iron(s, "#83888a", { rough: 0.5, metal: 0.5, dirt: 0.2 }).at().tube([[0, -0.15, 0], [0, 2.75, 0], [0, 3.1, 0.2], [0, 3.3, REACH - 0.45]], 0.055, sides);
  const arc = Array.from({ length: sides + 1 }, (_, i): [number, number] => [Math.cos((i / sides) * Math.PI) * 0.69, 0.38 + Math.sin((i / sides) * Math.PI) * 0.52]);
  s.use("tinted", "#c3c6c5", { rough: 0.5, metal: 0.25, dirt: 0.2 }).at(0, 2.92, REACH - 0.43).sheet([[-0.42, 0], [0.42, 0], ...arc], 0.03);
  if (!s.near) return;
  s.use("tinted", "#a8552c", { rough: 0.5, metal: 0.4, dirt: 0.15 }).at(0, 3.05, REACH);
  s.tube(Array.from({ length: 19 }, (_, i): P3 => [Math.cos((i / 18) * TAU) * 0.23, 0, Math.sin((i / 18) * TAU) * 0.23]), 0.01, 6);
  s.at(0, 3.05, REACH - 0.3).box(0.12, 0.05, 0.18, 0.004, -0.025);
}

/** Mast with three floodlights that look the way it faces, of wood or steel. */
function mast(s: Shape, high: number, steel: boolean): void {
  (steel ? iron(s, "#8f9496", { rough: 0.5, metal: 0.5 }) : s.use("tinted", "#5f5146", { rough: 0.85, dirt: 0.25 })).at().lathe([[0.17, -0.2], [0.165, 1], [0.1, high], [0, high + 0.02]], s.near ? 14 : 6);
  iron(s, "#8f9496", { rough: 0.5, metal: 0.5 }).at(0, high - 0.45, 0.12).box(2.1, 0.09, 0.09, s.near ? 0.01 : 0);
  for (const x of [-0.85, 0, 0.85]) {
    iron(s, "#a7abab", { rough: 0.45, metal: 0.5 }).at(x, high - 0.36, 0.24, 0, 0.7).box(0.52, 0.4, 0.2, s.near ? 0.02 : 0);
    if (s.near) s.use("tinted", "#dfe3e2", { rough: 0.12, metal: 0.1 }).at(x, high - 0.36, 0.24, 0, 0.7).box(0.44, 0.3, 0.206, 0);
  }
}

/** Soccer goal, 7.32 by 2.44 metres, with its net. It opens the way it faces. */
function goal(s: Shape): void {
  const [half, high, deep] = [3.72, 2.5, 1.9];
  s.use("tinted", "#d3d5d3", { rough: 0.4, metal: 0.2, dirt: 0.2 }).at();
  const [thick, thin] = s.near ? [10, 7] : [5, 3];
  s.tube([[-half, -0.1, 0], [-half, high, 0], [half, high, 0], [half, -0.1, 0]], 0.06, thick);
  for (const x of [-half, half]) s.tube([[x, high, 0], [x, high, -0.8], [x, 0.03, -deep], [x, 0.03, 0]], 0.025, thin);
  s.tube([[-half, 0.03, -deep], [half, 0.03, -deep]], 0.025, thin);
  s.use("fence", "#c9ccca").at();
  const net = (points: P3[], w: number, h: number) => {
    const uv: [number, number][] = [[0, 0], [w, 0], [w, h], [0, h]];
    s.face(points, uv).face([...points].reverse(), [...uv].reverse());
  };
  net([[-half, high, 0], [half, high, 0], [half, high, -0.8], [-half, high, -0.8]], half * 2, 0.8);
  net([[-half, high, -0.8], [half, high, -0.8], [half, 0.03, -deep], [-half, 0.03, -deep]], half * 2, 2.7);
  for (const x of [-half, half]) net([[x, 0.03, 0], [x, 0.03, -deep], [x, high, -0.8], [x, high, 0]], deep, high);
}

export const SPORT: Record<string, Kind> = {
  court: { far: 210, flat: "asphalt", make: court },
  lane: { far: 120, flat: "asphalt", make: lane },
  hoop: { far: 260, post: () => 0.06, make: hoop },
  /** n is its height. */
  mast: { far: 900, post: () => 0.17, make: (s, { n = 15, c }) => mast(s, n, c === "steel") },
  goal: { far: 400, make: goal },
};
