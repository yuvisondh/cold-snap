import { disc, type Kind } from "./furniture";
import type { Shape } from "./shape";

const PALE = "#eeeeea";
const INK = "#121314";
const RED = "#a3141d";
const GREEN = "#1d6b3c";
const GALVANISED = "#a4a8a8";
const DARK = "#0b0c0d";

type Outline = [number, number][];
/** Draws on a blade: `layer` counts sheets towards the viewer, y is measured from the blade's middle. */
type Face = (layer: number, y?: number, roll?: number) => Shape;

const plate = (w: number, h: number, inset = 0): Outline => {
  const [x, y, r] = [w / 2 - inset, h / 2 - inset, 0.03];
  return [[-x + r, -y], [x - r, -y], [x, -y + r], [x, y - r], [x - r, y], [-x + r, y], [-x, y - r], [-x, -y + r]];
};

function framed(s: Shape, on: Face, w: number, h: number, fill: string, line: string): void {
  s.use("tinted", fill, { rough: 0.45, dirt: 0.05 });
  on(0).sheet(plate(w, h), 0.003);
  s.use("tinted", line, { rough: 0.45 });
  on(1).sheet(plate(w, h, 0.012), 0);
  s.use("tinted", fill, { rough: 0.45, dirt: 0.05 });
  on(2).sheet(plate(w, h, 0.024), 0);
}

