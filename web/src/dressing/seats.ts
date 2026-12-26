import type { Shape } from "../streets/shape";
import { board, brushed, cast, iron, rect, row, TAU, type Kind, type P3, type Seat, type Shade, type Thing } from "./parts";
import { cap, roundCap } from "./snow";

/** A leg or arm bent from flat steel bar, `wide` across, following points in the plane of y and z. */
function flatBar(s: Shape, x: number, path: [number, number][], wide: number, thick: number): void {
  const half = thick / 2;
  path.slice(1).forEach(([z, y], i) => {
    const [z0, y0] = path[i]!;
    const long = Math.hypot(z - z0, y - y0);
    s.at(x, y0, z0, 0, Math.atan2(z - z0, y - y0)).box(wide, long + half, thick, 0.003);
  });
}

/** The usual park bench: two cast legs, thick slats, with or without a back. */
function park(s: Shape, back: boolean, shade: Shade): void {
  const ends = s.near ? [-0.66, 0, 0.66] : [-0.66, 0.66];
  for (const x of ends) {
    if (x === 0 && !back) continue;
    iron(s, "#1f2123", { rough: 0.55, metal: 0.4, dirt: 0.12 });
    flatBar(s, x, [[0.21, -0.12], [0.17, 0.2], [0.2, 0.4]], 0.055, 0.02);
    flatBar(s, x, back ? [[-0.25, -0.12], [-0.17, 0.2], [-0.2, 0.42], [-0.31, 0.86]] : [[-0.21, -0.12], [-0.17, 0.2], [-0.2, 0.4]], 0.055, 0.02);
    s.at(x, 0.385, 0).box(0.055, 0.022, 0.44, 0.003);
    if (s.near) for (const z of back ? [0.2, -0.24] : [0.2, -0.2]) s.at(x, -0.02, z).box(0.09, 0.028, 0.1, 0.004);
    if (s.near && back && x !== 0) {
      flatBar(s, x, [[0.2, 0.4], [0.21, 0.6], [0.14, 0.635], [-0.24, 0.63]], 0.05, 0.016);
    }
  }
  const slats = s.near ? 4 : 1;
  for (let i = 0; i < slats; i++) {
    const wide = s.near ? 0.098 : 0.42;
    board(s, shade, (s.chance() - 0.5) * 0.008, 0.407, slats > 1 ? -0.162 + i * 0.108 : 0, 1.8, 0.045, wide, 0, 0, 0.008);
  }
  if (back) {
    const rows = s.near ? 3 : 1;
    for (let i = 0; i < rows; i++) board(s, shade, 0, 0.53 + i * 0.118, -0.212 - i * 0.029, 1.8, s.near ? 0.096 : 0.33, 0.036, 0, -0.244, 0.008);
  }
  if (s.near) {
    brushed(s, { rough: 0.45 });
    for (const x of ends) for (let i = 0; i < slats; i++) if (x || back) s.at(x, 0.4515, -0.162 + i * 0.108).lathe([[0.0085, 0], [0.007, 0.0025], [0, 0.003]], 6);
  }
  cap(s, 0, 0.452, 0, 1.78, 0.42);
  if (back) cap(s, 0, 0.86, -0.3, 1.78, 0.05, 0, 0.45);
}

/** Boards along x, on edge when the deck is `layers` boards deep, so that its ends look like a comb. */
function deck(s: Shape, shade: Shade, y: number, w: number, d: number, plank: number, layers: number, x = 0): void {
  if (!s.near) {
    board(s, shade, x, y - layers * 0.034, 0, w, layers * 0.034 + 0.004, d);
    return;
  }
  const count = Math.max(Math.round(d / plank), 2);
  const step = d / count;
  const deep = (layers - 1) * 0.037;
  for (let i = 0; i < count; i++) {
    const z = (i - (count - 1) / 2) * step;
    const outer = layers > 1 && (i === 0 || i === count - 1);
    // Long boards are cut in two, never twice at the same place.
    const cut = w > 3 && !outer ? (0.3 + 0.4 * s.chance()) * w : 0;
    const parts = cut ? [[-w / 2, -w / 2 + cut - 0.002], [-w / 2 + cut + 0.002, w / 2]] : [[-w / 2, w / 2]];
    // The two sides show the layers, everything between them is one board deep.
    for (const [a, b] of parts as [number, number][]) {
      for (let l = 0; l < (outer ? layers : 1); l++) {
        const low = outer ? l * 0.037 : deep;
        board(s, shade, x + (a + b) / 2 + (s.chance() - 0.5) * 0.004, y - 0.03 - low + (s.chance() - 0.5) * 0.002, z, b - a, outer ? 0.034 : 0.034 + deep, step - 0.007, 0, 0, 0.004);
      }
    }
  }
}

