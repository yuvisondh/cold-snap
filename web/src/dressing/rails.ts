import { block, type Block } from "../streets/blocks";
import { Line } from "../streets/lines";
import type { Shape } from "../streets/shape";
import type { Steps } from "../streets/steps";
import type { When } from "./season";
import { BLACK, board, brushed, iron, type P3 } from "./parts";
import { cap } from "./snow";

/** A fence or rail along a line. */
export interface Run {
  k: string;
  /** x, z, x, z, ... */
  p: number[];
  /** Height at every corner, for runs on a bridge. Without it they follow the ground. */
  y?: number[];
  /** Colour. */
  c?: string;
  /** Width in metres, for decks: they lie to the right of the line. */
  w?: number;
  /** When it stands; without it, all year. */
  s?: When;
}

/** Height of the ground or the steps at a point. */
export type Floor = (x: number, z: number) => number;

interface Style {
  /** Metres between posts, or between piers. */
  bay: number;
  /** Blocks people up to this height. */
  tall: number;
  wide?: number;
  /** Follows steps and ramps smoothly instead of the ground at each post. */
  smooth?: boolean;
  /** Lies on grass and follows its bumps. */
  lawn?: true;
  far: number;
  /** `spots` are the posts of one piece, on the ground. `first` and `last` tell where the run ends. */
  build(s: Shape, spots: P3[], ends: { first: boolean; last: boolean }, run: Run): void;
}

const up = ([x, y, z]: P3, h: number): P3 => [x, y + h, z];
const mix = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const GALVANISED = "#9da1a2";
const SANDSTONE = "#c4b29d";
const heading = (a: P3, b: P3) => Math.atan2(-(b[2] - a[2]), b[0] - a[0]);

/** Round posts and level bars through all of them. */
function bars(s: Shape, spots: P3[], tall: number, post: number, levels: [height: number, radius: number][]): void {
  const sides = s.near ? 8 : 3;
  for (const p of spots) s.tube([up(p, -0.12), up(p, tall)], post, sides);
  for (const [h, r] of levels) s.tube(spots.map((p) => up(p, h)), r, sides);
}

/** Two-sided wire net between posts. */
function net(s: Shape, spots: P3[], low: number, high: number): void {
  let run = 0;
  spots.slice(1).forEach((b, i) => {
    const a = spots[i]!;
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const uv = [[run, low], [run + l, low], [run + l, high], [run, high]] as const;
    const quad = [up(a, low), up(b, low), up(b, high), up(a, high)];
    s.face(quad, uv).face([...quad].reverse(), [...uv].reverse());
    run += l;
  });
}

