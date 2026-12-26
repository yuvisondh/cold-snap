import type { Shape } from "./shape";

/** One placed thing. `h` is the compass direction it faces. */
export interface Thing {
  k: string;
  x: number;
  z: number;
  h: number;
  /** Count (bike stands) or height in metres (lamps). */
  n?: number;
  t?: string;
  c?: string;
}

export interface Kind {
  /** Things face +z and stand on y = 0. */
  make(s: Shape, thing: Thing): void;
  /** Solid for people: a box (width, height, depth) or a round post (radius). Nothing means walk-through. */
  box?: [number, number, number];
  post?: number;
  /** Can be knocked over: kilograms. */
  push?: number;
  /** Lies in the ground and leans with it. */
  flat?: boolean;
  /** Still drawn, simplified, this many metres away. */
  far: number;
  /** Lamp light and how far in front of the post it hangs. */
  light?: { colour: [number, number, number]; out: number };
}

const BLACK = "#1b1c1e";
const STEEL = "#9a9ea1";
/** Older road poles have weathered to brown-grey. */
const POLE = "#8d877e";

const GALVANISED = "#a4a8a8";
const DARK = "#0b0c0d";
const PALE = "#eeeeea";
const INK = "#121314";
const RED = "#a3141d";
const SLATS = ["#8d6a47", "#7c5a3b", "#96744f"];

const TAU = Math.PI * 2;
const wood = (s: Shape) => s.use("wood", SLATS[Math.floor(s.chance() * 3)]!, { dirt: 0.12 + s.chance() * 0.25 });
/** Regular outline with `turn` parts of a side of rotation. */
export const disc = (r: number, sides = 8, turn = 0.5): [number, number][] =>
  Array.from({ length: sides }, (_, i) => [Math.sin(((i + turn) / sides) * TAU) * r, Math.cos(((i + turn) / sides) * TAU) * r]);
const sheet = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const iron = (s: Shape, hex = BLACK) => s.use("tinted", hex, { rough: 0.46, metal: 0.35, dirt: 0.06 });

/** Concrete footing, steel plate and four bolts under a pole. */
function foot(s: Shape, r: number, hex: string): void {
  s.use("concrete", "#a8a299", { dirt: 0.25 }).at(0, -0.12, 0).lathe([[r * 2.6, 0], [r * 2.6, 0.13], [r * 2.4, 0.15], [0, 0.15]], 14);
  iron(s, hex).at(0, 0.03, 0).lathe([[r * 1.9, 0], [r * 1.9, 0.018], [r * 1.15, 0.03], [r * 1.05, 0.12]], 14);
  if (!s.near) return;
  s.use("tinted", STEEL, { rough: 0.5, metal: 0.7, dirt: 0.3 });
  for (let i = 0; i < 4; i++) {
    const a = ((i + 0.5) / 4) * TAU;
    s.at(Math.sin(a) * r * 1.55, 0.045, Math.cos(a) * r * 1.55).lathe([[0.013, 0], [0.013, 0.022], [0.006, 0.024], [0.006, 0.045], [0, 0.045]], 6);
  }
}


function bench(s: Shape, back: boolean): void {
  // Steel legs with a flat foot, slats with gaps, bolts on top.
  for (const x of [-0.68, 0.68]) {
    iron(s).at(x, 0, 0).box(0.05, 0.02, 0.44, 0.005);
    s.at(x, 0.02, 0.15, 0, -0.08).box(0.045, 0.38, 0.05, 0.008);
    s.at(x, 0.02, -0.15, 0, 0.08).box(0.045, 0.38, 0.05, 0.008);
    s.at(x, 0.39, 0).box(0.045, 0.035, 0.44, 0.008);
    if (back) s.at(x, 0.4, -0.2, 0, -0.2).box(0.04, 0.48, 0.03, 0.006);
  }
  for (let i = 0; i < 4; i++) wood(s).at((s.chance() - 0.5) * 0.008, 0.425, -0.165 + i * 0.11, (s.chance() - 0.5) * 0.004).box(1.78, 0.04, 0.095, 0.008);
  if (back) for (let i = 0; i < 3; i++) wood(s).at(0, 0.54 + i * 0.125, -0.205 - i * 0.026, 0, -0.2).box(1.78, 0.1, 0.034, 0.008);
  if (!s.near) return;
  s.use("tinted", STEEL, { rough: 0.4, metal: 0.8 });
  for (const x of [-0.68, 0.68]) for (let i = 0; i < 4; i++) s.at(x, 0.465, -0.165 + i * 0.11).lathe([[0.009, 0], [0.007, 0.004], [0, 0.005]], 6);
}

