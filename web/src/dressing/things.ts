import { KINDS as LAMPS } from "../streets/furniture";
import type { Shape } from "../streets/shape";
import { bend, board, brushed, cast, DARK, INK, iron, PALE, rect, TAU, type Kind, type P3, type Thing } from "./parts";
import type { Season } from "./season";
import { cap, roundCap } from "./snow";

const GALVANISED = "#a4a8a8";
const RED = "#a3141d";
const pick = <T>(s: Shape, list: readonly T[]): T => list[Math.floor(s.chance() * list.length)]!;

/** Lies along its own x, wheels on the ground. `lean` tips it against the stand. */
function bicycle(s: Shape, x: number, z: number, turn: number, lean: number): void {
  s.at(x, 0, z, turn, lean);
  const paint = pick(s, ["#b8262c", "#2a62a6", "#2b2d30", "#dcddd8", "#3d8450", "#dd7a22", "#8d9498", "#7faabf"]);
  const tyre = 0.016 + s.chance() * 0.008;
  const mud = s.chance() < 0.6;
  for (const o of [-0.52, 0.52]) {
    const round = s.near ? 22 : 8;
    const ring = Array.from({ length: round }, (_, i): P3 => [o + Math.cos((i / round) * TAU) * 0.335, 0.345 + Math.sin((i / round) * TAU) * 0.335, 0]);
    s.use("tinted", "#151516", { rough: 0.85, dirt: 0.3 }).tube(ring, tyre, 5, true);
    if (!s.near) continue;
    s.use("tinted", "#8f9396", { rough: 0.35, metal: 0.8 });
    s.tube(ring.map(([a, b]) => [o + (a - o) * 0.93, 0.345 + (b - 0.345) * 0.93, 0] as P3), 0.008, 4, true);
    for (let i = 0; i < 9; i++) {
      const [c, q] = [Math.cos((i / 9) * Math.PI) * 0.31, Math.sin((i / 9) * Math.PI) * 0.31];
      s.tube([[o + c, 0.345 + q, 0.004], [o - c, 0.345 - q, -0.004]], 0.0016, 3);
    }
    s.tube([[o, 0.345, -0.05], [o, 0.345, 0.05]], 0.02, 6);
    if (!mud) continue;
    s.use("tinted", "#1d1f21", { rough: 0.6 });
    const from = o < 0 ? 0.6 : 0.35;
    s.tube(Array.from({ length: 8 }, (_, i): P3 => [o + Math.cos(from + (i / 7) * 2.2) * 0.372, 0.345 + Math.sin(from + (i / 7) * 2.2) * 0.372, 0]), 0.018, 5);
  }
  s.use("tinted", paint, { rough: 0.32, dirt: 0.08 });
  const [crank, seat, head, hub] = [[-0.06, 0.29, 0], [-0.2, 0.78, 0], [0.36, 0.82, 0], [-0.52, 0.345, 0]] as const;
  for (const [p, q, r] of [[crank, seat, 0.017], [crank, [0.39, 0.72, 0], 0.02], [seat, head, 0.016], [crank, hub, 0.011], [seat, hub, 0.009]] as const) s.tube([p, q], r, 7);
  s.use("tinted", "#26272a", { rough: 0.4, metal: 0.4 });
  s.tube([[0.52, 0.345, 0.05], [0.44, 0.62, 0.045], [0.35, 0.9, 0]], 0.012, 5);
  if (s.near) s.tube([[0.52, 0.345, -0.05], [0.44, 0.62, -0.045], [0.35, 0.9, 0]], 0.012, 5);
  s.tube([[0.3, 0.97, 0.27], [0.36, 0.96, 0.12], [0.36, 0.95, -0.12], [0.3, 0.97, -0.27]], 0.012, 5);
  s.tube([seat, [-0.235, 0.92, 0]], 0.013, 5);
  s.tube([[-0.36, 0.925, 0], [-0.24, 0.935, 0], [-0.1, 0.925, 0]], 0.036, 6);
  if (!s.near) return;
  // Chain wheel, cranks and pedals.
  s.tube(Array.from({ length: 12 }, (_, i): P3 => [-0.06 + Math.cos((i / 12) * TAU) * 0.085, 0.29 + Math.sin((i / 12) * TAU) * 0.085, 0.045]), 0.006, 4, true);
  s.tube([[-0.52, 0.375, 0.045], [-0.06, 0.375, 0.045]], 0.004, 3).tube([[-0.52, 0.315, 0.045], [-0.06, 0.205, 0.045]], 0.004, 3);
  for (const e of [1, -1]) s.tube([[-0.06, 0.29, e * 0.06], [-0.06 + e * 0.13, 0.29 - e * 0.1, e * 0.075], [-0.06 + e * 0.13, 0.29 - e * 0.1, e * 0.17]], 0.012, 5);
}

/** Metres from hoop to hoop, and how long the bicycles between them are. */
const hoops = ({ c }: Thing) => (c === "coil" ? 0.62 : 0.8);
const LONG = 1.7;

/** Hoops of round steel, some with bicycles; in deep winter few people ride, but some never fetch theirs. */
function rack(s: Shape, thing: Thing, season: Season): void {
  const { n = 5, c } = thing;
  const gap = hoops(thing);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * gap;
    if (c === "black") iron(s).at(x);
    else s.use("tinted", GALVANISED, { rough: 0.42, metal: 0.65, dirt: 0.12 }).at(x);
    if (c === "coil") {
      s.tube([[-0.31, -0.02, 0], [-0.31, 0.62, 0], [-0.22, 0.78, 0], [0, 0.84, 0], [0.22, 0.78, 0], [0.31, 0.62, 0], [0.31, -0.02, 0]], 0.03, 9);
    } else {
      const bends = s.near ? 8 : 6;
      const bow = Array.from({ length: bends + 1 }, (_, k): P3 => [0, 0.5 + Math.sin((k / bends) * Math.PI) * 0.36, Math.cos((k / bends) * Math.PI) * -0.38]);
      s.tube([[0, -0.02, -0.38], ...bow, [0, -0.02, 0.38]], 0.024, 7);
      if (s.near) for (const z of [-0.38, 0.38]) s.at(x, 0, z).lathe([[0.065, 0], [0.065, 0.008], [0.03, 0.012]], 10);
    }
    const [here, slide, flip, skew] = [s.chance(), s.chance(), s.chance(), s.chance()];
    if (here < RIDING[season] && c !== "empty") bicycle(s, x + 0.075, (slide - 0.5) * 0.25, Math.PI / 2 + (flip > 0.5 ? Math.PI : 0) + (skew - 0.5) * 0.16, (flip > 0.5 ? 1 : -1) * 0.05);
  }
}