export const STYLES: Record<string, Style> = {
  chain_link: {
    bay: 3, tall: 1.8, far: 260,
    build(s, spots) {
      s.use("tinted", GALVANISED, { rough: 0.45, metal: 0.65, dirt: 0.12 }).at();
      bars(s, spots, 1.82, 0.028, [[1.8, 0.021]]);
      if (s.near) for (const p of spots) s.at(p[0], p[1] + 1.82, p[2]).lathe([[0.032, -0.02], [0.032, 0.005], [0, 0.03]], 8);
      s.use("fence", GALVANISED).at();
      net(s, spots, 0.03, 1.8);
    },
  },
  /** Round the tennis courts: 12 feet high, with a rail along the top and one at half height. */
  tall_link: {
    bay: 3.05, tall: 3.66, far: 340,
    build(s, spots, { first, last }) {
      s.use("tinted", GALVANISED, { rough: 0.45, metal: 0.65, dirt: 0.14 }).at();
      bars(s, spots, 3.68, 0.03, [[3.66, 0.021], [1.83, 0.017]]);
      // Stouter posts at corners and at the gate.
      for (const p of [...(first ? [spots[0]!] : []), ...(last ? [spots.at(-1)!] : [])]) s.tube([up(p, -0.12), up(p, 3.72)], 0.045, s.near ? 10 : 4);
      s.use("fence", GALVANISED).at();
      net(s, spots, 0.04, 3.66);
    },
  },
  /** One net of 12.8 metres between two posts, a little lower in the middle. */
  tennis_net: {
    bay: 1.6, tall: 1.07, far: 150,
    build(s, spots, { first, last }, { p: line }) {
      const [x, z, long] = [(line[0]! + line.at(-2)!) / 2, (line[1]! + line.at(-1)!) / 2, Math.hypot(line.at(-2)! - line[0]!, line.at(-1)! - line[1]!)];
      const top = (q: P3) => 0.914 + 0.156 * ((2 * Math.hypot(q[0] - x, q[2] - z)) / long) ** 2;
      const sides = s.near ? 10 : 5;
      s.use("tinted", "#2f4a3b", { rough: 0.5, metal: 0.3, dirt: 0.2 }).at();
      for (const q of [...(first ? [spots[0]!] : []), ...(last ? [spots.at(-1)!] : [])]) s.tube([up(q, -0.1), up(q, 1.1)], 0.038, sides);
      spots.slice(1).forEach((b, i) => {
        const a = spots[i]!;
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const both = (points: P3[], uv: [number, number][]) => s.face(points, uv).face([...points].reverse(), [...uv].reverse());
        s.use("fence", "#23272a").at();
        // Two layers, half a mesh apart: cord is thicker than wire, and seen from afar a net is a dark veil.
        for (const o of [0, 0.024]) both([up(a, 0.03 + o / 4), up(b, 0.03 + o / 4), up(b, top(b) - 0.05), up(a, top(a) - 0.05)].map(([x, y, z]): P3 => [x + o / 4, y, z + o / 4]), [[i * l + o, o], [(i + 1) * l + o, o], [(i + 1) * l + o, 0.9 + o], [i * l + o, 0.9 + o]]);
        s.use("tinted", "#d5d4cd", { rough: 0.85, dirt: 0.2 }).at();
        both([up(a, top(a) - 0.055), up(b, top(b) - 0.055), up(b, top(b)), up(a, top(a))], [[0, 0], [l, 0], [l, 0.05], [0, 0.05]]);
      });
    },
  },
  /** White line on a playing field, 12 cm wide. Paint sits on the blades: close by they stand in it, further away only their tips show. */
  field_line: {
    bay: 1, tall: 0, far: 210, lawn: true,
    build(s, spots) {
      // Road paint has gaps where it is worn: here the grass shows through them.
      s.use("paint", "#d6d8cc", { wear: s.near ? 0.46 : 0.36, dirt: 0.2 }).at();
      const high = s.near ? 0.015 : 0.05;
      // Square to the line at both ends, and to its turn in between.
      const edge = spots.map((q, i) => {
        const [a, b] = [spots[Math.max(i - 1, 0)]!, spots[Math.min(i + 1, spots.length - 1)]!];
        const l = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const [ox, oz] = [((b[2] - a[2]) / l) * 0.06, (-(b[0] - a[0]) / l) * 0.06];
        return [[q[0] - ox, q[1] + high, q[2] - oz], [q[0] + ox, q[1] + high, q[2] + oz]] as [P3, P3];
      });
      edge.slice(1).forEach(([left, right], i) => s.face([edge[i]![0], left, right, edge[i]![1]]));
      if (!s.near) return;
      s.use("tinted", "#d3d6c6", { rough: 0.95, dirt: 0.15 }).at();
      const { normal } = s.parts.get("tinted")!;
      const from = normal.length;
      edge.slice(1).forEach(([left, right], i) => {
        const many = Math.round(Math.hypot(left[0] - edge[i]![0][0], left[2] - edge[i]![0][2]) * 55);
        for (let k = 0; k < many; k++) {
          const t = s.chance();
          const [x, y, z] = mix(mix(edge[i]![0], left, t), mix(edge[i]![1], right, t), s.chance());
          const [turn, lean] = [s.chance() * Math.PI, (s.chance() - 0.5) * 0.05];
          const [ax, az] = [Math.cos(turn) * 0.004, Math.sin(turn) * 0.004];
          const tip: P3 = [x + az * 250 * lean, y + 0.03 + s.chance() * 0.03, z - ax * 250 * lean];
          s.face([[x - ax, y - 0.02, z - az], [x + ax, y - 0.02, z + az], tip]).face([[x + ax, y - 0.02, z + az], [x - ax, y - 0.02, z - az], tip]);
        }
      });
      // Lit like the lawn they stand in.
      for (let n = from; n < normal.length; n += 3) [normal[n], normal[n + 1], normal[n + 2]] = [0, 1, 0];
    },
  },
  /** Upright bars 11 cm apart between two rails: capped posts, none quite straight, rusty where they meet the ground. */
  railing: {
    bay: 2, tall: 1.07, far: 170,
    build(s, spots, _, { c = "#1d1f21" }) {
      const paint = () => s.use("tinted", c, { rough: 0.48, metal: 0.35, dirt: 0.1 }).at();
      const lean = spots.map((): [number, number] => (s.near ? [(s.chance() - 0.5) * 0.03, (s.chance() - 0.5) * 0.03] : [0, 0]));
      const on = (i: number, h: number): P3 => [spots[i]![0] + (lean[i]![0] * h) / 1.07, spots[i]![1] + h, spots[i]![2] + (lean[i]![1] * h) / 1.07];
      paint();
      const sides = s.near ? 8 : 3;
      spots.forEach((_p, i) => s.tube([on(i, -0.12), on(i, 1.1)], 0.026, sides));
      for (const [h, r] of [[1.05, 0.02], [0.12, 0.014]] as const) s.tube(spots.map((_p, i) => on(i, h)), r, sides);
      if (!s.near) return;
      spots.forEach((_p, i) => s.at(...on(i, 1.1)).lathe([[0.034, -0.004], [0.034, 0.008], [0.022, 0.024], [0, 0.03]], 10));
      paint();
      spots.slice(1).forEach((b, i) => {
        const a = spots[i]!;
        const many = Math.max(Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.112), 1);
        for (let k = 1; k < many; k++) s.tube([mix(on(i, 0.12), on(i + 1, 0.12), k / many), mix(on(i, 1.04), on(i + 1, 1.04), k / many)], 0.007, 4);
      });
      s.use("concrete", "#8f8a80", { dirt: 0.5 });
      for (const p of spots) s.at(p[0], p[1] - 0.05, p[2]).lathe([[0.09, 0], [0.085, 0.058], [0.03, 0.066]], 10);
      spots.forEach((_p, i) => s.use("tinted", s.chance() > 0.5 ? "#4a2a1c" : "#38261d", { rough: 0.9, dirt: 0.5 }).at().tube([on(i, 0.005), on(i, 0.05 + s.chance() * 0.05)], 0.0272, 8));
    },
  },
  metal: {
    bay: 2.4, tall: 1.8, far: 200,
    build(s, spots, ends) {
      s.use("tinted", "#232628", { rough: 0.5, metal: 0.35, dirt: 0.12 }).at();
      bars(s, spots, 1.85, 0.032, [[1.72, 0.018], [0.2, 0.018]]);
      if (!s.near) return;
      void ends;
      spots.slice(1).forEach((b, i) => {
        const a = spots[i]!;
        const many = Math.max(Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.12), 1);
        for (let k = 1; k < many; k++) {
          const p = mix(a, b, k / many);
          s.tube([up(p, 0.08), up(p, 1.8)], 0.008, 4);
        }
      });
    },
  },
  wire: {
    bay: 3, tall: 1.2, far: 130,
    build(s, spots) {
      for (const p of spots) board(s, "grey", p[0], p[1] - 0.2, p[2], 0.09, 1.42, 0.09, s.chance(), 0, 0.012);
      s.use("tinted", GALVANISED, { rough: 0.5, metal: 0.6, dirt: 0.2 }).at();
      if (s.near) for (const h of [0.3, 0.62, 0.95]) s.tube(spots.map((p) => up(p, h)), 0.003, 3);
    },
  },
  /** Raised walk from Swann Mall to Professional Faculties: low cast wall, sandstone piers, three steel tubes. The line is the middle of the wall, y its foot. */
  bridge: {
    bay: 6.7, tall: 1.1, wide: 0.6, far: 420,
    build(s, spots, { last }) {
      spots.slice(1).forEach((b, i) => {
        const a = spots[i]!;
        const long = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const turn = heading(a, b);
        const [ex, ez] = [(b[0] - a[0]) / long, (b[2] - a[2]) / long];
        // Left of the direction of travel.
        const at = (t: number, side: number, h: number): P3 => {
          const p = mix(a, b, t / long);
          return [p[0] + ez * side, p[1] + h, p[2] - ex * side];
        };
        const lanes = (t: number): P3[] => [at(t, -0.24, -0.5), at(t, -0.24, 0.4), at(t, -0.225, 0.415), at(t, 0.225, 0.415), at(t, 0.24, 0.4), at(t, 0.24, -0.5)];
        const cuts = Array.from({ length: s.near ? 7 : 2 }, (_, k, { length } = { length: s.near ? 7 : 2 }) => 0.2 + ((long - 0.4) * k) / (length - 1));
        s.use("concrete", SANDSTONE).sweep(cuts.map(lanes), cuts, (_, lane) => [lane === 1 || lane === 3 ? 0.5 : 0.06, lane === 0 || lane === 4 ? 0.3 : 0.16, 1]);
        for (const p of last && i === spots.length - 2 ? [a, b] : [a]) {
          s.use("concrete", SANDSTONE, { dirt: 0.14, wear: 0.06 }).at(p[0], p[1] - 0.5, p[2], turn).box(0.62, 1.66, 0.6, 0.02);
          s.at(p[0], p[1] + 1.16, p[2], turn).box(0.66, 0.06, 0.64, 0.02);
          cap(s, p[0], p[1] + 1.22, p[2], 0.62, 0.6, turn);
        }
        brushed(s).at();
        const [from, to] = [0.33, long - 0.33];
        for (const [h, r] of [[0.58, 0.016], [0.74, 0.016], [0.9, 0.016], [1.06, 0.027]] as const) s.tube([at(from, 0, h), at(to, 0, h)], r, 8);
        const posts = Math.max(Math.round(long / 2.1), 2);
        for (let k = 1; k < posts; k++) s.tube([at((long * k) / posts, 0.02, 0.4), at((long * k) / posts, 0.02, 1.05)], 0.019, 8);
        const q = mix(a, b, 0.5);
        cap(s, q[0], q[1] + 0.416, q[2], long - 0.66, 0.44, turn, 0.8);
      });
    },
  },
  /** Low wall to sit on round the plaza with the white columns: a dark body under a pale top. */
  seat_wall: {
    bay: 1.5, tall: 0.46, wide: 0.42, far: 240,
    build(s, spots, { first, last }) {
      spots.slice(1).forEach((b, i) => {
        const a = spots[i]!;
        const long = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const [m, turn] = [mix(a, b, 0.5), heading(a, b)];
        s.use("concrete", "#8d8a84", { dirt: 0.2 }).at(m[0], m[1] - 0.25, m[2], turn).box(long + 0.03, 0.63, 0.34, 0.01);
        s.use("concrete", "#c2beb4", { dirt: 0.12 }).at(m[0], m[1] + 0.38, m[2], turn).box(long + 0.05, 0.08, 0.42, 0.015);
        cap(s, m[0], m[1] + 0.46, m[2], long, 0.4, turn, 0.8);
      });
      for (const [end, next] of [first && [spots[0]!, spots[1]!], last && [spots.at(-1)!, spots.at(-2)!]].filter((e): e is [P3, P3] => !!e)) {
        s.use("concrete", "#b3a596", { dirt: 0.16 }).at(end[0], end[1] - 0.25, end[2], heading(end, next)).box(0.5, 0.74, 0.5, 0.02);
      }
    },
  },
  /** Five round tubes, the guard above the engineering court. */
  guard: {
    bay: 1.5, tall: 1.07, far: 200,
    build(s, spots, _, { c = GALVANISED }) {
      s.use("tinted", c, { rough: 0.4, metal: 0.7, dirt: 0.1 }).at();
      bars(s, spots, 1.07, 0.024, [[1.07, 0.024], [0.88, 0.014], [0.69, 0.014], [0.5, 0.014], [0.31, 0.014], [0.12, 0.014]]);
      if (s.near) for (const p of spots) s.at(p[0], p[1] - 0.005, p[2]).lathe([[0.06, 0], [0.06, 0.01], [0.028, 0.014]], 10);
    },
  },
  /** Edge of the pool deck: flat dark posts, steel cables, a round top rail. */
  cable: {
    bay: 1.7, tall: 1.08, far: 170,
    build(s, spots) {
      const dark = () => iron(s, "#26282b", { rough: 0.5 });
      spots.forEach((p, i) => {
        const q = spots[i + 1] ?? spots[i - 1]!;
        const turn = heading(p, q);
        dark().at(p[0], p[1] - 0.25, p[2], turn).box(0.012, 1.3, 0.06, 0.002);
        if (s.near) s.at(p[0], p[1] + 0.99, p[2], turn).box(0.02, 0.055, 0.04, 0.004);
      });
      brushed(s).at().tube(spots.map((p) => up(p, 1.06)), 0.024, 10);
      if (s.near) for (let k = 0; k < 8; k++) s.tube(spots.map((p) => up(p, 0.1 + k * 0.112)), 0.0032, 4);
    },
  },
  /** One round steel handrail beside walks and steps. */
  hand: {
    bay: 1.8, tall: 0.95, smooth: true, far: 150,
    build(s, spots, { first, last }, { c }) {
      if (c) s.use("tinted", c, { rough: 0.45, metal: 0.35, dirt: 0.08 }).at();
      else brushed(s).at();
      const top = spots.map((p) => up(p, 0.92));
      // The ends turn down in a round bow.
      const bow = (p: P3, q: P3): P3[] => {
        const l = Math.hypot(p[0] - q[0], p[2] - q[2]) || 1;
        const [ex, ez] = [(p[0] - q[0]) / l, (p[2] - q[2]) / l];
        const go = (o: number, h: number): P3 => [p[0] + ex * o, p[1] + h, p[2] + ez * o];
        return [go(0.24, 0.8), go(0.3, 0.83), go(0.31, 0.88), go(0.25, 0.92)];
      };
      const path = [...(first ? bow(spots[0]!, spots[1]!) : []), ...top, ...(last ? bow(spots.at(-1)!, spots.at(-2)!).reverse() : [])];
      s.tube(path, 0.021, 10);
      for (const p of spots) s.tube([up(p, -0.1), up(p, 0.9)], 0.019, 8);
      if (s.near) for (const p of spots) s.at(p[0], p[1] - 0.004, p[2]).lathe([[0.05, 0], [0.05, 0.008], [0.022, 0.012]], 10);
    },
  },
  /** Posts and rope that keep people off steps closed for the winter. */
  rope: {
    bay: 4.8, tall: 1.2, far: 110,
    build(s, spots) {
      // Tall stakes, driven in by hand, and a slack yellow rope tied round them.
      const lean = spots.map((): [number, number] => [(s.chance() - 0.5) * 0.12, (s.chance() - 0.5) * 0.08]);
      const on = (i: number, h: number): P3 => [spots[i]![0] + lean[i]![0] * h, spots[i]![1] + h, spots[i]![2] + lean[i]![1] * h];
      s.use("tinted", "#7a2c1b", { rough: 0.7, dirt: 0.15 }).at();
      spots.forEach((_p, i) => s.tube([on(i, -0.1), on(i, 1.95)], 0.022, s.near ? 8 : 4));
      s.use("tinted", "#e8b400", { rough: 0.85, dirt: 0.04 }).at();
      const steps = s.near ? 10 : 4;
      spots.slice(1).forEach((_p, i) => s.tube(Array.from({ length: steps + 1 }, (_, k): P3 => {
        const t = k / steps;
        return up(mix(on(i, 1.5), on(i + 1, 1.5), t), -0.42 * (1 - (2 * t - 1) ** 2));
      }), 0.011, s.near ? 6 : 3));
      if (s.near) spots.forEach((_p, i) => s.tube([on(i, 1.46), on(i, 1.54)], 0.034, 8));
    },
  },
  /** Knee-high posts and chain round beds. */
  chain: {
    bay: 2.2, tall: 0.6, far: 110,
    build(s, spots) {
      iron(s, BLACK).at();
      for (const p of spots) s.at(p[0], p[1] - 0.1, p[2]).lathe([[0.035, 0], [0.035, 0.66], [0.05, 0.69], [0.04, 0.73], [0, 0.75]], 12);
      spots.slice(1).forEach((b, i) => s.tube([0, 0.25, 0.5, 0.75, 1].map((t) => up(mix(spots[i]!, b, t), 0.52 - 0.14 * (1 - (2 * t - 1) ** 2))), 0.008, 5));
    },
  },
};