/** Lies along x, wheels on the ground. */
function bicycle(s: Shape, x: number, z: number, turn: number): void {
  s.at(x, 0, z, turn);
  const paint = ["#8b1e22", "#1d3f66", "#2b2d30", "#c7c9c4", "#2f5b3a", "#c06a1f"][Math.floor(s.chance() * 6)]!;
  for (const o of [-0.52, 0.52]) {
    const round = s.near ? 18 : 9;
    const ring = Array.from({ length: round }, (_, i) => [o + Math.cos((i / round) * TAU) * 0.335, 0.345 + Math.sin((i / round) * TAU) * 0.335, 0] as const);
    s.use("tinted", "#151516", { rough: 0.85, dirt: 0.35 }).tube(ring, 0.017, 5, true);
    if (!s.near) continue;
    s.use("tinted", "#8f9396", { rough: 0.35, metal: 0.8 });
    for (let i = 0; i < 9; i++) {
      const [c, q] = [Math.cos((i / 9) * Math.PI) * 0.32, Math.sin((i / 9) * Math.PI) * 0.32];
      s.tube([[o + c, 0.345 + q, 0.004], [o - c, 0.345 - q, -0.004]], 0.0016, 3);
    }
  }
  s.use("tinted", paint, { rough: 0.35, metal: 0.2, dirt: 0.15 });
  const [crank, seat, head, hub] = [[-0.06, 0.29, 0], [-0.2, 0.78, 0], [0.36, 0.82, 0], [-0.52, 0.345, 0]] as const;
  for (const [p, q, r] of [[crank, seat, 0.017], [crank, [0.39, 0.72, 0], 0.02], [seat, head, 0.016], [crank, hub, 0.011], [seat, hub, 0.009]] as const) s.tube([p, q], r, 6);
  s.use("tinted", "#26272a", { rough: 0.4, metal: 0.4 });
  s.tube([[0.52, 0.345, 0.05], [0.44, 0.62, 0.045], [0.35, 0.9, 0]], 0.012, 5);
  s.tube([[0.3, 0.97, 0.27], [0.36, 0.96, 0.12], [0.36, 0.95, -0.12], [0.3, 0.97, -0.27]], 0.012, 5);
  s.tube([seat, [-0.235, 0.92, 0]], 0.013, 5);
  s.at(x - Math.cos(turn) * 0.245, 0.92, z + Math.sin(turn) * 0.245, turn).box(0.26, 0.05, 0.13, 0.02);
}