/** A steel box for one kind of waste, with a slanted hood, door, lock and label. */
function wasteBox(s: Shape, x: number, w: number, high: number, body: string, tone: string, label: string, lid = body): void {
  s.use("tinted", body, { rough: 0.68, metal: 0.1, dirt: 0.07 }).at(x, 0.06, 0).box(w - 0.012, high - 0.2, 0.56, 0.012);
  s.use("tinted", lid, { rough: 0.6, metal: 0.1, dirt: 0.1 }).at(x, high - 0.16, -0.01).box(w - 0.004, 0.035, 0.6, 0.01);
  s.at(x, high - 0.125, -0.12).box(w - 0.02, 0.125, 0.32, 0.03);
  s.use("tinted", tone, { rough: 0.45, dirt: 0.05 }).at(x, high - 0.3, 0.2815).sheet(rect(-w / 2 + 0.04, 0, w - 0.08, 0.1), 0);
  // The opening: a dark round or wide mouth below the hood.
  s.use("tinted", DARK, { rough: 0.95 });
  if (label === "BOTTLES") s.at(x, high - 0.42, 0.2815, 0, Math.PI / 2).lathe([[0.085, 0], [0, 0.0008]], 16);
  else s.at(x, high - 0.48, 0.2815).sheet(rect(-w / 2 + 0.1, 0, w - 0.2, label === "PAPER" ? 0.045 : 0.13), 0);
  if (!s.near) return;
  s.use("tinted", PALE).at(x, high - 0.272, 0.2825).text(label, 0.045, "centre");
  s.use("tinted", "#0f1011", { rough: 0.7 }).at(x, 0, 0.2816).sheet(rect(-w / 2 + 0.03, 0.12, 0.004, high - 0.66), 0).sheet(rect(w / 2 - 0.034, 0.12, 0.004, high - 0.66), 0).sheet(rect(-w / 2 + 0.03, 0.12, w - 0.06, 0.004), 0);
  brushed(s).at(x + w / 2 - 0.09, 0.5, 0.281, 0, Math.PI / 2).lathe([[0.016, 0], [0.016, 0.008], [0, 0.009]], 10);
}

const STATIONS: Record<string, { body: string; high: number; boxes: [string, string][]; lid?: string }> = {
  black: { body: "#17191c", high: 1.22, boxes: [["#8d9396", "LANDFILL"], ["#2b5b86", "BOTTLES"], ["#2b5b86", "PAPER"], ["#4b7a3f", "COMPOST"]] },
  blue: { body: "#56636f", high: 1.2, boxes: [["#2d3033", "LANDFILL"], ["#2b5b86", "MIXED"], ["#4b7a3f", "COMPOST"]] },
  pair: { body: "#1c2534", lid: "#c1c3be", high: 1.18, boxes: [["#8d9396", "LANDFILL"], ["#2b5b86", "MIXED"]] },
};

function poster(s: Shape, x: number, y: number, z: number, turn: number, w: number, h: number): void {
  const flip = Math.cos(turn) < 0 ? -1 : 1;
  const paper = pick(s, [PALE, "#e8d98a", "#c9dbe6", "#e6b9b0", "#d5e2c4", "#f3f2ee", "#d9583a", "#28527a"]);
  const roll = (s.chance() - 0.5) * 0.08;
  s.use("tinted", paper, { rough: 0.85, dirt: s.chance() * 0.25 }).at(x * flip, y, z * flip, turn, 0, roll).sheet(rect(0, 0, w, h), 0);
  s.use("tinted", paper === "#28527a" || paper === "#d9583a" ? PALE : "#3b3e42", { rough: 0.8 });
  s.at(x * flip, y, (z + 0.0002) * flip, turn, 0, roll);
  for (let l = 0; l < 4; l++) s.sheet(rect(w * 0.12, h - 0.055 - l * 0.034, w * (l ? 0.45 + s.chance() * 0.3 : 0.7), l ? 0.009 : 0.02), 0);
  if (s.chance() > 0.4) s.use("tinted", pick(s, ["#b8483a", "#4a7f8c", "#c99a3a", "#58704a"]), { rough: 0.8 }).at(x * flip, y, (z + 0.0002) * flip, turn, 0, roll).sheet(rect(w * 0.14, h * 0.12, w * 0.72, h * 0.36), 0);
}

/** Flowers of a pot, [petals, their dark middle]. */
const BLOOMS: Record<"purple" | "red" | "gold", [string, string][]> = {
  purple: [["#5b2f86", "#3a1d5c"], ["#6d3f9b", "#40225f"], ["#8a5fb0", "#4c2f6e"]],
  red: [["#b0171f", "#7d0d14"], ["#c22a26", "#8a1518"], ["#e6e2da", "#c9b23c"]],
  gold: [["#e0a912", "#7a4a10"], ["#d98a14", "#6b3d10"], ["#e6e2da", "#c9b23c"]],
};