/** Things laid along a line, with the edge of the line as their edge. */
Object.assign(STYLES, {
  /** Worn boards laid square to the line. */
  deck: {
    bay: 2.4, tall: 0, far: 150,
    build(s, spots, _, { w = 3 }) {
      spots.slice(1).forEach((b, i) => {
        const a = spots[i]!;
        const long = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const [ex, ez] = [(b[0] - a[0]) / long, (b[2] - a[2]) / long];
        const turn = Math.atan2(ex, ez) + Math.PI / 2;
        const many = s.near ? Math.round(long / 0.146) : 1;
        for (let k = 0; k < many; k++) {
          const p = mix(a, b, (k + 0.5) / many);
          // The right of the line is (-ez, ex).
          const o = w / 2 - 0.1 + (s.near ? (s.chance() - 0.5) * 0.012 : 0);
          board(s, "grey", p[0] - ez * o, p[1] - 0.012 + (s.near ? s.chance() * 0.002 : 0), p[2] + ex * o, w, 0.034, long / many - 0.006, turn + Math.PI / 2, 0, 0.004);
        }
      });
    },
  },
  /** Open edge of the pool, drawn by streets: low, but nobody walks over it into the water. */
  rim: { bay: 3.6, tall: 0.4, wide: 0.2, far: 0, build() {} },
} satisfies Record<string, Style>);

