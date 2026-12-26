import type { Shape } from "../streets/shape";
import { board, iron, row, TAU, type Kind, type P3, type Seat } from "./parts";
import { cap, roundCap } from "./snow";

/* The study patio by the Dining Centre: yellow steel, warm boards, a white drum with stones. */

const YELLOW = "#e3c90a";
const steel = (s: Shape) => s.use("tinted", YELLOW, { rough: 0.42, metal: 0.1, dirt: 0.07 });

/** Boards along x between two yellow side plates, with or without a back towards -z. */
function yellowBench(s: Shape, z: number, w: number, turn: number, back: boolean): void {
  const flip = Math.cos(turn) < 0 ? -1 : 1;
  for (const e of [-1, 1]) {
    const x = e * (w / 2 - 0.012);
    steel(s).at(x, 0, z).box(0.012, 0.44, 0.44, 0.002);
    if (s.near) s.at(x + e * 0.006, 0.4, z - flip * 0.15, 0, 0, (-e * Math.PI) / 2).lathe([[0.016, 0], [0.012, 0.005], [0, 0.006]], 8);
    if (back) s.at(x - e * 0.12, 0.4, z - flip * 0.19, 0, -0.2 * flip).box(0.05, 0.46, 0.014, 0.002);
  }
  const many = s.near ? 7 : 1;
  for (let i = 0; i < many; i++) board(s, "warm", 0, 0.405, z + (many > 1 ? (i - 3) * 0.064 : 0), w - 0.03, 0.042, many > 1 ? 0.054 : 0.44, 0, 0, 0.004);
  cap(s, 0, 0.45, z, w - 0.06, 0.42);
  if (!back) return;
  const up = s.near ? 5 : 1;
  for (let i = 0; i < up; i++) board(s, "warm", 0, 0.53 + i * 0.064, z - flip * (0.2 + i * 0.013), w - 0.03, up > 1 ? 0.054 : 0.32, 0.034, 0, -0.2 * flip, 0.004);
}

/** A curved bench round something at the origin: middle of its seat at `radius`, `share` of a circle, centred on +z. */
function curved(s: Shape, radius: number, share: number): void {
  const spread = share * TAU;
  const at = (r: number, a: number, y: number): P3 => [Math.sin(a) * r, y, Math.cos(a) * r];
  for (const t of [-0.5, 0, 0.5]) {
    const a = t * spread;
    steel(s).at(Math.sin(a) * radius, 0, Math.cos(a) * radius, a).box(0.012, 0.43, 0.42, 0.002);
  }
  const lanes = s.near ? 7 : 1;
  const wide = s.near ? 0.054 : 0.44;
  const steps = s.near ? 10 : 3;
  for (let i = 0; i < lanes; i++) {
    const r = radius + (lanes > 1 ? (i - 3) * 0.063 : 0);
    s.use("wood", ["#8a5d38", "#7b5130", "#94683f", "#85603d"][Math.floor(s.chance() * 4)]!, { dirt: 0.1 + s.chance() * 0.2 }).at();
    const rings: P3[][] = [];
    const along: number[] = [];
    for (let k = 0; k <= steps; k++) {
      const a = (k / steps - 0.5) * spread;
      rings.push([at(r + wide / 2, a, 0.4), at(r + wide / 2, a, 0.447), at(r - wide / 2, a, 0.447), at(r - wide / 2, a, 0.4)]);
      along.push(a * r);
    }
    s.sweep(rings, along);
  }
  // Snow lies in short pieces that follow the curve.
  for (let k = 0; k < 4; k++) {
    const a = ((k + 0.5) / 4 - 0.5) * spread;
    cap(s, Math.sin(a) * radius, 0.45, Math.cos(a) * radius, (spread * radius) / 4 + 0.03, 0.4, a);
  }
}

const RING = 1.62;