/** What grows in a pot of this radius: dry stems until the frost is over, seedlings, flowers, then seed heads. */
function growing(s: Shape, y: number, radius: number, season: Season, blooms: keyof typeof BLOOMS): void {
  if (!s.near) {
    if (season !== "summer") return;
    // From further away a low green cushion with patches of colour.
    s.use("tinted", "#35502a", { rough: 0.9 }).at(0, y - 0.02, 0).lathe([[radius * 1.05, 0], [radius * 1.1, 0.12], [radius * 0.7, 0.24], [0, 0.28]], 14);
    for (let i = 0; i < 6; i++) s.use("tinted", BLOOMS[blooms][i % 3]![0], { rough: 0.8 }).at(Math.sin(i * 2.4) * radius * 0.65, y + 0.16, Math.cos(i * 2.4) * radius * 0.65).lathe([[radius * 0.34, 0], [0, 0.12]], 6);
    return;
  }
  const spot = (i: number, n: number) => {
    const [r, a] = [Math.sqrt((i + 0.5) / n) * radius, i * 2.399 + s.chance() * 0.4];
    return [Math.sin(a) * r, Math.cos(a) * r, a] as const;
  };
  if (season === "winter" || season === "autumn") {
    s.use("tinted", season === "winter" ? "#8a7350" : "#6f6a3c", { rough: 0.9 }).at();
    for (let i = 0; i < 28; i++) {
      const [x, z] = spot(i, 28);
      const h = 0.34 * (0.5 + s.chance() * 0.7);
      s.tube([[x, y, z], [x * 1.15, y + h * 0.6, z * 1.15], [x * 1.4 + 0.03, y + h, z * 1.4]], 0.0035, 3);
    }
    if (season === "winter") return;
  }
  // Every plant: a rosette of bent leaves, and in summer some heads above it.
  const plants = season === "summer" ? 30 : 16;
  for (let i = 0; i < plants; i++) {
    const [x, z, a] = spot(i, plants);
    const size = season === "summer" ? 0.13 : 0.07;
    s.use("tinted", ["#2f4d24", "#3c5c2b", "#486a33"][i % 3]!, { rough: 0.85 });
    for (let k = 0; k < 5; k++) {
      const [turn, lift] = [a + (k / 5) * TAU, 0.5 + s.chance() * 0.6];
      const [out, side] = [[Math.sin(turn), Math.cos(turn)] as const, [Math.cos(turn), -Math.sin(turn)] as const];
      const p = (o: number, w: number, h: number): P3 => [x + out[0] * o + side[0] * w, y + h, z + out[1] * o + side[1] * w];
      const leaf: P3[] = [p(0, 0, 0), p(size * 0.6, size * 0.24, size * lift), p(size * 1.1, 0, size * lift * 0.9), p(size * 0.6, -size * 0.24, size * lift)];
      s.at().face(leaf).face([...leaf].reverse());
    }
    if (season !== "summer") continue;
    const [petal, middle] = pick(s, BLOOMS[blooms]);
    for (let k = 0; k < 2; k++) {
      const [ox, oz, h] = [x + (s.chance() - 0.5) * 0.12, z + (s.chance() - 0.5) * 0.12, y + 0.13 + s.chance() * 0.14];
      s.use("tinted", "#3c5c2b", { rough: 0.9 }).at().tube([[x, y, z], [ox, h, oz]], 0.003, 3);
      const [lean, turn, r] = [0.2 + s.chance() * 0.5, s.chance() * TAU, 0.026 + s.chance() * 0.016];
      s.use("tinted", petal, { rough: 0.75 }).at(ox, h, oz, turn, lean).lathe([[r * 0.35, -0.012], [r, 0.004], [r * 0.45, 0.014], [0, 0.012]], 7);
      s.use("tinted", middle, { rough: 0.9 }).at(ox, h, oz, turn, lean).lathe([[r * 0.3, 0.0135], [0, 0.017]], 5);
    }
  }
}

/** Share of the hoops in a rack with a bicycle on them. */
const RIDING: Record<Season, number> = { winter: 0.12, spring: 0.42, summer: 0.5, autumn: 0.66 };

/** Size of a lamp-post banner and the height of its upper edge, in metres. */
export const BANNER = { wide: 0.55, high: 1.2, top: 3.55 };