export interface Piece {
  run: Run;
  style: Style;
  spots: P3[];
  first: boolean;
  last: boolean;
}

/** Cuts a run into pieces of a few posts each, so that every piece belongs to one square of the map. */
export function pieces(run: Run, floor: Floor): Piece[] {
  const style = STYLES[run.k] ?? STYLES.chain_link!;
  const line = new Line(run.p);
  if (line.length < 0.3) return [];
  const given = run.y;
  const height = (s: number): number => {
    if (given) {
      const { corners } = line;
      const i = Math.max(corners.findIndex((c) => c >= s - 1e-6), 1);
      const t = (s - corners[i - 1]!) / (corners[i]! - corners[i - 1]! || 1);
      return given[i - 1]! + (given[i]! - given[i - 1]!) * t;
    }
    const at = (d: number) => {
      const q = line.spot(Math.min(Math.max(d, 0), line.length));
      return floor(q.x, q.z);
    };
    if (!style.smooth) return at(s);
    // Half a metre either way evens out single steps.
    let sum = 0;
    for (let k = -3; k <= 3; k++) sum += at(s + k * 0.15);
    return sum / 7;
  };
  const stops = line.stops(style.bay);
  const spots = stops.map((s): P3 => {
    const { x, z } = line.spot(s);
    return [x, height(s), z];
  });
  const many = Math.max(Math.floor(12 / style.bay), 1);
  const out: Piece[] = [];
  for (let i = 0; i < spots.length - 1; i += many) {
    const end = Math.min(i + many, spots.length - 1);
    out.push({ run, style, spots: spots.slice(i, end + 1), first: i === 0, last: end === spots.length - 1 });
  }
  return out;
}