/** Half height, and how to draw it. Plain Canadian road signs from their public descriptions. */
const BLADES: Record<string, { half: number; draw: (s: Shape, on: Face, words: string) => void }> = {
  stop: {
    half: 0.4,
    draw(s, on) {
      s.use("tinted", PALE, { rough: 0.45 });
      on(0).sheet(disc(0.41), 0.003);
      s.use("tinted", "#b01620", { rough: 0.45, dirt: 0.05 });
      on(1).sheet(disc(0.385), 0);
      s.use("tinted", PALE, { rough: 0.4 });
      on(2, -0.125).text("STOP", 0.25, "centre", 0.17);
    },
  },
  yield: {
    half: 0.38,
    draw(s, on) {
      const triangle = (r: number): Outline => [[0, -r * 1.1], [r, r * 0.62], [-r, r * 0.62]];
      s.use("tinted", "#b01620", { rough: 0.45 });
      on(0).sheet(triangle(0.42), 0.003);
      s.use("tinted", PALE, { rough: 0.45 });
      on(1).sheet(triangle(0.25), 0);
    },
  },
  speed: {
    half: 0.3,
    draw(s, on) {
      framed(s, on, 0.45, 0.6, PALE, INK);
      s.use("tinted", INK);
      on(3, 0.15).text("MAXIMUM", 0.052, "centre");
      on(3, -0.18).text("40", 0.26, "centre", 0.17);
    },
  },
  walk: {
    half: 0.3,
    draw(s, on) {
      framed(s, on, 0.6, 0.6, PALE, INK);
      s.use("tinted", INK);
      on(3).sheet(disc(0.045, 10).map(([x, y]) => [x, y + 0.19]), 0);
      on(3).sheet([[-0.05, 0.13], [0.05, 0.13], [0.045, -0.03], [0.12, -0.24], [0.06, -0.24], [0, -0.07], [-0.08, -0.24], [-0.14, -0.23], [-0.045, 0]], 0);
      on(3).sheet([[0.045, 0.12], [0.14, 0], [0.11, -0.02], [0.03, 0.07]], 0);
      on(3).sheet([[-0.045, 0.12], [-0.13, 0.02], [-0.1, -0.01], [-0.03, 0.06]], 0);
    },
  },
  warning: {
    half: 0.43,
    draw(s, on) {
      s.use("tinted", INK, { rough: 0.45 });
      on(0).sheet(disc(0.43, 4, 0), 0.003);
      s.use("tinted", "#d9a400", { rough: 0.45 });
      on(1).sheet(disc(0.405, 4, 0), 0);
      s.use("tinted", INK);
      on(2).sheet([[-0.04, -0.2], [0.04, -0.2], [0.04, 0.05], [0.12, 0.05], [0, 0.22], [-0.12, 0.05], [-0.04, 0.05]], 0);
    },
  },
  rule: {
    half: 0.3,
    draw(s, on) {
      framed(s, on, 0.45, 0.6, PALE, INK);
      s.use("tinted", INK);
      on(3).sheet([[-0.03, -0.22], [0.03, -0.22], [0.03, 0.06], [0.1, 0.06], [0, 0.22], [-0.1, 0.06], [-0.03, 0.06]], 0);
    },
  },
  bike: {
    half: 0.225,
    draw(s, on) {
      framed(s, on, 0.45, 0.45, GREEN, PALE);
      s.use("tinted", PALE);
      on(3, -0.05).text("BIKE", 0.1, "centre");
    },
  },
  parking: {
    half: 0.225,
    draw(s, on) {
      framed(s, on, 0.3, 0.45, PALE, GREEN);
      s.use("tinted", GREEN);
      on(3).text("P", 0.16, "centre");
      on(3, -0.13).text("2 HR", 0.055, "centre");
    },
  },
  noparking: {
    half: 0.225,
    draw(s, on) {
      framed(s, on, 0.3, 0.45, PALE, RED);
      s.use("tinted", INK);
      on(3, -0.015).text("P", 0.13, "centre");
      s.use("tinted", RED);
      for (let i = 0; i < 20; i++) {
        const [a, b] = [i, i + 1].map((k) => (k / 20) * Math.PI * 2) as [number, number];
        on(4, 0.05).sheet([[Math.sin(a) * 0.092, Math.cos(a) * 0.092], [Math.sin(b) * 0.092, Math.cos(b) * 0.092], [Math.sin(b) * 0.115, Math.cos(b) * 0.115], [Math.sin(a) * 0.115, Math.cos(a) * 0.115]], 0);
      }
      on(5, 0.05, -0.75).sheet([[-0.1, -0.011], [0.1, -0.011], [0.1, 0.011], [-0.1, 0.011]], 0);
    },
  },
  name: {
    half: 0.1,
    draw(s, on, words) {
      const wide = Math.max(0.62, words.length * 0.09 + 0.12);
      s.use("tinted", "#1b3557", { rough: 0.45 });
      on(0).sheet([[-wide / 2, -0.1], [wide / 2, -0.1], [wide / 2, 0.1], [-wide / 2, 0.1]], 0.004);
      s.use("tinted", PALE);
      on(1, -0.05).text(words, 0.1, "centre");
    },
  },
};