/** Swann Mall: a cast block with a drop in its top, filled by a pack of boards. */
function blockBench(s: Shape, n: number, w: number): void {
  const end = 0.27;
  const top = n - end * 2;
  cast(s, n, 0.44, w, 0.035, "#b9b3a7", -0.1);
  cast(s, n, 0.1, w, 0, "#bdb7ab", 0.335);
  deck(s, "warm", 0.485, top, w + 0.045, 0.085, 3);
  if (s.near) {
    // Joints between the pours and holes of the form ties.
    s.use("concrete", "#6e695f", { dirt: 0.6 });
    const thirds = Math.max(Math.round(n / 1.05), 2);
    for (const side of [1, -1]) {
      for (let i = 1; i < thirds; i++) s.at(-n / 2 + (n * i) / thirds, 0, side * (w / 2 + 0.022), side > 0 ? 0 : Math.PI, -0.079 * side * side).sheet(rect(-0.004, 0, 0.008, 0.33), 0);
      for (let i = 0; i < thirds * 2; i++) s.at(-n / 2 + (n * (i + 0.5)) / thirds / 2, 0.17, side * (w / 2 + 0.024), side > 0 ? 0 : Math.PI, Math.PI / 2 - 0.079).lathe([[0.011, 0], [0, 0.0006]], 8);
    }
  }
  cap(s, 0, 0.487, 0, top, w + 0.03);
  for (const e of [-1, 1]) cap(s, e * (n / 2 - end / 2), 0.436, 0, end, w, 0, 0.9);
}

/** The commons court: wide boards on a low cast base that stands back. */
function platform(s: Shape, n: number, w: number): void {
  cast(s, n - 0.42, 0.44, w - 0.36, 0.06, "#b3ada1", -0.1);
  deck(s, "warm", 0.46, n, w, 0.078, 3);
  if (s.near) {
    s.use("concrete", "#6e695f", { dirt: 0.6 });
    for (const side of [1, -1]) for (let i = 1; i < 3; i++) s.at(-n / 2 + 0.21 + ((n - 0.42) * i) / 3, 0, side * (w / 2 - 0.13), side > 0 ? 0 : Math.PI, -0.12).sheet(rect(-0.004, 0, 0.008, 0.33), 0);
  }
  cap(s, 0, 0.465, 0, n - 0.02, w - 0.02);
}

/** The quad: three thick beams on white cast feet, some with a back. */
function quadBench(s: Shape, back: boolean): void {
  for (const x of [-0.68, 0.68]) cast(s, 0.26, 0.48, 0.46, 0.02, "#d3cfc5", -0.1, x);
  const many = s.near ? 3 : 1;
  for (let i = 0; i < many; i++) board(s, "warm", (s.chance() - 0.5) * 0.01, 0.38, many > 1 ? (i - 1) * 0.168 : 0, 2, 0.09, many > 1 ? 0.158 : 0.5, 0, 0, 0.012);
  cap(s, 0, 0.472, 0, 1.98, 0.48);
  if (!back) return;
  brushed(s);
  for (const x of [-0.68, 0.68]) s.at(x, 0.4, -0.25, 0, -0.16).box(0.06, 0.46, 0.014, 0.003);
  for (let i = 0; i < (s.near ? 2 : 1); i++) board(s, "warm", 0, 0.56 + i * 0.16, -0.255 - i * 0.026, 2, s.near ? 0.14 : 0.3, 0.05, 0, -0.16, 0.01);
}

/** By the pool: one row of slender boards on two black frames. */
function deckBench(s: Shape): void {
  for (const x of [-0.6, 0.6]) {
    iron(s).at(x, -0.05, 0).box(0.06, 0.48, 0.012, 0.002);
    s.at(x, -0.05, 0.15).box(0.06, 0.48, 0.012, 0.002).at(x, -0.05, -0.15).box(0.06, 0.48, 0.012, 0.002);
    s.at(x, 0.42, 0).box(0.06, 0.012, 0.36, 0.002);
  }
  deck(s, "grey", 0.47, 1.8, 0.4, 0.1, 1);
  cap(s, 0, 0.475, 0, 1.78, 0.38);
}