/** What people bump into. */
export function railBlocks({ style, spots }: Piece): Block[] {
  if (!style.tall) return [];
  return spots.slice(1).map((b, i) => {
    const a = spots[i]!;
    return block(a[0], a[2], b[0], b[2], style.wide ?? 0.08, Math.min(a[1], b[1]) - 0.2, Math.max(a[1], b[1]) + style.tall);
  });
}

type Stair = Steps["stairs"][number];
/** Side walls of steps, as streets builds them. */
const CHEEK = 0.22;
/** Rail above the front edges of the steps, and above landings and ramps. */
export const RAIL = 0.9;

/** How the handrails of one flight or ramp look; see `stairs` in data/city/dressing.json. */
export interface RailLook {
  /** Colour; bare steel without it. */
  c?: string;
  /** Colour of wire panels under the outer rails. */
  mesh?: string;
  /** Metres by which the rails on the left and on the right end before the top, where another rail or a wall takes over. */
  short?: [number, number];
}

/** The rail's own line: parallel to the front edges of the steps, level over landings. It starts one step before the first riser. */
export function handrail({ line, treads, flights, slope }: Stair): [number, number][] {
  if (slope) return slope.map(([s, y]) => [s, y + RAIL]);
  const out: [number, number][] = [];
  for (const { from, to, low, high } of flights) {
    const count = Math.max(treads.filter(([s]) => s >= from - 1e-6 && s <= to + 1e-6).length, 1);
    const tread = count > 1 ? (to - from) / (count - 1) : 0.3;
    out.push([Math.max(from - tread, (out.at(-1)?.[0] ?? -Infinity) + 0.05), low + RAIL], [to, high + RAIL]);
  }
  if (line.length - out.at(-1)![0] > 0.05) out.push([line.length, treads.at(-1)![2] + RAIL]);
  return out;
}