export const KINDS: Record<string, Kind> = {
  bench: { far: 130, box: [1.8, 0.47, 0.45], make: (s) => bench(s, false) },
  bench_back: { far: 130, box: [1.8, 0.85, 0.55], make: (s) => bench(s, true) },
  bench_concrete: {
    far: 130, box: [2.4, 0.47, 0.5],
    make(s) {
      for (const x of [-0.8, 0.8]) s.use("concrete", "#a39d92", { dirt: 0.2 }).at(x, -0.03, 0).box(0.3, 0.41, 0.4, 0.015);
      for (let i = 0; i < 4; i++) wood(s).at((s.chance() - 0.5) * 0.008, 0.38, -0.186 + i * 0.124).box(2.4, 0.07, 0.112, 0.01);
    },
  },
  bin: {
    far: 130, post: 0.3,
    make(s) {
      s.use("concrete", "#a79d8d", { dirt: 0.25 }).at().lathe([[0.25, -0.03], [0.27, 0.02], [0.28, 0.7], [0.265, 0.72], [0.23, 0.72]], 18);
      iron(s, "#1d1f21").at(0, 0.72, 0).lathe([[0.255, 0], [0.262, 0.02], [0.262, 0.05], [0.2, 0.17], [0.13, 0.215], [0.13, 0.19], [0, 0.19]], 18);
      s.use("tinted", DARK, { rough: 0.9 }).at(0, 0.912, 0).lathe([[0.125, 0], [0, 0.001]], 14);
    },
  },
  // Grey-blue recycling bins in three parts.
  bins: {
    far: 130, box: [1.56, 1.2, 0.55],
    make(s) {
      iron(s, "#222527").at().box(1.56, 0.06, 0.5, 0.01);
      for (const [x, hex, label] of [[-0.515, "#2d3033", "WASTE"], [0, "#2b5b86", "MIXED"], [0.515, "#3f6b45", "FOOD"]] as const) {
        s.use("tinted", "#566676", { rough: 0.55, metal: 0.25, dirt: 0.18 }).at(x, 0.06, 0).box(0.505, 0.98, 0.5, 0.018);
        s.use("tinted", hex, { rough: 0.5, dirt: 0.08 }).at(x, 1.04, 0).box(0.505, 0.13, 0.5, 0.03);
        s.use("tinted", DARK, { rough: 0.95 }).at(x, 0.76, 0.2512).sheet(sheet(-0.17, 0, 0.34, 0.17), 0);
        s.use("tinted", STEEL, { rough: 0.35, metal: 0.7 }).at(x, 0.745, 0.256).box(0.38, 0.012, 0.012, 0.003);
        if (!s.near) continue;
        s.use("tinted", PALE).at(x, 1.075, 0.2515).text(label, 0.055, "centre");
        s.use("tinted", "#46535f", { rough: 0.6 }).at(x, 0.12, 0.2515).sheet(sheet(-0.2, 0, 0.4, 0.56), 0);
        s.use("tinted", STEEL, { rough: 0.35, metal: 0.8 }).at(x + 0.17, 0.42, 0.256, 0, Math.PI / 2).lathe([[0.014, -0.01], [0.014, 0.01], [0, 0.01]], 8);
      }
    },
  },
  rack: {
    far: 120,
    make(s, { n = 5 }) {
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * 0.78;
        s.use("tinted", GALVANISED, { rough: 0.42, metal: 0.65, dirt: 0.12 }).at(x);
        s.tube([[0, 0, -0.38], [0, 0.55, -0.38], [0, 0.72, -0.33], [0, 0.82, -0.2], [0, 0.85, 0], [0, 0.82, 0.2], [0, 0.72, 0.33], [0, 0.55, 0.38], [0, 0, 0.38]], 0.024, 8);
        if (s.near) for (const z of [-0.38, 0.38]) s.at(x, 0, z).lathe([[0.065, 0], [0.065, 0.008], [0.03, 0.012]], 10);
        const [here, slide, flip, skew] = [s.chance(), s.chance(), s.chance(), s.chance()];
        if (here < 0.38) bicycle(s, x + 0.09, (slide - 0.5) * 0.25, Math.PI / 2 + (flip > 0.5 ? Math.PI : 0) + (skew - 0.5) * 0.16);
      }
    },
  },
  picnic: {
    far: 130, box: [1.85, 0.75, 1.5],
    make(s) {
      for (let i = 0; i < 6; i++) wood(s).at((s.chance() - 0.5) * 0.01, 0.72, -0.34 + i * 0.136).box(1.85, 0.04, 0.125, 0.008);
      for (const z of [-0.68, 0.68]) for (const d of [-0.07, 0.07]) wood(s).at(0, 0.43, z + d).box(1.85, 0.04, 0.13, 0.008);
      for (const x of [-0.62, 0.62]) {
        iron(s).at().tube([[x, 0, -0.62], [x, 0.7, -0.22], [x, 0.7, 0.22], [x, 0, 0.62]], 0.026, 6);
        s.tube([[x, 0.41, -0.76], [x, 0.41, 0.76]], 0.024, 6);
      }
    },
  },
  bollard: {
    far: 160, post: 0.1,
    make(s, { c = "metal" }) {
      if (c === "metal") s.use("tinted", "#aeb2b4", { rough: 0.32, metal: 0.8, dirt: 0.12 }).at().lathe([[0.075, 0], [0.075, 0.01], [0.057, 0.014], [0.057, 0.93], [0.05, 0.95], [0, 0.955]], 16);
      else s.use("tinted", c === "white" ? "#d9d8d2" : "#c79a12", { rough: 0.6, dirt: 0.22 }).at().lathe([[0.09, -0.02], [0.09, 0.98], [0.075, 1.04], [0.03, 1.07], [0, 1.072]], 14);
    },
  },
  // White finger posts on a black pole.
  guide: {
    far: 200, post: 0.07,
    make(s, { t = "" }) {
      foot(s, 0.055, BLACK);
      iron(s).at().lathe([[0.055, 0.1], [0.055, 2.85], [0.03, 2.9], [0, 2.9]], 14);
      [t, "MAIN MALL", "LIBRARY", "C-TRAIN"].filter(Boolean).slice(0, 3).forEach((name, i) => {
        const y = 2.6 - i * 0.24;
        for (const side of [0, 1]) {
          const angle = i * 1.9 + 0.3 + side * Math.PI;
          // The plate starts beside the pole; from behind it starts at its far end.
          const start = side ? -0.98 : 0.06;
          s.use("tinted", PALE, { rough: 0.42 }).at(Math.sin(angle) * 0.006, y, Math.cos(angle) * 0.006, angle).sheet(sheet(start, 0, 0.92, 0.19), 0.006);
          const [x, z] = [start + 0.06, 0.009];
          s.use("tinted", INK).at(Math.cos(angle) * x + Math.sin(angle) * z, y + 0.055, -Math.sin(angle) * x + Math.cos(angle) * z, angle).text(name, Math.min(0.08, 0.9 / name.length));
        }
      });
    },
  },
  map: {
    far: 160, box: [1.2, 2.1, 0.14],
    make(s) {
      for (const x of [-0.52, 0.52]) iron(s, "#2a2c2e").at(x, -0.05, 0).box(0.07, 2.15, 0.07, 0.008);
      s.at(0, 0.75, 0).box(1.02, 1.25, 0.05, 0.008);
      s.use("tinted", "#e4e1d6", { rough: 0.3 }).at(0, 0.8, 0.027).sheet(sheet(-0.47, 0, 0.94, 1.15), 0);
      if (!s.near) return;
      s.use("tinted", "#23272b").at(0, 1.82, 0.029).sheet(sheet(-0.47, 0, 0.94, 0.13), 0);
      s.use("tinted", PALE).at(-0.43, 1.855, 0.031).text("CAMPUS MAP", 0.06);
      // A made-up plan: lawns, walks and blocks.
      s.use("tinted", "#b9c7a3").at(0, 0.85, 0.029).sheet(sheet(-0.44, 0, 0.88, 0.92), 0);
      s.use("tinted", "#f4f2ea");
      for (let i = 0; i < 5; i++) s.at(-0.4 + i * 0.17, 0.87, 0.0305).sheet(sheet(0, 0, 0.016, 0.88), 0);
      s.use("tinted", "#7d4a3f");
      for (let i = 0; i < 16; i++) {
        s.at(-0.37 + (i % 4) * 0.2 + s.chance() * 0.04, 0.9 + Math.floor(i / 4) * 0.21, 0.032).sheet(sheet(0, 0, 0.05 + s.chance() * 0.08, 0.04 + s.chance() * 0.09), 0);
      }
    },
  },
  notice: {
    far: 160, box: [1.5, 2.2, 0.2],
    make(s) {
      for (const x of [-0.68, 0.68]) s.use("wood", "#5d4632", { dirt: 0.25 }).at(x, -0.05, 0).box(0.1, 2.2, 0.1, 0.01);
      s.use("wood", "#6b5038", { dirt: 0.2 }).at(0, 0.8, 0).box(1.27, 1.05, 0.06, 0.008);
      for (const side of [1, -1]) s.at(0, 2.1, 0.12 * side, 0, 0.42 * side).box(1.6, 0.03, 0.34, 0.006);
      if (!s.near) return;
      const papers = [PALE, "#e8d98a", "#c9dbe6", "#e6b9b0", "#d5e2c4", "#f3f2ee"];
      for (const side of [0, Math.PI]) {
        const f = side ? -1 : 1;
        for (let i = 0; i < 13; i++) {
          const [w, h] = s.chance() > 0.4 ? [0.2, 0.27] : [0.14, 0.2];
          const [x, y, r] = [-0.58 + (i % 5) * 0.23 + s.chance() * 0.04, 0.85 + Math.floor(i / 5) * 0.32 + s.chance() * 0.05, (s.chance() - 0.5) * 0.12];
          const z = 0.032 + i * 0.0004;
          s.use("tinted", papers[Math.floor(s.chance() * 6)]!, { rough: 0.85, dirt: s.chance() * 0.3 }).at(x * f, y, z * f, side, 0, r).sheet(sheet(0, 0, w, h), 0);
          s.use("tinted", "#3b3e42", { rough: 0.8 });
          for (let l = 0; l < 4; l++) s.at((x + 0.02) * f, y, (z + 0.0002) * f, side, 0, r).sheet(sheet(0, h - 0.06 - l * 0.035, w * (0.4 + s.chance() * 0.35), 0.011), 0);
        }
      }
    },
  },
  // White standing blocks about 2 m tall with a small red tab.
  monolith: {
    far: 220, box: [1, 2, 0.28],
    make(s, { t = "", c = "" }) {
      s.use("concrete", "#a9a49a", { dirt: 0.2 }).at(0, -0.1, 0).box(1.25, 0.18, 0.5, 0.02);
      s.use("tinted", "#e6e6e1", { rough: 0.42, dirt: 0.06 }).at(0, 0.08, 0).box(1, 1.92, 0.24, 0.008);
      for (const turn of [0, Math.PI]) {
        const f = turn ? -1 : 1;
        s.use("tinted", RED, { rough: 0.45 }).at(-0.43 * f, 1.84, 0.1212 * f, turn).sheet(sheet(0, 0, 0.09, 0.16), 0);
        if (!s.near) continue;
        s.use("tinted", INK, { rough: 0.5 });
        const lines = wrap(t, 13);
        const size = Math.min(0.085, 1 / Math.max(...lines.map((l) => l.length)));
        lines.forEach((line, i) => s.at(-0.43 * f, 1.66 - i * size * 1.6, 0.1212 * f, turn).text(line, size));
        s.use("tinted", "#6d7276").at(-0.43 * f, 1.62 - lines.length * size * 1.6, 0.1212 * f, turn).text(c.split("-")[0]!, 0.06);
      }
    },
  },
  planter: {
    far: 140, post: 0.58,
    make(s) {
      s.use("concrete", "#a59a88", { dirt: 0.2, wear: 0.1 }).at().lathe([[0.42, -0.02], [0.46, 0.02], [0.56, 0.56], [0.57, 0.62], [0.55, 0.64], [0.49, 0.64], [0.47, 0.6], [0.46, 0.53]], 22);
      s.use("tinted", "#3a2d22", { rough: 0.95 }).at(0, 0.53, 0).lathe([[0.47, 0], [0.25, 0.035], [0, 0.045]], 16);
      if (!s.near) return;
      s.use("tinted", "#8a7350", { rough: 0.9 }).at();
      for (let i = 0; i < 26; i++) {
        const [r, a, h] = [Math.sqrt(s.chance()) * 0.36, s.chance() * TAU, 0.12 + s.chance() * 0.3];
        const [x, z] = [Math.sin(a) * r, Math.cos(a) * r];
        s.tube([[x, 0.54, z], [x * 1.2, 0.54 + h * 0.6, z * 1.2], [x * 1.5 + 0.03, 0.54 + h, z * 1.5]], 0.0035, 3);
      }
    },
  },
  grit: {
    far: 120, box: [0.9, 0.8, 0.65],
    make(s) {
      s.use("tinted", "#c99a10", { rough: 0.55, dirt: 0.25 }).at().box(0.88, 0.6, 0.6, 0.04);
      s.use("tinted", "#d3a51c", { rough: 0.5, dirt: 0.1 }).at(0, 0.62, 0.01, 0, 0.12).box(0.96, 0.12, 0.68, 0.045);
      s.use("tinted", INK).at(0, 0.28, 0.3015).text("SAND", 0.14, "centre", 0.18);
    },
  },
  utility: {
    far: 200, box: [1.6, 1.4, 1.3],
    make(s) {
      s.use("concrete", "#a49e94", { dirt: 0.3 }).at(0, -0.12, 0).box(1.75, 0.2, 1.5, 0.02);
      s.use("tinted", "#33503f", { rough: 0.55, dirt: 0.14 }).at(0, 0.08, 0).box(1.5, 1.2, 1.2, 0.02);
      s.at(0, 1.27, 0.01).box(1.56, 0.06, 1.28, 0.02);
      if (!s.near) return;
      s.use("tinted", "#22362a", { rough: 0.7 }).at(0, 0.13, 0.6012).sheet(sheet(-0.004, 0, 0.008, 1.1), 0);
      for (let i = 0; i < 8; i++) s.at(0.36, 0.3 + i * 0.045, 0.601, 0, 0.5).box(0.5, 0.004, 0.03, 0.001);
      s.use("tinted", STEEL, { rough: 0.4, metal: 0.7 }).at(0.07, 0.72, 0.62).box(0.03, 0.16, 0.03, 0.006);
      s.use("tinted", "#d9a400").at(-0.4, 0.86, 0.6015).sheet([[-0.13, 0], [0.13, 0], [0, 0.23]], 0);
      s.use("tinted", INK).at(-0.4, 0.885, 0.603).sheet([[-0.02, 0.12], [0.03, 0.13], [0.005, 0.075], [0.03, 0.075], [-0.015, 0], [0, 0.055], [-0.03, 0.055]], 0);
    },
  },
  hydrant: {
    far: 130, post: 0.2,
    make(s) {
      const red = "#9c2118";
      s.use("tinted", red, { rough: 0.5, dirt: 0.12 }).at();
      s.lathe([[0.16, -0.02], [0.16, 0.03], [0.115, 0.045], [0.105, 0.42], [0.135, 0.44], [0.135, 0.475], [0.12, 0.49], [0.115, 0.56], [0.08, 0.64], [0.035, 0.675], [0.035, 0.72], [0, 0.725]], 16);
      for (const [turn, r, l] of [[0, 0.062, 0.2], [Math.PI / 2, 0.045, 0.19], [-Math.PI / 2, 0.045, 0.19]] as const) {
        s.at(0, 0.36, 0, turn, Math.PI / 2).lathe([[r * 0.8, 0.08], [r * 0.8, l - 0.05], [r * 1.15, l - 0.045], [r * 1.15, l], [r * 0.4, l + 0.01], [r * 0.35, l + 0.035], [0, l + 0.035]], 10);
      }
      if (!s.near) return;
      s.use("tinted", STEEL, { rough: 0.5, metal: 0.6, dirt: 0.2 });
      for (let i = 0; i < 6; i++) s.at(Math.sin((i / 6) * TAU) * 0.138, 0.03, Math.cos((i / 6) * TAU) * 0.138).lathe([[0.012, 0], [0.012, 0.02], [0, 0.02]], 6);
    },
  },
  busstop: {
    far: 220, post: 0.06,
    make(s, { t = "" }) {
      s.use("tinted", GALVANISED, { rough: 0.45, metal: 0.6, dirt: 0.08 }).at().lathe([[0.03, -0.05], [0.03, 2.95], [0, 2.95]], 10);
      s.use("tinted", PALE, { rough: 0.45 }).at(0.24, 2.3, 0).sheet(sheet(-0.2, 0, 0.4, 0.62), 0.004);
      s.use("tinted", "#1b3f78").at(0.24, 2.6, 0.002).sheet(sheet(-0.2, 0, 0.4, 0.32), 0);
      s.use("tinted", PALE).at(0.24, 2.7, 0.004).text("BUS", 0.12, "centre");
      s.use("tinted", INK).at(0.24, 2.4, 0.004).text(t.slice(0, 5), 0.07, "centre");
    },
  },
  shelter: {
    far: 220, box: [3, 2.3, 0.2],
    make(s) {
      const frame = "#3a3d40";
      for (const [x, z] of [[-1.45, 0], [1.45, 0], [-1.45, 1.05], [1.45, 1.05], [0, 0]] as const) iron(s, frame).at(x, -0.03, z).box(0.07, 2.3, 0.07, 0.008);
      iron(s, frame).at(0, 2.27, 0.55, 0, 0.03).box(3.2, 0.09, 1.6, 0.02);
      for (const y of [0.18, 2.1]) {
        s.at(0, y, 0).box(2.86, 0.05, 0.05, 0.006);
        for (const x of [-1.45, 1.45]) s.at(x, y, 0.525).box(0.05, 0.05, 1, 0.006);
      }
      s.use("glass", "#26323a").at(0, 0.23, 0).box(2.86, 1.87, 0.012, 0);
      for (const x of [-1.45, 1.45]) s.at(x, 0.23, 0.525).box(0.012, 1.87, 1, 0);
      wood(s).at(0, 0.44, 0.24).box(2.2, 0.045, 0.34, 0.008);
      for (const x of [-0.9, 0.9]) iron(s, frame).at(x, 0, 0.24).box(0.05, 0.44, 0.26, 0.006);
    },
  },
  flagpole: {
    far: 400, post: 0.09,
    make(s, { c = "red" }) {
      s.use("concrete", "#aaa49a", { dirt: 0.2 }).at(0, -0.1, 0).lathe([[0.4, 0], [0.4, 0.2], [0.37, 0.22], [0, 0.22]], 18);
      s.use("tinted", "#d5d7d8", { rough: 0.3, metal: 0.5 }).at().lathe([[0.08, 0.1], [0.07, 3], [0.04, 9.4], [0.07, 9.44], [0.075, 9.5], [0.04, 9.56], [0, 9.57]], 12);
      // Cloth hanging in folds: bars of colour following a wave.
      const bars: [number, number, string][] = c === "blue" ? [[0, 1, "#1c4a8c"]] : [[0, 0.25, RED], [0.25, 0.75, "#ece9e4"], [0.75, 1, RED]];
      const p = (w: number, y: number) => [0.06 + w * 1.7, y - w * w * 0.28, Math.sin(w * 9) * 0.09 * w] as const;
      for (const [from, to, hex] of bars) {
        s.use("tinted", hex, { rough: 0.85 });
        const steps = Math.round((to - from) * 16);
        for (let i = 0; i < steps; i++) {
          const [u, v] = [from + ((to - from) * i) / steps, from + ((to - from) * (i + 1)) / steps];
          const q = [p(u, 8.3), p(v, 8.3), p(v, 9.3), p(u, 9.3)];
          s.face(q).face([...q].reverse());
        }
      }
    },
  },
  postbox: {
    far: 130, box: [0.55, 1.2, 0.5],
    make(s) {
      s.use("tinted", RED, { rough: 0.45, dirt: 0.1 });
      for (const [x, z] of [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]] as const) s.at(x, 0, z).box(0.05, 0.16, 0.05, 0.006);
      s.at(0, 0.15, 0).box(0.52, 0.92, 0.46, 0.02);
      s.at(0, 1.03, -0.02, 0, 0.15).box(0.52, 0.14, 0.42, 0.05);
      s.use("tinted", PALE).at(0, 0.8, 0.232).text("MAIL", 0.09, "centre");
    },
  },
  phone: {
    far: 200, post: 0.14,
    make(s) {
      foot(s, 0.1, "#22262a");
      s.use("tinted", "#1d3f78", { rough: 0.4, dirt: 0.05 }).at(0, 0.05, 0).box(0.24, 2.5, 0.2, 0.02);
      s.use("lamp", "#9ebcff").at(0, 2.55, 0).lathe([[0.08, 0], [0.08, 0.13], [0.05, 0.17], [0, 0.18]], 12);
      s.use("tinted", STEEL, { rough: 0.35, metal: 0.7 }).at(0, 1.1, 0.101).box(0.17, 0.32, 0.012, 0.004);
      s.use("tinted", RED).at(0, 1.18, 0.115, 0, Math.PI / 2).lathe([[0.028, 0], [0.026, 0.012], [0, 0.014]], 12);
      s.use("tinted", PALE).at(0, 1.75, 0.102).text("HELP", 0.07, "centre");
    },
  },
  cone: {
    far: 90, box: [0.3, 0.7, 0.3], push: 3,
    make(s) {
      s.use("tinted", "#1c1c1d", { rough: 0.9, dirt: 0.3 }).at().box(0.36, 0.035, 0.36, 0.012);
      const orange = () => s.use("tinted", "#d2470f", { rough: 0.6, dirt: 0.15 }).at(0, 0.035, 0);
      orange().lathe([[0.13, 0], [0.095, 0.24]], 16);
      s.use("tinted", "#e8e8e4", { rough: 0.4, dirt: 0.12 }).lathe([[0.095, 0.24], [0.073, 0.38]], 16);
      orange().lathe([[0.073, 0.38], [0.03, 0.66], [0.022, 0.665], [0.022, 0.6]], 16);
    },
  },
  barricade: {
    far: 120, box: [1.8, 1, 0.5],
    make(s) {
      s.use("tinted", GALVANISED, { rough: 0.5, metal: 0.5, dirt: 0.2 });
      for (const x of [-0.8, 0.8]) for (const side of [1, -1]) s.at(x, 0, 0.19 * side, 0, -0.2 * side).box(0.04, 1, 0.04, 0.004);
      for (const y of [0.45, 0.76]) {
        for (let i = 0; i < 8; i++) {
          s.use("tinted", i % 2 ? "#e8e6df" : "#cf4a10", { rough: 0.45, dirt: 0.15 });
          s.at(0, y, 0.135 - (y - 0.45) * 0.2).sheet(sheet(-0.92 + i * 0.23, 0, 0.23, 0.2), 0.02);
        }
      }
    },
  },
  hoarding: {
    far: 160, box: [3, 1.9, 0.1],
    make(s) {
      s.use("tinted", GALVANISED, { rough: 0.45, metal: 0.6, dirt: 0.1 }).at();
      s.tube([[-1.48, 0.12, 0], [-1.48, 1.85, 0], [1.48, 1.85, 0], [1.48, 0.12, 0]], 0.021, 6, true);
      s.tube([[0, 0.12, 0], [0, 1.85, 0]], 0.015, 5);
      s.use("fence", "#9aa0a4");
      const mesh = sheet(-1.47, 0.13, 2.94, 1.71);
      s.at(0, 0, 0.002).sheet(mesh, 0).at(0, 0, -0.002, Math.PI).sheet(mesh, 0);
      s.use("concrete", "#99938a", { dirt: 0.3 }).at(-1.5, 0, 0).box(0.24, 0.14, 0.62, 0.02);
    },
  },
  lamp_path: {
    far: 420, post: 0.1, light: { colour: [14, 9.5, 5], out: 0 },
    make(s, { n = 4.5, c }) {
      foot(s, 0.062, BLACK);
      iron(s).at().lathe([[0.062, 0.12], [0.056, n * 0.5], [0.046, n - 0.32], [0.052, n - 0.3], [0.052, n - 0.27]], 12);
      // Upturned cone under a flat round cap, light between them.
      s.lathe([[0.05, n - 0.28], [0.075, n - 0.25], [0.2, n - 0.04], [0.205, n - 0.025], [0.19, n - 0.02]], 18);
      s.use("lamp", "#ffe2b8").lathe([[0.17, n - 0.03], [0.175, n + 0.035]], 18);
      iron(s).lathe([[0.15, n + 0.036], [0.31, n + 0.036], [0.315, n + 0.045], [0.31, n + 0.07], [0.12, n + 0.1], [0, n + 0.105]], 22);
      if (s.near) s.at(0, 0.45, 0.058).box(0.05, 0.16, 0.012, 0.004);
      if (c?.startsWith("#")) {
        // Two plain banners on short arms.
        for (const side of [-1, 1]) {
          iron(s).at().tube([[side * 0.04, n - 0.55, 0], [side * 0.62, n - 0.55, 0]], 0.011, 5).tube([[side * 0.04, n - 1.62, 0], [side * 0.62, n - 1.62, 0]], 0.011, 5);
          s.use("tinted", c, { rough: 0.85, dirt: 0.06 }).at(side * 0.35, n - 1.61, 0.012).sheet([[-0.24, 0], [0.24, 0], [0.24, 1.05], [-0.24, 1.05]], 0.003);
        }
      }
    },
  },
  lamp_davit: {
    far: 600, post: 0.14, light: { colour: [50, 42, 32], out: 2.48 },
    make(s, { n = 9, c }) {
      const hex = c === "green" ? "#2c4a3a" : POLE;
      const finish = { rough: 0.5, metal: 0.45, dirt: 0.08 };
      foot(s, 0.11, hex);
      s.use("tinted", hex, finish).at().lathe([[0.11, 0.1], [0.095, n * 0.4], [0.07, n - 1.1]], 12);
      s.tube([[0, n - 1.15, 0], [0, n - 0.6, 0.08], [0, n - 0.22, 0.42], [0, n - 0.04, 1], [0, n + 0.03, 1.7], [0, n + 0.05, 2.2]], 0.045, 7);
      s.use("tinted", "#7c8084", { rough: 0.5, metal: 0.4 }).at(0, n, 2.45, 0, 0.03).box(0.26, 0.1, 0.68, 0.035);
      s.use("lamp", "#ffe9cf").at(0, n - 0.012, 2.48, 0, 0.03).box(0.19, 0.02, 0.42, 0.004);
      if (s.near) s.use("tinted", hex, finish).at(0, 0.5, 0.1).box(0.09, 0.26, 0.02, 0.006);
    },
  },
  lamp_straight: {
    far: 500, post: 0.12, light: { colour: [32, 26, 19], out: 0.3 },
    make(s, { n = 6 }) {
      foot(s, 0.085, "#22262a");
      iron(s, "#22262a").at().lathe([[0.085, 0.1], [0.06, n - 0.05], [0, n]], 12);
      s.at(0, n - 0.1, 0.27).box(0.34, 0.07, 0.62, 0.02);
      s.use("lamp", "#ffe9cf").at(0, n - 0.115, 0.3).box(0.26, 0.02, 0.46, 0.004);
    },
  },
};

function wrap(text: string, most: number): string[] {
  const lines = [""];
  for (const word of text.split(" ")) {
    const line = lines.at(-1)!;
    if (line && line.length + word.length + 1 > most) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines.slice(0, 3);
}