function picnic(s: Shape, shade: Shade): void {
  const many = s.near ? 6 : 1;
  for (let i = 0; i < many; i++) board(s, shade, (s.chance() - 0.5) * 0.01, 0.725, many > 1 ? -0.345 + i * 0.138 : 0, 1.85, 0.042, many > 1 ? 0.13 : 0.82, 0, 0, 0.008);
  for (const z of [-0.7, 0.7]) {
    if (s.near) for (const d of [-0.07, 0.07]) board(s, shade, 0, 0.425, z + d, 1.85, 0.042, 0.132, 0, 0, 0.008);
    else board(s, shade, 0, 0.425, z, 1.85, 0.042, 0.27);
    cap(s, 0, 0.47, z, 1.83, 0.26);
  }
  for (const x of [-0.62, 0.62]) {
    iron(s, "#2a2d2f").at().tube([[x, -0.08, -0.64], [x, 0.7, -0.2], [x, 0.71, 0.2], [x, -0.08, 0.64]], 0.028, 8);
    s.tube([[x, 0.405, -0.8], [x, 0.405, 0.8]], 0.026, 8);
  }
  if (s.near) s.tube([[-0.62, 0.4, 0], [0, 0.69, 0], [0.62, 0.4, 0]], 0.016, 6);
  cap(s, 0, 0.768, 0, 1.83, 0.8);
}

/** Black wire-mesh cafe chair, facing +z, at x, z. */
function chair(s: Shape, x: number, z: number, turn: number, hex: string): void {
  const [c, q] = [Math.cos(turn), Math.sin(turn)];
  const p = (a: number, y: number, b: number): P3 => [x + a * c + b * q, y, z - a * q + b * c];
  iron(s, hex, { rough: 0.5, metal: 0.25 }).at();
  for (const e of [-0.21, 0.21]) {
    s.tube([p(e, -0.02, 0.22), p(e, 0.44, 0.19), p(e, 0.45, -0.18), p(e, -0.02, -0.25)], 0.011, 6);
    s.tube([p(e, 0.45, -0.18), p(e * 0.98, 0.7, -0.24), p(e * 0.8, 0.84, -0.27)], 0.011, 6);
  }
  s.tube([p(-0.17, 0.84, -0.27), p(0, 0.86, -0.28), p(0.17, 0.84, -0.27)], 0.011, 6);
  s.at(x, 0.452, z, turn).box(0.42, 0.014, 0.4, 0.005);
  s.at(x - 0.235 * q, 0.62, z - 0.235 * c, turn, -0.2).box(0.4, 0.17, 0.01, 0.004);
  cap(s, x, 0.467, z, 0.4, 0.38, turn, 0.9);
}

/** Round steel table with chairs. */
function cafe(s: Shape, { n = 3 }: Thing): void {
  iron(s, "#2a2c2e").at().lathe([[0.26, -0.02], [0.26, 0.012], [0.05, 0.035], [0.032, 0.06], [0.032, 0.7], [0.1, 0.715]], 18);
  iron(s, "#34373a", { rough: 0.38, dirt: 0.12 }).at(0, 0.715, 0).lathe([[0.4, 0], [0.42, 0.006], [0.42, 0.02], [0.4, 0.026], [0, 0.026]], 26);
  roundCap(s, 0, 0.742, 0, 0.41);
  for (let i = 0; i < n; i++) {
    const [x, z, a] = cafeSeat(i, n);
    chair(s, x, z, a + (s.chance() - 0.5) * 0.4, "#1e2022");
  }
}

/** Where chair i of n stands at a table, and the way it faces. */
function cafeSeat(i: number, n: number): [x: number, z: number, turn: number] {
  const a = (i / n) * TAU + 0.4 * Math.sin(i * 5 + n);
  const away = 0.7 + 0.06 * Math.sin(i * 9 + n);
  return [Math.sin(a) * away, Math.cos(a) * away, a + Math.PI];
}

/** The red garden chair of the campus: wide flat arms, slanted legs, four boards for a back, all of one thick plastic. */
function redChair(s: Shape): void {
  const red = (hex = "#b3121c") => s.use("tinted", hex, { rough: 0.48, dirt: 0.05 });
  // Sun and weather have not bleached them all the same.
  red(["#b3121c", "#ac111b", "#b9151e"][Math.floor(s.chance() * 3)]);
  for (const e of [-1, 1]) {
    s.at(e * 0.315, -0.01, 0.43, 0, -0.44).box(0.026, 0.62, 0.115, 0.004);
    s.at(e * 0.286, 0.13, -0.31, 0, 1.27).box(0.026, 0.68, 0.135, 0.004);
    s.at(e * 0.286, -0.01, -0.47, 0, 0.66).box(0.026, 0.31, 0.13, 0.004);
    s.at(e * 0.355, 0.552, 0.0, 0, 0.03).box(0.13, 0.022, 0.8, 0.005);
  }
  s.at(0, 0.215, 0.352).box(0.6, 0.15, 0.022, 0.003);
  s.at(0, 0.1, 0.392, 0, -0.44).box(0.6, 0.07, 0.022, 0.003);
  s.at(0, 0.62, -0.355, 0, -0.42).box(0.58, 0.07, 0.024, 0.004);
  const seat = s.near ? 5 : 1;
  for (let i = 0; i < seat; i++) s.at(0, 0.352 - i * 0.032, seat > 1 ? 0.315 - i * 0.104 : 0.1, 0, -0.3).box(0.56, 0.021, seat > 1 ? 0.098 : 0.52, 0.004);
  const back = s.near ? 4 : 1;
  for (let i = 0; i < back; i++) {
    const o = back > 1 ? i - 1.5 : 0;
    // The outer boards stand a little forward and turn towards the sitter.
    s.at(o * 0.137, 0.2, -0.16 + Math.abs(o) * 0.012, -o * 0.07, -0.42).box(back > 1 ? 0.131 : 0.56, 0.83 - Math.abs(o) * 0.025, 0.021, 0.004);
  }
  if (s.near) s.use("tinted", "#dcdcd8", { rough: 0.4 }).at(0, 0.292, 0.3635).sheet(rect(-0.026, 0, 0.052, 0.019), 0);
  cap(s, 0, 0.352, 0.1, 0.54, 0.46, 0, 0.9);
  for (const e of [-1, 1]) cap(s, e * 0.355, 0.575, 0, 0.12, 0.76, 0, 0.7);
}