export const THINGS: Record<string, Kind> = {
  bin: {
    far: 170, post: () => 0.29,
    make(s, { c }) {
      if (c === "cast") {
        // Older halls: a heavy drum of washed gravel concrete with an open black liner.
        s.use("concrete", "#a89f8f", { dirt: 0.3, wear: 0.15 }).at().lathe([[0.25, -0.05], [0.255, 0.01], [0.285, 0.7], [0.283, 0.725], [0.268, 0.73], [0.235, 0.728], [0.23, 0.7]], 24);
        s.use("tinted", "#101112", { rough: 0.6 }).at().lathe([[0.232, 0.735], [0.218, 0.738], [0.2, 0.42], [0, 0.41]], 20);
        roundCap(s, 0, 0.735, 0, 0.25, 0.6);
        return;
      }
      if (c === "drum") {
        // A blue plastic barrel without a lid, by the sports courts.
        s.use("tinted", "#1d3f7a", { rough: 0.5, dirt: 0.25 }).at().lathe([[0.27, -0.03], [0.285, 0.03], [0.29, 0.28], [0.298, 0.3], [0.29, 0.32], [0.29, 0.57], [0.298, 0.59], [0.29, 0.61], [0.285, 0.87], [0.268, 0.88], [0.262, 0.86], [0.262, 0.4], [0, 0.39]], 24);
        return;
      }
      // A black drum of upright bars round a liner, with a domed lid.
      iron(s, "#17191b").at().lathe([[0.2, 0.02], [0.24, 0.03], [0.24, 0.8], [0.2, 0.82]], 20);
      iron(s, "#232628", { rough: 0.5 });
      if (s.near) for (let i = 0; i < 28; i++) s.at(Math.sin((i / 28) * TAU) * 0.262, 0.05, Math.cos((i / 28) * TAU) * 0.262, (i / 28) * TAU).box(0.03, 0.78, 0.008, 0.002);
      for (const y of [0.05, 0.8]) s.at(0, y, 0).lathe([[0.255, 0], [0.285, 0.004], [0.285, 0.03], [0.255, 0.034]], 24);
      iron(s, "#1b1d1f").at(0, 0.84, 0).lathe([[0.28, 0], [0.285, 0.02], [0.25, 0.09], [0.15, 0.14], [0.14, 0.125], [0, 0.12]], 22);
      s.use("tinted", DARK, { rough: 0.95 }).at(0, 0.963, 0).lathe([[0.138, 0], [0, 0.001]], 16);
      roundCap(s, 0, 0.9, 0, 0.27, 0.5);
    },
  },
  /** Recycling stations; `c` is the version. */
  bins: {
    far: 190, box: ({ c = "blue" }) => [STATIONS[c]!.boxes.length * 0.56, 1.2, 0.6],
    make(s, { c = "blue" }) {
      const { body, high, boxes, lid } = STATIONS[c] ?? STATIONS.blue!;
      const w = 0.56;
      iron(s, "#17191b").at(0, -0.03, 0).box(boxes.length * w - 0.04, 0.09, 0.5, 0.006);
      boxes.forEach(([tone, label], i) => wasteBox(s, (i - (boxes.length - 1) / 2) * w, w, high, body, tone, label, lid));
      cap(s, 0, high, -0.12, boxes.length * w - 0.04, 0.3, 0, 0.9);
    },
  },
  /** Slim steel post for cigarette ends. */
  ash: {
    far: 90, post: () => 0.12,
    make(s, { c }) {
      if (c === "grey") {
        // Thick grey plastic: a round foot that holds the sand and a long neck with a hole near its top.
        s.use("tinted", "#85898c", { rough: 0.6, dirt: 0.2 }).at().lathe([[0.2, -0.01], [0.205, 0.05], [0.2, 0.25], [0.17, 0.32], [0.07, 0.37], [0.045, 0.42], [0.04, 0.78], [0.055, 0.82], [0.06, 0.9], [0.045, 0.94], [0, 0.945]], 20);
        if (s.near) s.use("tinted", "#131415", { rough: 0.9 }).at(0, 0.87, 0.0595, 0, Math.PI / 2).lathe([[0.02, 0], [0, 0.0015]], 10);
        roundCap(s, 0, 0.945, 0, 0.05, 0.4);
        return;
      }
      iron(s, "#2a2d30", { rough: 0.4 }).at().lathe([[0.17, -0.01], [0.17, 0.02], [0.05, 0.05], [0.045, 0.78], [0.075, 0.82], [0.075, 0.96], [0.05, 1], [0, 1.005]], 16);
      if (s.near) s.use("tinted", DARK, { rough: 0.95 }).at(0, 0.9, 0.0755).lathe([[0.012, 0], [0, 0.001]], 8);
      roundCap(s, 0, 1.0, 0, 0.07, 0.4);
    },
  },
  /** Grey steel box on a foot of concrete, with a lid that hangs over: power for events. */
  pedestal: {
    far: 130, box: () => [0.36, 0.95, 0.3],
    make(s) {
      cast(s, 0.46, 0.14, 0.4, 0.012, "#a39e93", -0.08);
      iron(s, "#8a8f91", { rough: 0.5, dirt: 0.16 }).at().box(0.3, 0.72, 0.24, 0.006, 0.06).at(0, 0.78, 0.01, 0, 0.1).box(0.33, 0.05, 0.3, 0.005);
      if (!s.near) return;
      s.at(0, 0.44, 0.123).box(0.24, 0.52, 0.006, 0.002, -0.26);
      s.use("tinted", "#2a2d2f", { rough: 0.5 }).at(0.09, 0.46, 0.128).box(0.02, 0.07, 0.014, 0.003);
      cap(s, 0, 0.83, 0.01, 0.31, 0.28, 0, 0.7);
    },
  },
  rack: { far: 150, turns: true, floor: (thing) => [(thing.n ?? 5) * hoops(thing), LONG], make: rack },
  bollard: {
    far: 170, post: () => 0.11,
    make(s, { c = "steel" }) {
      if (c === "dark") {
        s.use("tinted", "#34373a", { rough: 0.62, metal: 0.2, dirt: 0.14 }).at().lathe([[0.1, -0.03], [0.1, 0.86], [0.093, 0.885], [0, 0.89]], 20);
        if (s.near) s.use("tinted", "#1f2123", { rough: 0.7 }).at(0, 0.83, 0).lathe([[0.1012, 0], [0.1012, 0.006]], 20);
        roundCap(s, 0, 0.89, 0, 0.095, 0.7);
      } else if (c === "cast") {
        s.use("tinted", "#7c8480", { rough: 0.58, metal: 0.15, dirt: 0.2 }).at().lathe([[0.18, -0.03], [0.18, 0.045], [0.155, 0.07], [0.125, 0.1], [0.092, 0.7], [0.105, 0.725], [0.142, 0.74], [0.142, 0.765], [0.09, 0.8], [0.05, 0.82], [0.045, 0.86], [0.052, 0.885], [0.03, 0.91], [0, 0.912]], 24);
        roundCap(s, 0, 0.775, 0, 0.13, 0.4);
      } else if (c === "slim") {
        brushed(s).at().lathe([[0.055, -0.03], [0.055, 0.945], [0.049, 0.952], [0, 0.953]], 18);
        roundCap(s, 0, 0.953, 0, 0.052, 0.45);
      } else if (c === "steel" || c === "metal") {
        s.use("tinted", "#aeb2b4", { rough: 0.32, metal: 0.8, dirt: 0.12 }).at().lathe([[0.085, -0.02], [0.085, 0.01], [0.057, 0.014], [0.057, 0.93], [0.05, 0.95], [0, 0.955]], 18);
        roundCap(s, 0, 0.955, 0, 0.055, 0.5);
      } else {
        s.use("tinted", c === "white" ? "#d9d8d2" : c === "black" ? "#24272a" : "#c79a12", { rough: 0.6, dirt: 0.2 }).at().lathe([[0.085, -0.03], [0.085, 0.98], [0.072, 1.04], [0.03, 1.07], [0, 1.072]], 18);
        if (s.near && c !== "black") s.use("tinted", c === "white" ? RED : INK, { rough: 0.5 }).at(0, 0.78, 0).lathe([[0.0862, 0], [0.0862, 0.09]], 18);
      }
    },
  },
  /** Low post with a light in its head, beside doors and garden paths. */
  bollard_lit: {
    far: 260, post: () => 0.09, light: { colour: [2.2, 1.7, 1.1], y: 0.86, z: 0 },
    make(s) {
      iron(s, "#1d1f21").at().lathe([[0.085, -0.03], [0.085, 0.01], [0.07, 0.015], [0.07, 0.78]], 18);
      s.use("lamp", "#ffe6c4").lathe([[0.058, 0.78], [0.058, 0.88]], 16);
      if (s.near) for (const y of [0.803, 0.83, 0.857]) iron(s, "#1d1f21").at(0, y, 0).lathe([[0.055, 0], [0.071, 0.002], [0.071, 0.006], [0.055, 0.008]], 18);
      iron(s, "#1d1f21").at(0, 0.88, 0).lathe([[0.055, 0], [0.074, 0.003], [0.074, 0.06], [0.066, 0.07], [0, 0.074]], 18);
      roundCap(s, 0, 0.954, 0, 0.068, 0.5);
    },
  },
  planter: {
    far: 180, post: () => 0.58, turns: true,
    make(s, _, season) {
      s.use("concrete", "#a59a88", { dirt: 0.2, wear: 0.1 }).at().lathe([[0.42, -0.04], [0.46, 0.02], [0.56, 0.56], [0.57, 0.62], [0.55, 0.64], [0.49, 0.64], [0.47, 0.6], [0.46, 0.53]], 24);
      s.use("tinted", "#3a2d22", { rough: 0.95 }).at(0, 0.53, 0).lathe([[0.47, 0], [0.25, 0.035], [0, 0.045]], 16);
      growing(s, 0.545, 0.38, season, s.chance() < 0.6 ? "red" : "gold");
      roundCap(s, 0, 0.57, 0, 0.46, 0.9);
    },
  },
  /** Square tubs by the science doors; "steel" is a dark metal one on timber blocks, narrower at its foot. */
  tub: {
    far: 180, box: ({ n = 1.1 }) => [n, 0.7, n], turns: true,
    make(s, { n = 1.1, c }, season) {
      if (c === "steel") {
        for (const x of [-0.27, 0.27]) board(s, "grey", x * n, 0, 0, 0.1, 0.1, n * 0.72);
        s.use("tinted", "#2c3138", { rough: 0.5, metal: 0.3, dirt: 0.12 }).at();
        bend(s, "tinted", () => s.box(n, 0.6, n, 0.008, 0.1), ([x, y, z]) => {
          const k = 0.76 + 0.4 * (y - 0.1);
          return [x * k, y, z * k];
        });
        s.use("tinted", "#33281e", { rough: 0.95 }).at(0, 0.7005, 0).box(n - 0.1, 0.006, n - 0.1, 0);
        growing(s, 0.705, n * 0.4, season, "gold");
        cap(s, 0, 0.7, 0, n, n);
        return;
      }
      cast(s, n, 0.75, n, -0.03, "#b7b0a3", -0.05);
      s.use("tinted", "#33281e", { rough: 0.95 }).at(0, 0.7005, 0).box(n - 0.16, 0.006, n - 0.16, 0);
      growing(s, 0.705, n * 0.4, season, "purple");
      cap(s, 0, 0.71, 0, n - 0.05, n - 0.05);
    },
  },
  notice: {
    far: 200, box: () => [1.5, 2.2, 0.2],
    make(s) {
      for (const x of [-0.68, 0.68]) board(s, "grey", x, -0.1, 0, 0.1, 2.25, 0.1, 0, 0, 0.01);
      board(s, "warm", 0, 0.8, 0, 1.27, 1.05, 0.06, 0, 0, 0.008);
      for (const side of [1, -1]) board(s, "grey", 0, 2.1, 0.12 * side, 1.6, 0.03, 0.34, 0, 0.42 * side);
      if (!s.near) return;
      for (const turn of [0, Math.PI]) {
        for (let i = 0; i < 13; i++) {
          const [w, h] = s.chance() > 0.4 ? [0.2, 0.27] : [0.14, 0.2];
          poster(s, -0.58 + (i % 5) * 0.23 + s.chance() * 0.04, 0.85 + Math.floor(i / 5) * 0.32 + s.chance() * 0.05, 0.032 + i * 0.0004, turn, w, h);
        }
      }
    },
  },
  /** Pale board on one foot before a residence: its name on top, house notes below too small to read in the photograph. */
  panel: {
    far: 200, box: () => [1.1, 1.36, 0.12],
    make(s, { t = "" }) {
      s.use("tinted", "#cfc9b4", { rough: 0.55, dirt: 0.12 }).at().box(0.3, 0.32, 0.1, 0.006, -0.05).at(0, 0.25, 0).box(1.1, 1.1, 0.12, 0.008);
      s.use("tinted", "#a9a294", { rough: 0.6, dirt: 0.1 }).at(0, 0.31, 0.0605).sheet(rect(-0.47, 0, 0.94, 0.5), 0.002);
      cap(s, 0, 1.35, 0, 1.08, 0.12, 0, 0.6);
      if (!s.near) return;
      s.use("tinted", "#4c5a50").at(0, 1.1, 0.0625).text(t, 0.085, "centre", 0.23);
      for (let i = 0; i < 3; i++) s.at(-0.42, 0.98 - i * 0.055, 0.0625).sheet(rect(0, 0, 0.5 + s.chance() * 0.3, 0.018), 0);
    },
  },
  /** Folding board on the ground in front of a door. */
  sandwich: {
    far: 90, box: () => [0.6, 0.95, 0.5],
    make(s, { t = "OPEN" }) {
      for (const side of [1, -1]) {
        const turn = side > 0 ? 0 : Math.PI;
        s.use("tinted", "#22252a", { rough: 0.55, dirt: 0.12 }).at(0, -0.01, side * 0.23, turn, -0.23).box(0.6, 0.98, 0.022, 0.006);
        s.use("tinted", "#e7e4da", { rough: 0.7, dirt: 0.08 }).at(0, 0.12, side * 0.23 + side * -0.017, turn, -0.23).sheet(rect(-0.26, 0, 0.52, 0.78), 0);
        if (!s.near) continue;
        const up = (y: number): [number, number, number] => [0, 0.12 + y * 0.973, side * (0.214 - y * 0.228)];
        s.use("tinted", "#a5281f").at(...up(0.6), turn, -0.23).text(t, Math.min(0.1, 0.72 / t.length), "centre", 0.2);
        s.use("tinted", "#3b3e42");
        for (let i = 0; i < 4; i++) s.at(...up(0.46 - i * 0.075), turn, -0.23).sheet(rect(-0.18, 0, 0.36 - s.chance() * 0.14, 0.018), 0);
      }
    },
  },
  /** Yellow box with sand and salt; n is its length. */
  grit: {
    far: 150, box: ({ n = 0.95 }) => [n, 0.8, 0.68],
    make(s, { n = 0.95 }) {
      s.use("tinted", "#dc9c00", { rough: 0.6, dirt: 0.16 }).at(0, -0.02, 0).box(n - 0.08, 0.6, 0.6, 0.045);
      if (s.near) for (const x of [-n / 4, 0, n / 4]) s.at(x, 0.04, 0.297).box(0.05, 0.46, 0.022, 0.01);
      s.use("tinted", "#e6a900", { rough: 0.55, dirt: 0.06 }).at(0, 0.585, 0.005, 0, 0.13).box(n, 0.05, 0.68, 0.02).at(0, 0.62, -0.02, 0, 0.13).box(n - 0.1, 0.08, 0.54, 0.04);
      if (s.near) s.use("tinted", INK).at(0, 0.24, 0.31).text("SAND", 0.12, "centre", 0.18);
      cap(s, 0, 0.7, -0.02, n - 0.14, 0.5);
    },
  },
  /** A pail of salt with a scoop, left beside a door. */
  pail: {
    far: 60,
    make(s) {
      s.use("tinted", pick(s, ["#d8d6cf", "#2f63a0", "#c9581c"]), { rough: 0.5, dirt: 0.2 }).at().lathe([[0.125, 0], [0.15, 0.34], [0.158, 0.345], [0.158, 0.365], [0.145, 0.365], [0.14, 0.3]], 18);
      s.use("tinted", "#e5e3de", { rough: 0.9 }).at(0, 0.27, 0).lathe([[0.142, 0], [0.06, 0.03], [0, 0.035]], 14);
      brushed(s, { rough: 0.45 }).at().tube([[-0.155, 0.35, 0], [-0.15, 0.24, 0.12], [0, 0.19, 0.17], [0.15, 0.24, 0.12], [0.155, 0.35, 0]], 0.003, 4);
      s.use("tinted", "#1f2a33", { rough: 0.5 }).at(0.03, 0.29, 0.02, 0.5, -0.7).box(0.07, 0.03, 0.2, 0.01);
    },
  },
  /** Snow shovel leaning on a wall behind it. */
  shovel: {
    far: 70,
    make(s) {
      s.use("wood", "#a5814f", { dirt: 0.2 }).at(0, 0.36, 0.1, 0, -0.16).lathe([[0.016, 0], [0.016, 1.02]], 8);
      s.use("tinted", "#24272a", { rough: 0.5 }).at(0, 0.36, 0.1, 0, -0.16).tube([[-0.07, 1.13, 0], [-0.05, 1.03, 0], [0, 1.0, 0], [0.05, 1.03, 0], [0.07, 1.13, 0], [-0.07, 1.13, 0]], 0.012, 6);
      s.use("tinted", "#2c5f96", { rough: 0.45, dirt: 0.2 }).at(0, 0, 0.16, 0, -0.16).box(0.46, 0.36, 0.012, 0.004).at(0, 0.02, 0.17, 0, -0.16).box(0.05, 0.36, 0.02, 0.006);
    },
  },
  /** Ribbed rubber mat in front of a door. n wide, w deep. */
  mat: {
    far: 60,
    make(s, { n = 1.8, w = 1.2 }) {
      s.use("tinted", "#1d1e1f", { rough: 0.92, dirt: 0.3 }).at(0, -0.004, 0).box(n, 0.022, w, 0.006);
      if (!s.near) return;
      s.use("tinted", "#2a2b2d", { rough: 0.95, dirt: 0.4 });
      const ribs = Math.round(w / 0.05);
      for (let i = 1; i < ribs; i++) s.at(0, 0.0182, -w / 2 + (i * w) / ribs).box(n - 0.08, 0.003, 0.02, 0);
    },
  },
  /** Words on the paving in chalk, half walked away. `t` lines, `c` colours. */
  chalk: {
    far: 45, flat: true,
    make(s, { t = "", c = "#d98fa6" }) {
      if (!s.near) return;
      const hexes = c.split(" ");
      t.split("|").forEach((line, i) => {
        // Three passes that do not quite cover each other, like a stick of chalk held flat.
        for (let k = 0; k < 3; k++) {
          s.use("tinted", hexes[i % hexes.length]!, { rough: 1, dirt: 0.12 }).at((s.chance() - 0.5) * 0.03, 0.012 + k * 0.001, i * 0.5 + k * 0.012, 0, -Math.PI / 2, (s.chance() - 0.5) * 0.03).text(line, 0.36, "centre", 0.07);
        }
      });
    },
  },
  /** Backpack someone put down beside their seat. */
  wire_flag: {
    far: 40,
    make(s, { c = "#e8316a" }) {
      if (!s.near) return;
      s.use("tinted", "#8d9092", { rough: 0.4, metal: 0.8 }).at().tube([[0, -0.03, 0], [0.012, 0.5, 0.004]], 0.0018, 4);
      s.use("tinted", c, { rough: 0.55 }).at(0.012, 0.4, 0.004).sheet([[0, 0], [0.13, 0.012], [0.125, 0.095], [0, 0.1]], 0.001);
    },
  },
  bag: {
    far: 40,
    make(s) {
      if (!s.near) return;
      const cloth = pick(s, ["#23262b", "#1f3550", "#5a2430", "#3b4a3a", "#6b6358"]);
      s.use("tinted", cloth, { rough: 0.9, dirt: 0.1 }).at(0, 0, 0, 0, -0.16).box(0.3, 0.42, 0.17, 0.07).at(0, 0.03, 0.085, 0, -0.16).box(0.24, 0.24, 0.09, 0.04);
      s.use("tinted", "#121315", { rough: 0.8 }).at(0, 0, 0, 0, -0.16).tube([[-0.05, 0.41, -0.03], [-0.03, 0.46, -0.04], [0.03, 0.46, -0.04], [0.05, 0.41, -0.03]], 0.009, 5);
      for (const x of [-0.08, 0.08]) s.tube([[x, 0.4, -0.09], [x * 1.3, 0.25, -0.13], [x * 1.2, 0.06, -0.09]], 0.014, 5);
      s.tube([[-0.13, 0.3, 0.088], [0, 0.37, 0.09], [0.13, 0.3, 0.088]], 0.004, 4);
    },
  },
  /** Paper cup someone put down. */
  cup: {
    far: 26,
    make(s) {
      if (!s.near) return;
      const lying = s.chance() > 0.55;
      const turn = s.chance() * TAU;
      s.use("tinted", pick(s, ["#e9e5db", "#a03325", "#5b4030"]), { rough: 0.7, dirt: 0.15 });
      if (lying) s.at(0, 0.036, 0, turn, Math.PI / 2 + 0.09);
      else s.at(0, 0, 0, turn);
      s.lathe([[0.027, 0], [0.038, 0.105], [0.04, 0.107]], 14);
      s.use("tinted", "#f0eee9", { rough: 0.45 }).lathe([[0.041, 0.1], [0.041, 0.113], [0.034, 0.12], [0, 0.119]], 14);
    },
  },
  flagpole: {
    far: 500, post: () => 0.12,
    make(s, { n = 10 }) {
      s.use("concrete", "#aaa49a", { dirt: 0.2 }).at(0, -0.1, 0).lathe([[0.3, 0], [0.3, 0.13], [0.28, 0.15], [0, 0.15]], 20);
      s.use("tinted", "#c9cccd", { rough: 0.32, metal: 0.7, dirt: 0.04 }).at().lathe([[0.16, 0.05], [0.16, 0.07], [0.085, 0.11], [0.075, n * 0.35], [0.04, n - 0.15], [0.045, n - 0.13], [0.045, n - 0.08], [0.02, n - 0.07]], 14);
      s.at(0, n - 0.02, 0).lathe([[0, -0.07], [0.05, -0.05], [0.07, 0], [0.05, 0.05], [0, 0.07]], 12);
      if (!s.near) return;
      s.use("tinted", "#d9d8d2", { rough: 0.8 }).at().tube([[0.1, 1.3, 0], [0.09, n * 0.5, 0], [0.055, n - 0.14, 0]], 0.004, 4);
      brushed(s).at(0.09, 1.3, 0).box(0.03, 0.12, 0.02, 0.005);
    },
  },
  /** The path lamp of streets, shorter, on a pillar of the raised walk. */
  pier_lamp: {
    far: 420, post: () => 0.1, light: { colour: LAMPS.lamp_path!.light!.colour, y: 3.38, z: 0 },
    make: (s) => LAMPS.lamp_path!.make(s, { k: "lamp_path", x: 0, z: 0, h: 0, n: 3.4 }),
  },
  /** Two banner arms on a lamp post that stands at the same spot; the cloth between them is in cloth.ts. */
  banner: {
    far: 160,
    make(s) {
      iron(s, "#1a1b1d");
      for (const y of [BANNER.top, BANNER.top - BANNER.high]) {
        s.at().tube([[-0.07 - BANNER.wide - 0.05, y, 0], [0.07 + BANNER.wide + 0.05, y, 0]], 0.013, 7);
        if (s.near) s.at(0, y - 0.045, 0).lathe([[0.066, 0], [0.066, 0.09], [0.05, 0.092]], 14);
        if (s.near) for (const x of [-1, 1]) s.at(x * (0.12 + BANNER.wide), y, 0).lathe([[0, -0.02], [0.02, 0], [0, 0.02]], 8);
      }
    },
  },
  postbox: {
    far: 170, box: () => [0.55, 1.2, 0.5],
    make(s) {
      s.use("tinted", RED, { rough: 0.42, dirt: 0.1 });
      for (const [x, z] of [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]] as const) s.at(x, -0.02, z).box(0.05, 0.18, 0.05, 0.006);
      s.at(0, 0.15, 0).box(0.52, 0.86, 0.46, 0.02);
      s.at(0, 1.0, 0, Math.PI / 2, 0, 0).at(0, 0.99, -0.01, 0, 0.12).box(0.52, 0.17, 0.44, 0.07);
      if (s.near) {
        s.use("tinted", "#6f0d13", { rough: 0.5 }).at(0, 0.98, 0.2255, 0, 0.12).sheet(rect(-0.2, 0, 0.4, 0.09), 0.004);
        s.use("tinted", PALE).at(0, 0.7, 0.232).text("MAIL", 0.09, "centre");
      }
      cap(s, 0, 1.15, -0.03, 0.46, 0.36, 0, 0.8);
    },
  },
  /** Help phone: blue pillar with a light. */
  phone: {
    far: 300, post: () => 0.16, light: { colour: [0.5, 0.9, 3.2], y: 2.6, z: 0 },
    make(s) {
      s.use("concrete", "#a8a299", { dirt: 0.25 }).at(0, -0.1, 0).lathe([[0.26, 0], [0.26, 0.12], [0.24, 0.14], [0, 0.14]], 16);
      s.use("tinted", "#1d3f78", { rough: 0.4, dirt: 0.05 }).at(0, 0.03, 0).box(0.26, 2.5, 0.22, 0.03);
      s.use("lamp", "#8fb2ff").at(0, 2.53, 0).lathe([[0.08, 0], [0.08, 0.13], [0.05, 0.17], [0, 0.18]], 14);
      if (!s.near) return;
      brushed(s).at(0, 1.05, 0.1105).box(0.18, 0.34, 0.012, 0.004);
      s.use("tinted", RED).at(0, 1.14, 0.1225, 0, Math.PI / 2).lathe([[0.028, 0], [0.026, 0.012], [0, 0.014]], 14);
      s.use("tinted", DARK);
      for (let i = 0; i < 5; i++) s.at(0, 1.27 + i * 0.016, 0.1168).sheet(rect(-0.04, 0, 0.08, 0.005), 0);
      s.use("tinted", PALE);
      for (const [y, word] of [[2.1, "HELP"], [1.95, "24 H"]] as const) s.at(0, y, 0.1108).text(word, 0.07, "centre", 0.2);
    },
  },
  cone: {
    far: 110, box: () => [0.3, 0.7, 0.3], push: 3,
    make(s) {
      s.use("tinted", "#1c1c1d", { rough: 0.9, dirt: 0.3 }).at().box(0.36, 0.035, 0.36, 0.012);
      const orange = () => s.use("tinted", "#d2470f", { rough: 0.6, dirt: 0.15 }).at(0, 0.035, 0);
      orange().lathe([[0.13, 0], [0.095, 0.24]], 18);
      s.use("tinted", "#e8e8e4", { rough: 0.4, dirt: 0.12 }).lathe([[0.095, 0.24], [0.073, 0.38]], 18);
      orange().lathe([[0.073, 0.38], [0.03, 0.66], [0.022, 0.665], [0.022, 0.6]], 18);
    },
  },
  barricade: {
    far: 150, box: () => [1.8, 1, 0.5],
    make(s) {
      s.use("tinted", GALVANISED, { rough: 0.5, metal: 0.5, dirt: 0.2 });
      for (const x of [-0.8, 0.8]) for (const side of [1, -1]) s.at(x, 0, 0.19 * side, 0, -0.2 * side).box(0.04, 1, 0.04, 0.004);
      for (const y of [0.45, 0.76]) {
        for (let i = 0; i < 8; i++) {
          s.use("tinted", i % 2 ? "#e8e6df" : "#cf4a10", { rough: 0.45, dirt: 0.15 });
          s.at(0, y, 0.135 - (y - 0.45) * 0.2).sheet([[-0.92 + i * 0.23, 0], [-0.69 + i * 0.23, 0], [-0.69 + i * 0.23, 0.2], [-0.92 + i * 0.23, 0.2]], 0.02);
        }
      }
    },
  },
  hoarding: {
    far: 190, box: () => [3, 1.9, 0.1],
    make(s) {
      s.use("tinted", GALVANISED, { rough: 0.45, metal: 0.6, dirt: 0.1 }).at();
      s.tube([[-1.48, 0.12, 0], [-1.48, 1.85, 0], [1.48, 1.85, 0], [1.48, 0.12, 0]], 0.021, 7, true);
      s.tube([[0, 0.12, 0], [0, 1.85, 0]], 0.015, 5);
      s.use("fence", "#9aa0a4");
      const mesh = rect(-1.47, 0.13, 2.94, 1.71);
      s.at(0, 0, 0.002).sheet(mesh, 0).at(0, 0, -0.002, Math.PI).sheet(mesh, 0);
      s.use("concrete", "#99938a", { dirt: 0.3 }).at(-1.5, 0, 0).box(0.24, 0.14, 0.62, 0.02);
    },
  },
  /** Grey slab with white lettering on both sides, 2.2 m high. */
  slab: {
    far: 260, box: () => [0.8, 2.2, 0.16],
    make(s, { t = "" }) {
      s.use("concrete", "#a9a49a", { dirt: 0.2 }).at(0, -0.12, 0).box(1.05, 0.16, 0.45, 0.02);
      s.use("tinted", "#6e7274", { rough: 0.5, metal: 0.2, dirt: 0.08 }).at(0, 0.02, 0).box(0.8, 2.18, 0.13, 0.008);
      if (s.near) {
        for (const turn of [0, Math.PI]) {
          const f = turn ? -1 : 1;
          s.use("tinted", PALE, { rough: 0.5 });
          t.split("|").forEach((line, i) => s.at(-0.33 * f, 1.95 - i * 0.11, 0.0658 * f, turn).text(line, Math.min(0.065, 0.95 / line.length)));
        }
      }
      cap(s, 0, 2.2, 0, 0.78, 0.12, 0, 0.7);
    },
  },
};