export const SIGN_KINDS: Record<string, Kind> = {
  /** `t` lists the blades from the top down as "kind:turn:words", joined by "|"; `turn` is in radians from the post. */
  sign: {
    far: 170, post: 0.05,
    make(s, { t = "" }) {
      s.use("tinted", GALVANISED, { rough: 0.45, metal: 0.6, dirt: 0.12 }).at().lathe([[0.03, -0.05], [0.03, 2.98], [0, 2.985]], 8);
      let top = 2.96;
      for (const [kind = "", turn = "0", words = ""] of t.split("|").map((v) => v.split(":"))) {
        const blade = BLADES[kind];
        if (!blade) continue;
        const [middle, angle] = [top - blade.half, Number(turn)];
        blade.draw(s, (layer, y = 0, roll = 0) => {
          const z = 0.036 + layer * 0.0012;
          return s.at(Math.sin(angle) * z, middle + y, Math.cos(angle) * z, angle, 0, roll);
        }, words);
        top = middle - blade.half - 0.03;
      }
    },
  },
  signal: {
    far: 350, post: 0.13,
    make(s, { n = 6, c = "green" }) {
      const pole = (hex = "#2c2e30") => s.use("tinted", hex, { rough: 0.46, metal: 0.35, dirt: 0.08 });
      s.use("concrete", "#a8a299", { dirt: 0.25 }).at(0, -0.12, 0).lathe([[0.3, 0], [0.3, 0.13], [0.28, 0.15], [0, 0.15]], 14);
      pole().at().lathe([[0.17, 0.03], [0.17, 0.05], [0.1, 0.08], [0.1, 0.12], [0.075, 5.9], [0, 5.92]], 12);
      s.tube([[0, 5.6, 0], [-1.6, 5.75, 0], [-n, 5.85, 0]], 0.055, 7);
      const head = (x: number, y: number, z: number) => {
        pole("#c79a12").at(x, y, z).box(0.34, 1.02, 0.18, 0.03);
        s.use("tinted", DARK, { rough: 0.8 }).at(x, y - 0.1, z - 0.06).box(0.56, 1.22, 0.02, 0.004);
        const on = c === "green" ? 2 : 0;
        [["#4d0f0d", "#e0261c"], ["#5a4208", "#5a4208"], ["#0c3d28", "#12b36b"]].forEach((pair, i) => {
          const cy = y + 0.83 - i * 0.31;
          // Only the lamp that is on uses the glowing material.
          s.use(i === on ? "lamp" : "tinted", pair[i === on ? 1 : 0]!, { rough: 0.3 }).at(x, cy, z + 0.092).sheet(disc(0.105, 16), 0);
          if (s.near) s.use("tinted", DARK, { rough: 0.7 }).at(x, cy + 0.09, z + 0.18, 0, 0.12).box(0.25, 0.012, 0.2, 0.003);
        });
      };
      head(-n + 0.3, 5.15, 0.05);
      if (n > 5) head(-n + 3.3, 5.05, 0.05);
      head(0.05, 2.9, 0.18);
      pole("#c79a12").at(0.1, 1.02, 0.09).box(0.13, 0.2, 0.09, 0.012);
    },
  },
  /** Drain grate, let into the gutter. */
  grate: {
    far: 45, flat: true,
    make(s) {
      s.use("tinted", "#2b2a29", { rough: 0.6, metal: 0.5, dirt: 0.35 }).at(0, -0.025, 0).box(0.66, 0.036, 0.42, 0.006);
      s.use("tinted", "#050505", { rough: 1 });
      for (let i = 0; i < 9; i++) s.at(-0.26 + i * 0.065, 0.0118, 0, 0, -Math.PI / 2).sheet([[-0.014, -0.165], [0.014, -0.165], [0.014, 0.165], [-0.014, 0.165]], 0);
    },
  },
  manhole: {
    far: 70, flat: true,
    make(s) {
      s.use("tinted", "#3b3835", { rough: 0.6, metal: 0.4, dirt: 0.3 }).at(0, -0.026, 0).lathe([[0.42, 0], [0.42, 0.034], [0.385, 0.036], [0.383, 0.028], [0.36, 0.028], [0.355, 0.034], [0, 0.034]], 26);
      if (!s.near) return;
      s.use("tinted", "#4a4642", { rough: 0.5, metal: 0.5, dirt: 0.2 });
      for (let i = 0; i < 9; i++) s.at(0, 0.0075, -0.28 + i * 0.07).box(Math.sqrt(0.33 ** 2 - (-0.28 + i * 0.07) ** 2) * 2, 0.004, 0.022, 0.001);
    },
  },
  /** Yellow plate with bumps at the foot of a curb ramp. */
  tactile: {
    far: 70, flat: true,
    make(s) {
      s.use("tinted", "#b98a17", { rough: 0.7, dirt: 0.3 }).at(0, -0.016, 0).box(1.2, 0.028, 0.6, 0.004);
      if (!s.near) return;
      for (let i = 0; i < 19; i++) for (let j = 0; j < 9; j++) s.at(-0.565 + i * 0.0628, 0.0118, -0.25 + j * 0.0625).lathe([[0.014, 0], [0.009, 0.005], [0, 0.005]], 5);
    },
  },
};
