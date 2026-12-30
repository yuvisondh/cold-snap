import type { Shape } from "./shape";

/** One placed thing. `h` is the compass direction it faces. */
export interface Thing {
  k: string;
  x: number;
  z: number;
  h: number;
  /** Height in metres (lamps), or how far a traffic light's arm reaches. */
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


export const KINDS: Record<string, Kind> = {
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
  // White standing blocks about 2 m tall with a small red tab.
  monolith: {
    far: 220, box: [1, 2, 0.28],
    make(s, { t = "", c = "" }) {
      // Deep enough that no corner hangs in the air where the ground falls away.
      s.use("concrete", "#a9a49a", { dirt: 0.2 }).at(0, -0.5, 0).box(1.25, 0.58, 0.5, 0.02);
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
  lamp_path: {
    far: 420, post: 0.1, light: { colour: [14, 9.5, 5], out: 0 },
    make(s, { n = 4.5 }) {
      foot(s, 0.062, BLACK);
      iron(s).at().lathe([[0.062, 0.12], [0.056, n * 0.5], [0.046, n - 0.32], [0.052, n - 0.3], [0.052, n - 0.27]], 12);
      // Upturned cone under a flat round cap, light between them.
      s.lathe([[0.05, n - 0.28], [0.075, n - 0.25], [0.2, n - 0.04], [0.205, n - 0.025], [0.19, n - 0.02]], 18);
      s.use("lamp", "#ffe2b8").lathe([[0.17, n - 0.03], [0.175, n + 0.035]], 18);
      iron(s).lathe([[0.15, n + 0.036], [0.31, n + 0.036], [0.315, n + 0.045], [0.31, n + 0.07], [0.12, n + 0.1], [0, n + 0.105]], 22);
      if (s.near) s.at(0, 0.45, 0.058).box(0.05, 0.16, 0.012, 0.004);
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
  return lines;
}