export const PATIO: Record<string, Kind> = {
  /** A table between two benches with backs. */
  patio_set: {
    far: 170, box: () => [1.8, 0.76, 2.0],
    seats: () => [...row(2, 0.75, 0.45, 0.78, Math.PI, true), ...row(2, 0.75, 0.45, -0.78, 0, true)],
    make(s) {
      yellowBench(s, 0.8, 1.8, Math.PI, true);
      yellowBench(s, -0.8, 1.8, 0, true);
      for (const x of [-0.8, 0.8]) {
        steel(s).at(x, 0, 0);
        for (const z of [-0.33, 0.33]) s.at(x, 0, z).box(0.1, 0.71, 0.012, 0.002);
        s.at(x, 0.69, 0).box(0.1, 0.012, 0.67, 0.002);
      }
      for (const z of [-0.33, 0.33]) s.at(0, 0.62, z).box(1.7, 0.08, 0.012, 0.002);
      const many = s.near ? 11 : 1;
      for (let i = 0; i < many; i++) board(s, "warm", 0, 0.7, many > 1 ? (i - 5) * 0.063 : 0, 1.76, 0.042, many > 1 ? 0.055 : 0.69, 0, 0, 0.004);
      cap(s, 0, 0.745, 0, 1.74, 0.67);
    },
  },
  /** White drum filled with field stones, and curved benches round it. */
  stone_circle: {
    far: 200, post: () => 0.74,
    seats: () => [0, 1, 2, 3].flatMap((i): Seat[] => [-0.22, 0.22].map((o) => {
      const a = (i / 4) * TAU + TAU / 8 + o;
      return [Math.sin(a) * RING, 0.45, Math.cos(a) * RING, a, false];
    })),
    make(s) {
      s.use("tinted", "#dedcd5", { rough: 0.5, dirt: 0.14 }).at().lathe([[0.72, -0.02], [0.72, 0.78], [0.7, 0.8], [0.66, 0.8], [0.64, 0.7]], 36);
      if (s.near) s.use("tinted", "#2a2c2e", { rough: 0.7 }).at(0, 0.02, 0).lathe([[0.7215, 0], [0.7215, 0.012]], 36);
      const stones = s.near ? 34 : 9;
      for (let i = 0; i < stones; i++) {
        const [r, a, big] = [Math.sqrt(i / stones) * 0.56, i * 2.4, 0.07 + s.chance() * 0.06];
        s.use("tinted", ["#8d8272", "#a39a8a", "#6f675c", "#b3a890", "#7d7468"][Math.floor(s.chance() * 5)]!, { rough: 0.9, dirt: 0.2 });
        s.at(Math.sin(a) * r, 0.7 + (0.56 - r) * 0.12, Math.cos(a) * r, s.chance() * 6, (s.chance() - 0.5) * 0.6).lathe([[big * 0.7, 0], [big * 1.1, big * 0.5], [big * 0.8, big], [0, big * 1.25]], 8);
      }
      roundCap(s, 0, 0.84, 0, 0.62);
      for (let i = 0; i < 4; i++) {
        const [q, c] = [Math.sin((i / 4) * TAU + TAU / 8), Math.cos((i / 4) * TAU + TAU / 8)];
        turned(s, q, c, () => curved(s, RING, 0.165));
      }
    },
  },
  /** A wave of boards to lie on, foot towards +z. */
  wave: {
    far: 170, box: () => [1.9, 0.5, 1.5], seats: () => row(2, 0.8, 0.42, 0.25),
    make(s) {
      const line: [number, number][] = [[0.78, 0.4], [0.5, 0.44], [0.2, 0.41], [-0.05, 0.42], [-0.3, 0.52], [-0.55, 0.7], [-0.78, 0.9]];
      for (const x of [-0.92, 0.92]) {
        steel(s).at(x, 0, 0, Math.PI / 2);
        // Seen from the side: the wave above, a straight foot below.
        s.sheet([[-0.7, 0], [0.62, 0], ...[...line].reverse().map(([z, y]): [number, number] => [-z, y - 0.03])], 0.012);
      }
      const many = s.near ? 22 : 6;
      const long = line.length - 1;
      for (let i = 0; i < many; i++) {
        const t = ((i + 0.5) / many) * long;
        const k = Math.min(Math.floor(t), long - 1);
        const [[z0, y0], [z1, y1]] = [line[k]!, line[k + 1]!];
        const f = t - k;
        board(s, "warm", 0, y0 + (y1 - y0) * f - 0.02, z0 + (z1 - z0) * f, 1.86, 0.036, s.near ? 0.068 : 0.28, 0, Math.atan2(y1 - y0, z0 - z1), 0.004);
      }
      cap(s, 0, 0.44, 0.35, 1.8, 0.8);
      cap(s, 0, 0.62, -0.42, 1.8, 0.5, 0, 0.6);
    },
  },
  /** Black post on a round foot with an open cone of light on top. */
  path_light: {
    far: 260, post: () => 0.09, light: { colour: [2.6, 2.1, 1.5], y: 0.94, z: 0 },
    make(s) {
      s.use("concrete", "#a9a49a", { dirt: 0.2 }).at(0, -0.06, 0).lathe([[0.22, 0], [0.22, 0.1], [0.2, 0.115], [0, 0.115]], 20);
      iron(s, "#1b1d1f").at().lathe([[0.075, 0.05], [0.075, 0.07], [0.05, 0.075], [0.05, 0.82], [0.06, 0.83], [0.06, 0.86]], 16);
      s.use("lamp", "#ffe9cc").lathe([[0.045, 0.86], [0.085, 0.95]], 14);
      iron(s, "#1b1d1f").at(0, 0.95, 0).lathe([[0.085, 0], [0.112, 0.004], [0.112, 0.022], [0.1, 0.03], [0, 0.034]], 18);
      if (s.near) for (let i = 0; i < 4; i++) s.at().tube([[Math.sin(i * 1.57) * 0.055, 0.85, Math.cos(i * 1.57) * 0.055], [Math.sin(i * 1.57) * 0.1, 0.955, Math.cos(i * 1.57) * 0.1]], 0.004, 4);
      roundCap(s, 0, 0.985, 0, 0.1, 0.5);
    },
  },
};

/** Runs `make` and turns everything it added about the y axis. */
function turned(s: Shape, sin: number, cos: number, make: () => void): void {
  const from = new Map([...s.parts].map(([look, part]) => [look, part.position.length]));
  make();
  for (const [look, part] of s.parts) {
    for (const list of [part.position, part.normal]) {
      for (let i = from.get(look) ?? 0; i < list.length; i += 3) {
        const [x, z] = [list[i]!, list[i + 2]!];
        list[i] = x * cos + z * sin;
        list[i + 2] = z * cos - x * sin;
      }
    }
  }
}