const heightOn = (profile: [number, number][], s: number): number => {
  if (s <= profile[0]![0]) return profile[0]![1];
  const i = profile.findIndex(([q]) => q >= s - 1e-6);
  if (i < 0) return profile.at(-1)![1];
  const [[s0, y0], [s1, y1]] = [profile[Math.max(i, 1) - 1]!, profile[Math.max(i, 1)]!];
  return y0 + ((y1 - y0) * (s - s0)) / (s1 - s0 || 1);
};

/** Handrails along one straight piece of steps or of a ramp: on both side walls, and one or more down the middle of very wide ones. */
export function stairRails(stair: Stair, s: Shape, { c, mesh, short }: RailLook = {}, piece = 0): void {
  const { line, half, slope, treads, cheeks } = stair;
  const { corners } = line;
  const [start, end] = [corners[piece]!, corners[piece + 1]!];
  const [first, last] = [piece === 0, piece === corners.length - 2];
  const rail = handrail(stair);
  const steel = () => (c ? s.use("tinted", c, { rough: 0.45, metal: 0.3, dirt: 0.08 }) : brushed(s)).at();
  const middle = line.spot((start + end) / 2);
  /** How much nearer to its start and end a rail turns that runs one metre further left. */
  const turn = (other: number) => {
    const q = line.spot((corners[other]! + corners[other + 1]!) / 2);
    return Math.abs(middle.lx * q.lz - middle.lz * q.lx) < 1e-3 ? 0 : ((middle.lz * q.lx - middle.lx * q.lz) * (other > piece ? 1 : -1)) / (1 + middle.lx * q.lx + middle.lz * q.lz);
  };
  const [before, after] = [first ? 0 : turn(piece - 1), last ? 0 : turn(piece + 1)];
  const step = (d: number) => slope ? heightOn(slope, d) : treads.find(([a, b]) => d >= a - 1e-6 && d <= b + 1e-6)?.[2] ?? stair.bottom;
  const across = [1, -1].map((sign) => {
    // Where a wall holds back ground as high as the rail, the rail runs in front of it.
    const wall = cheeks[sign > 0 ? 0 : 1];
    return line.stops(0.3).some((d) => heightOn(wall, d) > heightOn(rail, d) - 0.05) ? sign * (half - 0.07) : sign * (half + CHEEK / 2);
  });
  const lanes = Math.floor((half * 2) / 3.6);
  for (let i = 1; i <= lanes; i++) across.push(-half + (2 * half * i) / (lanes + 1));
  across.forEach((side, k) => {
    const onWall = Math.abs(side) > half;
    const wall = cheeks[side > 0 ? 0 : 1];
    const less = last && k < 2 ? short?.[k] ?? 0 : 0;
    // Where this rail starts and ends: at a turn the inner one is shorter and the outer one longer than the way itself.
    const [from, to] = [first ? rail[0]![0] : start + before * side, end - after * side - less];
    const on = (d: number) => Math.min(Math.max(d, start), end);
    const high = (d: number) => heightOn(rail, first ? d : on(d));
    const point = (d: number, y: number): P3 => {
      const along = d - (start + end) / 2;
      return [middle.x + middle.lx * side - middle.lz * along, y, middle.z + middle.lz * side + middle.lx * along];
    };
    const foot = (d: number) => (onWall ? heightOn(wall, on(d)) : step(on(d))) - 0.03;
    const stops = [from, ...rail.map(([d]) => d).filter((d) => d > from + 0.04 && d < to - 0.04), to];
    const path = stops.map((d) => point(d, high(d)));
    // Both ends turn down and back. At a turn the rail meets the next one.
    const [low, top] = [high(from), high(to)];
    const head = first ? [point(from - 0.01, low - 0.13), point(from - 0.06, low - 0.1), point(from - 0.06, low - 0.03)] : [point(from - 0.02, low)];
    const tail = last && !less ? [point(to + 0.26, top), point(to + 0.32, top - 0.03), point(to + 0.32, top - 0.1), point(to + 0.27, top - 0.13)] : [point(to + 0.02, top)];
    steel().tube([...head, ...path, ...tail], 0.021, 9);
    const panels = mesh && onWall;
    if (s.near && onWall && !panels) s.tube(stops.map((d) => point(d, high(d) - 0.36)), 0.013, 7);
    const [a, b] = [first ? 0.15 : from, last ? to - 0.15 : to];
    const posts = Math.max(Math.round((b - a) / 1.5), 1);
    const spots = Array.from({ length: posts + 1 }, (_, i) => a + ((b - a) * i) / posts);
    // The post in a corner belongs to the piece after it.
    for (const d of last ? spots : spots.slice(0, -1)) s.tube([point(d, foot(d)), point(d, high(d))], 0.019, 7);
    // On a ramp a second rail runs lower down, for people in wheelchairs, from post to post and as far as the wall leaves room.
    const free = s.near && slope && panels ? spots.filter((d) => high(d) - 0.35 > foot(d)) : [];
    if (free.length > 1) s.tube([free[0]!, ...stops.filter((d) => d > free[0]! + 0.04 && d < free.at(-1)! - 0.04), free.at(-1)!].map((d) => point(d, high(d) - 0.3)), 0.016, 7);
    if (!panels) return;
    // One panel between two posts, cut where the slope of the rail or of the wall changes, in a thin frame.
    for (let i = 0; i < posts; i++) {
      const [p, q] = [spots[i]! + 0.05, spots[i + 1]! - 0.05];
      // Where the wall holds back ground, little or nothing is left between it and the rail.
      const edges = [(d: number) => high(d) - 0.12, (d: number) => Math.min(foot(d) + 0.12, high(d) - 0.13)] as const;
      const bent = (d: number) => edges.some((y) => Math.abs(y(d) - y(p) - ((y(q) - y(p)) * (d - p)) / (q - p)) > 0.012);
      const cuts = [p, ...[...rail, ...wall].map(([d]) => d).filter((d) => d > p + 0.03 && d < q - 0.03 && bent(d)).sort((x, y) => x - y), q];
      const [upper, lower] = edges.map((y) => cuts.map((d) => point(d, y(d)))) as [P3[], P3[]];
      if (upper.every(([, y], n) => y - lower[n]![1] < 0.06)) continue;
      // From further away the frame is thinner than a pixel.
      if (s.near) steel().tube([...upper, ...[...lower].reverse(), upper[0]!], 0.008, 4);
      s.use("fence", mesh).at();
      for (let n = 1; n < cuts.length; n++) {
        const quad = [lower[n - 1]!, lower[n]!, upper[n]!, upper[n - 1]!];
        // Diamonds 5 cm wide.
        const uv = quad.map((r, m) => [(m === 0 || m === 3 ? cuts[n - 1]! : cuts[n]!) * 1.4, r[1] * 1.4] as [number, number]);
        s.face(quad, uv).face([...quad].reverse(), [...uv].reverse());
      }
    }
  });
}