const long = (n: number) => row(Math.max(Math.floor((n - 0.6) / 0.62), 1), 0.62, 0.48, 0.05);

export const SEATS: Record<string, Kind> = {
  bench: { far: 170, box: () => [1.8, 0.47, 0.45], seats: () => row(2, 0.62, 0.455, 0.03), make: (s, { c }) => park(s, false, c === "grey" ? "grey" : "warm") },
  bench_back: { far: 170, box: () => [1.8, 0.85, 0.55], seats: () => row(2, 0.62, 0.455, 0.03), make: (s, { c }) => park(s, true, c === "grey" ? "grey" : "warm") },
  bench_concrete: {
    far: 170, box: () => [2.4, 0.47, 0.5], seats: () => row(3, 0.62, 0.455, 0.03),
    make(s) {
      for (const x of [-0.82, 0.82]) cast(s, 0.32, 0.5, 0.42, 0.01, "#a9a398", -0.11, x);
      deck(s, "warm", 0.455, 2.4, 0.5, 0.125, 2);
      cap(s, 0, 0.46, 0, 2.38, 0.48);
    },
  },
  block_bench: { far: 260, box: ({ n = 3, w = 0.55 }) => [n, 0.48, w], seats: ({ n = 3 }) => long(n), make: (s, { n = 3, w = 0.55 }) => blockBench(s, n, w) },
  platform: {
    far: 260, box: ({ n = 5, w = 1.8 }) => [n, 0.46, w],
    seats: ({ n = 5, w = 1.8 }): Seat[] => [...row(Math.floor(n / 0.9), 0.75, 0.46, w / 2 - 0.25), ...row(Math.floor(n / 1.4), 1.1, 0.46, 0.25 - w / 2, Math.PI)],
    make: (s, { n = 5, w = 1.8 }) => platform(s, n, w),
  },
  /** A plain cast cube to sit on. */
  cube: {
    far: 200, box: () => [0.5, 0.46, 0.5], seats: () => [[0, 0.46, 0.05, 0, false]],
    make(s) {
      cast(s, 0.5, 0.56, 0.5, 0.008, "#aea89c", -0.1);
      cap(s, 0, 0.462, 0, 0.49, 0.49);
    },
  },
  deck_bench: { far: 170, box: () => [1.8, 0.47, 0.4], seats: () => row(2, 0.62, 0.475), make: (s) => deckBench(s) },
  quad_bench: { far: 180, box: ({ c }) => [2, c === "back" ? 0.85 : 0.47, 0.5], seats: () => row(2, 0.7, 0.47, 0.03), make: (s, { c }) => quadBench(s, c === "back") },
  picnic: {
    far: 170, box: () => [1.85, 0.75, 1.55],
    seats: () => [...row(2, 0.7, 0.47, 0.7, Math.PI, true), ...row(2, 0.7, 0.47, -0.7, 0, true)],
    make: (s, { c }) => picnic(s, c === "grey" ? "grey" : "warm"),
  },
  cafe: {
    far: 130, box: () => [0.86, 0.75, 0.86],
    seats: ({ n = 3 }) => Array.from({ length: n }, (_, i): Seat => {
      const [x, z, turn] = cafeSeat(i, n);
      return [x, 0.467, z, turn, true];
    }),
    make: cafe,
  },
  red_chair: { far: 130, box: () => [0.82, 0.58, 0.86], seats: () => [[0, 0.335, 0.08, 0, false]], make: redChair },
};

