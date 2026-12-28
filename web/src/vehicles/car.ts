import { Matrix4 } from "three/webgpu";
import { Builder, INDOORS, unswept, type Look, type V3, type Wiper } from "./mesh";

/*
 * Cars made from two outlines: the body line (hood, windowsill, trunk) and the roof line. No real maker's design is copied.
 * z = 0 is the rear axle, +z the front, y = 0 the road, -x the right side.
 */

export type CarKind = "sedan" | "suv" | "pickup" | "van" | "plow";

interface Shape {
  wheelbase: number;
  front: number;
  back: number;
  /** Half the width without mirrors. */
  half: number;
  wheel: number;
  /** Height of the lower edge between the wheels. */
  sill: number;
  /** [metres from the front end, height], front to back. */
  deck: [number, number][];
  /** Same for the roof; the first and last point sit on the body line. */
  roof: [number, number][];
  /** Which roof points begin and end the side windows' solid roof part. */
  pillars: number[];
  /** Snow blade in front of the bumper, metres. */
  blade?: number;
}

/** Outlines are measured from the front end backwards. */
const PICKUP: Shape = {
  wheelbase: 3.68, front: 0.98, back: 1.2, half: 1.0, wheel: 0.4, sill: 0.35,
  deck: [[0, 0.8], [0.04, 1.0], [0.2, 1.12], [0.9, 1.19], [1.45, 1.22], [2.5, 1.24], [3.72, 1.25], [3.76, 1.3], [5.78, 1.3], [5.83, 1.27], [5.86, 0.75]],
  roof: [[1.4, 1.22], [2.05, 1.8], [2.55, 1.92], [3.45, 1.92], [3.66, 1.86], [3.74, 1.26]],
  pillars: [2.75],
};

const SHAPES: Record<CarKind, Shape> = {
  sedan: {
    wheelbase: 2.75, front: 0.92, back: 1.05, half: 0.92, wheel: 0.33, sill: 0.19,
    deck: [[0, 0.58], [0.05, 0.68], [0.3, 0.8], [0.9, 0.91], [1.45, 0.98], [2.4, 1.0], [3.4, 1.02], [4.15, 1.06], [4.55, 1.05], [4.68, 0.96], [4.72, 0.7]],
    roof: [[1.4, 0.98], [2.2, 1.37], [2.75, 1.45], [3.2, 1.45], [3.65, 1.38], [4.3, 1.06]],
    pillars: [2.78, 3.68],
  },
  suv: {
    wheelbase: 2.7, front: 0.88, back: 1.0, half: 0.94, wheel: 0.36, sill: 0.24,
    deck: [[0, 0.68], [0.05, 0.82], [0.25, 0.94], [0.8, 1.03], [1.25, 1.08], [2.3, 1.1], [3.4, 1.12], [4.3, 1.15], [4.5, 1.1], [4.58, 0.72]],
    roof: [[1.2, 1.08], [1.95, 1.58], [2.5, 1.68], [3.4, 1.68], [4.1, 1.62], [4.5, 1.12]],
    pillars: [2.55, 3.45],
  },
  pickup: PICKUP,
  /** Campus service truck: pickup with a blade, a salt spreader and an amber light. */
  plow: { ...PICKUP, blade: 0.7 },
  van: {
    wheelbase: 3.3, front: 0.95, back: 1.05, half: 0.99, wheel: 0.35, sill: 0.25,
    deck: [[0, 0.72], [0.05, 0.92], [0.4, 1.08], [0.85, 1.2], [2.2, 1.24], [5.1, 1.24], [5.27, 1.22], [5.3, 0.7]],
    roof: [[0.8, 1.2], [1.65, 1.98], [2.1, 2.12], [4.8, 2.14], [5.18, 2.08], [5.28, 1.24]],
    pillars: [2.2, 3.5],
  },
};

const M = (tint: number, rough: number, metal = 0, more: Partial<Look> = {}): Look => ({ tint, rough, metal, ...more });
const PAINT = M(0xffffff, 0.2, 0.3, { paint: 1 });
const GLASS = M(0x0b0f12, 0.05, 0.1);
/** See-through panes that no wiper reaches. */
const PANE: Look = { ...GLASS, dirt: 1 };
const TRIM = M(0x131416, 0.6, 0, { dirt: 0.03 });
const UNDER = M(0x0c0c0d, 0.95, 0, { open: 0.1, dirt: 0.08 });
/** Gaps between panels and the depth of a grille. */
const GAP = M(0x050506, 0.95, 0, { open: 0 });
const BARS = M(0x101113, 0.35, 0.3, { open: 0.2 });
const TYRE = M(0x141416, 0.92, 0, { open: 0.6, dirt: 0.02 });
/** Under the wing, where no snow falls on it. */
const TREAD: Look = { ...TYRE, open: 0.1 };
const SIDEWALL = M(0x1b1c1e, 0.72, 0, { open: 0.6, dirt: 0.02 });
const RIM = M(0x8d9093, 0.38, 0.75, { open: 0.7, dirt: 0.07 });
const HUB = M(0x1c1d1f, 0.7, 0.3, { open: 0.35, dirt: 0.08 });
const CHROME = M(0xb8bcc0, 0.2, 0.9);
const HEAD = M(0xf6f3ea, 0.12, 0, { lamp: [0, 1] });
const TAIL = M(0xb00d0d, 0.2, 0, { lamp: [1, 1] });
const PLATE = M(0xd6d7d3, 0.45, 0, { dirt: 0.05 });
/** Two letters and two digits: shorter than Alberta's usual three and four, so that no car on the road has them. */
const PLATES: Record<CarKind, [string, string, string]> = {
  sedan: ["HL 47", "CH 13", "UP 74"], suv: ["LT 17", "HL 71", "CT 41"], pickup: ["TH 43", "LU 17", "PC 71"], van: ["CL 34", "HT 10", "UC 47"], plow: ["LH 30", "TU 41", "PL 17"],
};
/** Straight strokes of a letter from corner to corner, in half heights and full widths from the lower left. */
const LEFT = [0, 0, 0, 2], RIGHT = [1, 0, 1, 2], TOP = [0, 2, 1, 2], LOW = [0, 0, 1, 0], MID = [0, 1, 1, 1], POST = [0.5, 0, 0.5, 2], UPPER_LEFT = [0, 1, 0, 2], UPPER_RIGHT = [1, 1, 1, 2];
const LETTER: Record<string, number[][]> = {
  C: [LEFT, TOP, LOW], H: [LEFT, RIGHT, MID], L: [LEFT, LOW], P: [LEFT, TOP, MID, UPPER_RIGHT], T: [TOP, POST], U: [LEFT, RIGHT, LOW],
  0: [LEFT, RIGHT, TOP, LOW], 1: [POST], 3: [RIGHT, TOP, MID, LOW], 4: [UPPER_LEFT, RIGHT, MID], 7: [TOP, RIGHT],
};
/**
 * A near car carries the strokes of three plates inside its tail. The numbers that open doors elsewhere pull one of them out:
 * a plate's direction on a circle times the car's moves it by this many metres, and pushes the other two in by half as many.
 */
const PULL = 0.016;
const onCircle = (plate: number, size: number): [number, number] => [size * Math.cos((plate / 3) * 2 * Math.PI), size * Math.sin((plate / 3) * 2 * Math.PI)];
const STROKES = [0, 1, 2].map((i) => M(0xa3232b, 0.5, 0, { dirt: 0.05, slide: onCircle(i, 1) }));
const PULLS = [0, 1, 2].map((i) => onCircle(i, -PULL));

/** The `doors` numbers that show one of the plates, always the same one for a car. */
export function plateOf(key: string): [number, number] {
  let sum = 0;
  for (let i = 0; i < key.length; i++) sum = (sum * 31 + key.charCodeAt(i)) % 9973;
  return PULLS[sum % PULLS.length]!;
}
const LETTERS = M(0x7d828a, 0.6);
/** Clear covers over dark lamp housings, and what shines behind them. */
const LENS = M(0x4a5056, 0.06, 0.65);
const STRIP = M(0x9ea3a6, 0.12, 0.4, { lamp: [0, 1] });
const BEAM = M(0xd5d6d2, 0.1, 0.2, { lamp: [0, 1] });
const TAIL_DARK = M(0x4a0508, 0.08, 0, { lamp: [1, 0.12] });
const REVERSE = M(0xb9bbbd, 0.12, 0.2);
/** Rubber round the windows. */
const SEAL = M(0x08090a, 0.5);
/** The dull black edge of a rear window. */
const BORDER = M(0x050506, 0.95);
const MIRROR = M(0x8b959c, 0.05, 0.95);
const LINING = M(0x1b1c1f, 0.95, 0, { open: INDOORS });
const SEAT = M(0x2b2c30, 0.9, 0, { open: INDOORS });

interface Size { length: number; width: number; height: number; wheelbase: number; back: number }

const SIZES = Object.fromEntries(Object.entries(SHAPES).map(([kind, s]) => [kind, {
  length: s.front + s.wheelbase + s.back + (s.blade ?? 0), width: s.half * 2, height: Math.max(...s.roof.map(([, y]) => y)), wheelbase: s.wheelbase, back: s.back,
}])) as Record<CarKind, Size>;

/** Length, width, wheelbase and tail length, for placing and spacing cars. */
export const carSize = (kind: CarKind): Size => SIZES[kind];

function along(line: [number, number][], at: number): number {
  if (at <= line[0]![0]) return line[0]![1];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    if (at <= b[0]) return a[1] + ((b[1] - a[1]) * (at - a[0])) / (b[0] - a[0]);
  }
  return line.at(-1)![1];
}

/** Cuts the corners off an outline, but keeps both ends. */
const rounded = (line: [number, number][]): [number, number][] => [
  line[0]!, ...line.slice(1).flatMap(([s, y], i): [number, number][] => [0.25, 0.75].map((t) => [line[i]![0] + (s - line[i]![0]) * t, line[i]![1] + (y - line[i]![1]) * t])), line.at(-1)!,
];

/** `near` for a few metres away, `middle` for the rest of a parking lot, `far` for a car the size of a thumbnail. */
export type Level = "near" | "middle" | "far";

/** `glass` takes the window panes of a near car, which then has an inside. Without it the windows are opaque. */
export function car(kind: CarKind, level: Level = "near", glass: Builder | null = null): Builder {
  const [near, coarse] = [level === "near", level === "far"];
  const shape = SHAPES[kind];
  const truck = kind === "pickup" || kind === "plow";
  const b = new Builder();
  const { half, wheel, sill, roof } = shape;
  const deck = coarse ? shape.deck : [...rounded(rounded(shape.deck.slice(0, 4))), ...shape.deck.slice(4)];
  const length = shape.front + shape.wheelbase + shape.back;
  const axles = [shape.front, shape.front + shape.wheelbase];
  const arch = wheel + 0.055;
  const zAt = (s: number) => shape.front + shape.wheelbase - s;
  const top = Math.max(...roof.map(([, y]) => y));

  // Cross-sections along the car: at every corner of the outlines, at the pillars and around the wheel arches.
  /** Pieces in the curve of a wheel arch. */
  const steps = near ? 8 : 4;
  const cuts = new Set([...deck.map(([s]) => s), ...roof.map(([s]) => s)]);
  const solidFrom = roof[1]![0];
  const solidTo = roof.at(-2)![0];
  /** The side windows begin behind the mirrors. */
  const sail = roof[0]![0] + 0.12;
  if (!coarse) {
    if (near) cuts.add(sail).add(solidTo - 0.03);
    for (const p of shape.pillars) for (const d of [-0.04, 0.04]) cuts.add(p + d);
    for (const a of axles) for (let i = 0; i <= steps; i++) cuts.add(a - arch * Math.cos((i / steps) * Math.PI));
    for (const d of near ? [0.02, 0.07, 0.15, 0.26, 0.4] : [0.07, 0.26]) cuts.add(d).add(length - d);
  }
  /** The corners of a wheel arch: metres behind the axle, and height. It meets the sill at both ends. */
  const curve = Array.from({ length: steps + 1 }, (_, i): [number, number] => [-arch * Math.cos((i / steps) * Math.PI), i % steps ? wheel + arch * Math.sin((i / steps) * Math.PI) : sill]);
  let last = -1;
  const at = [...cuts].sort((p, q) => p - q).filter((s) => {
    if (s - last < (coarse && s < length ? 0.18 : near ? 0.004 : 0.03)) return false;
    last = s;
    return true;
  });
  const lower = (s: number) => {
    const end = s < 0.3 ? (0.3 - s) * 0.12 : s > length - 0.3 ? (s - length + 0.3) * 0.3 : 0;
    let y = sill + end;
    // Straight from corner to corner of the arch, as the well behind it is: along a true curve one could see over the well.
    if (!coarse) for (const a of axles) if (Math.abs(s - a) < arch - 1e-6) y = Math.max(y, along(curve, s - a));
    return y;
  };
  // Seen from above, the corners are round: a wide curve in front, a tighter one at the back.
  const corner = (d: number, reach: number, least: number) => (d < reach ? least + (1 - least) * Math.sqrt(1 - (1 - d / reach) ** 2) : 1);
  const wide = (s: number) => half * corner(s, 0.45, coarse ? 0.86 : 0.66) * corner(length - s, 0.3, coarse || truck || kind === "van" ? 0.86 : 0.76);
  const roofed = (s: number) => s > roof[0]![0] - 1e-6 && s < roof.at(-1)![0] + 1e-6;
  /** Height of the lowest strip, which is dark plastic on some kinds. */
  const skirt = sill + (kind === "suv" ? 0.13 : 0.2);
  const section = (s: number): [number, number][] => {
    const [w, d, low] = [wide(s), along(deck, s), lower(s)];
    const g = roofed(s) ? Math.max(along(roof, s) - d, 0) : 0;
    const k = g / (top - along(deck, 2.5));
    const crown = (x: number) => 0.05 * (1 - x * x);
    const [y1, y2] = [Math.min(skirt, d - 0.2), d * 0.72];
    const side = (y: number): [number, number] => [w * along([[sill, 0.95], [y1, 0.985], [Math.max(y2, y1 + 0.01), 1]], y), y];
    return [
      side(low), side(Math.max(low + 0.02, y1)), side(Math.max(low + 0.03, y2)), [w * 0.985, d - 0.05], [w * 0.95, d - 0.005],
      [w * 0.9, d + (g ? 0.015 : crown(0.9))], [w * (0.88 - 0.14 * k), d + (g ? 0.015 + 0.85 * g : crown(0.88))],
      [w * (0.85 - 0.17 * k), d + (g ? 0.96 * g + 0.012 : crown(0.85))], [w * (0.77 - 0.17 * k), d + (g ? 0.992 * g + 0.01 : crown(0.77))], [w * (0.5 - 0.1 * k), d + (g ? g + 0.008 : crown(0.5))], [0, d + (g ? g + 0.02 : crown(0))],
    ];
  };
  /** Half the width of the body `y` metres up, below the shoulder. */
  const flank = (s: number, y: number) => wide(s) * along([[sill, 0.95], [skirt, 0.985], [along(deck, s) * 0.72, 1]], y);
  const sections = at.map(section);
  const inCab = (s: number) => s > roof[0]![0] && s < roof.at(-1)![0];
  const look = (k: number, j: number): Look | null => {
    const s = (at[k]! + at[k + 1]!) / 2;
    if (j === 0) return kind === "suv" || truck ? TRIM : PAINT;
    // The bed is open, up to the tailgate.
    if (!inCab(s)) return truck && s > 3.78 && s < length - (coarse ? 0.16 : 0.035) && j >= 5 ? null : PAINT;
    const pillar = shape.pillars.some((p) => Math.abs(s - p) < 0.045);
    if (j === 5) {
      if (s > solidTo || (kind === "van" && s > 2.2)) return PAINT;
      if (near && (s < sail || s > solidTo - 0.03)) return SEAL;
      return pillar ? (kind === "van" ? PAINT : TRIM) : GLASS;
    }
    if (j >= 7) {
      if (s < solidFrom) return GLASS;
      // The rounded edge of the rear window is black: too steep for snow to stay, it would leave a slit to see through.
      if (s > solidTo && kind !== "van") return near && j === 7 ? BORDER : GLASS;
    }
    return PAINT;
  };
  // Near cars turn less than 40 degrees from row to row, so shoulder and roof edge shine without a break.
  const rows = coarse ? [0, 3, 5, 7, 10] : near ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [0, kind === "suv" || truck ? 1 : 2, 3, 5, 6, 8, 10];
  b.sheet(at.length, rows.length, (k, j) => {
    const [x, y] = sections[k]![rows[j]!]!;
    return [x, y, zAt(at[k]!)];
  }, (k, j) => {
    const own = look(k, coarse && j === 0 ? 1 : rows[j]!);
    return own === GLASS && glass ? null : own;
  }, true, near ? 0.76 : 0.55);

  // Close both ends.
  for (const [k, back] of [[0, false], [at.length - 1, true]] as const) {
    const z = zAt(at[k]!);
    const s = rows.map((j) => sections[k]![j]!);
    for (let j = 0; j < s.length - 1; j++) {
      const [[x0, y0], [x1, y1]] = [s[j]!, s[j + 1]!];
      const face: [V3, V3, V3, V3] = back ? [[x0, y0, z], [-x0, y0, z], [-x1, y1, z], [x1, y1, z]] : [[-x0, y0, z], [x0, y0, z], [x1, y1, z], [-x1, y1, z]];
      b.quad(...face, j === 0 && (back || kind === "suv" || truck) ? TRIM : PAINT);
    }
  }
  // Dark filling, so nobody sees through the wheel arches.
  b.box([-half * 0.62, sill - 0.02, zAt(length - 0.15)], [half * 0.62, along(deck, 1) - 0.12, zAt(coarse ? 0.15 : 0.46)], UNDER);
  if (truck) {
    const [z0, z1, y, floor] = [zAt(5.8), zAt(3.8), 1.3, 0.85];
    const w = half * 0.86;
    b.quad([-w, floor, z1], [w, floor, z1], [w, floor, z0], [-w, floor, z0], TRIM);
    for (const side of [-1, 1]) {
      const [p, q, r, t]: V3[] = [[side * w, floor, z0], [side * w, floor, z1], [side * w, y, z1], [side * w, y, z0]];
      if (side > 0) b.quad(p!, q!, r!, t!, TRIM); else b.quad(q!, p!, t!, r!, TRIM);
      b.box([side > 0 ? w : -half * 0.95, y - 0.02, z0], [side > 0 ? half * 0.95 : -w, y + 0.02, z1], TRIM, "y");
    }
    b.quad([-w, floor, z0 + 0.02], [w, floor, z0 + 0.02], [w, y, z0 + 0.02], [-w, y, z0 + 0.02], TRIM);
    b.box([-w, y - 0.02, z0 - 0.02], [w, y + 0.02, z0 + 0.06], PAINT, "y");
    b.quad([w, floor, z1], [-w, floor, z1], [-w, y, z1], [w, y, z1], TRIM);
  }
  lamps(b, kind, shape, length, zAt, sections, level);
  for (const a of axles) {
    for (const side of [-1, 1]) {
      const [x0, x1] = [side * (half * 0.95 - 0.23), side * (half * 0.95 + 0.005)];
      const z = zAt(a);
      if (coarse) {
        disc(b, side, x1 + side * 0.02, wheel, z);
        continue;
      }
      if (near) roadWheel(b, side, x0, x1, wheel, z); else plainWheel(b, side, x0, x1, wheel, z);
      // The well around it, seen from the wheel: up from the sill, over the top and down again.
      const well = (i: number, outer: boolean): V3 => {
        const [y, ahead] = i < 0 || i > steps ? [sill, i < 0 ? arch : -arch] : [wheel + arch * Math.sin((i / steps) * Math.PI), arch * Math.cos((i / steps) * Math.PI)];
        return [side * (outer ? flank(a - ahead, y) : half * 0.6), y, z + ahead];
      };
      for (let i = -1; i <= steps; i++) {
        const [p, q, r, s] = [well(i, false), well(i + 1, false), well(i + 1, true), well(i, true)];
        if (side > 0) b.quad(p, q, r, s, UNDER); else b.quad(q, p, s, r, UNDER);
      }
    }
  }
  if (!coarse) {
    /** A point on the side of the body at cut `k`, `lift` metres off the surface. */
    const skin = (k: number, y: number, lift: number): V3 => {
      const line = [0, 1, 2, 3, 4, 5].map((j) => sections[k]![j]!);
      let j = 0;
      while (j < line.length - 2 && line[j + 1]![1] < y) j++;
      const [[x0, y0], [x1, y1]] = [line[j]!, line[j + 1]!];
      const [s0, s1] = [Math.max(at[k]! - 0.01, 0), Math.min(at[k]! + 0.01, length)];
      const slope = (wide(s1) - wide(s0)) / (s1 - s0);
      const size = Math.hypot(1, slope);
      return [x0 + ((x1 - x0) * (y - y0)) / (y1 - y0 || 1) + lift / size, y, zAt(at[k]!) + (lift * slope) / size];
    };
    lampUnits(b, kind, shape, length, at, sections, zAt, skin);
    if (near) details(b, kind, shape, at, sections, zAt, skin);
    else for (const side of [-1, 1]) {
      const s = roof[0]![0] + 0.42;
      const [y, high] = [along(deck, s) + 0.04, truck || kind === "van" ? 0.24 : 0.16];
      const face = (look: Look, ...corners: V3[]) => {
        const p = corners.map(([x, up, ahead]): V3 => [side * x, y + up, zAt(s) + ahead]);
        if (side < 0) p.reverse();
        b.triangle(p[0]!, p[1]!, p[2]!, look);
        if (p[3]) b.triangle(p[0]!, p[2]!, p[3], look);
      };
      // The arm begins inside the window, which is not see-through at this level. Nobody sees it or the mirror from below.
      const [a0, a1] = [half * 0.8, half + 0.05];
      face(TRIM, [a1, 0.02, -0.025], [a0, 0.02, -0.025], [a0, 0.07, 0], [a1, 0.07, 0]);
      face(TRIM, [a0, 0.02, 0.025], [a1, 0.02, 0.025], [a1, 0.07, 0], [a0, 0.07, 0]);
      // Seen from above, the housing is a triangle with its glass at the back.
      const [inner, outer, nose] = [half + 0.02, half + 0.22, half + 0.06];
      const look = kind === "sedan" || kind === "suv" ? PAINT : TRIM;
      face(MIRROR, [outer, 0, -0.05], [inner, 0, -0.05], [inner, high, -0.05], [outer, high, -0.05]);
      face(look, [nose, 0, 0.06], [outer, 0, -0.05], [outer, high, -0.05], [nose, high, 0.06]);
      face(look, [inner, 0, -0.05], [nose, 0, 0.06], [nose, high, 0.06], [inner, high, -0.05]);
      face(look, [nose, high, 0.06], [outer, high, -0.05], [inner, high, -0.05]);
    }
    // Rubber along the lower and upper edge of the side windows, a little proud of the panes.
    const panes = at.map((_, k) => k).filter((k) => near && at[k]! > sail - 1e-6 && at[k]! < (kind === "van" ? 2.2 : solidTo) + 1e-6);
    if (near) for (const upper of [false, true]) b.sheet(panes.length, 2, (i, j) => {
      const k = panes[i]!;
      const [[x0, y0], [x1, y1]] = [sections[k]![5]!, sections[k]![6]!];
      const band = Math.min(0.026 / Math.max(y1 - y0, 0.01), 0.5);
      const v = upper ? 1 - band * (1 - j) : band * j;
      return [x0 + (x1 - x0) * v + 0.004, y0 + (y1 - y0) * v, zAt(at[k]!)];
    }, () => SEAL, true);
  }
  if (glass) {
    glass.sheet(at.length, rows.length, (k, j) => {
      const [x, y] = sections[k]![rows[j]!]!;
      // The rear window reaches under its black edge.
      return [x * (rows[j]! > 6 ? 1.02 : 0.985), y - 0.01, zAt(at[k]!)];
    }, (k, j) => (look(k, rows[j]!) === GLASS && !(rows[j]! >= 7 && at[k]! < solidFrom - 1e-6) ? PANE : null), true, 0.95);
    // The windscreen is a finer sheet, which shows where the wipers go.
    const foot = roof[0]![0];
    const screen = (u: number, v: number): V3 => {
      const s = foot + (solidFrom - foot) * v;
      const line = section(s).slice(7).reverse();
      const x = Math.abs(u * 2 - 1) * line.at(-1)![0];
      return [Math.sign(u - 0.5) * x * 0.985, along(line, x) - 0.01, zAt(s)];
    };
    const slope = Math.hypot(solidFrom - foot, roof[1]![1] - roof[0]![1]);
    const upTo = (p: V3) => ((zAt(foot) - p[2]) / (solidFrom - foot)) * slope;
    const wipers: Wiper[] = [-0.42, 0.16].map((x) => ({ x, up: 0.05, reach: Math.min(0.62, slope - 0.12), swing: 1.75 }));
    glass.screen(14, 6, screen, GLASS, (p) => unswept(wipers, p[0], upTo(p)));
    for (const w of wipers) {
      // At rest they lie along the foot of the glass: an arm, and the blade on its outer half.
      const on = (out: number, lift: number): V3 => {
        const v = (w.up + out * 0.07) / slope;
        const [x, y, z] = screen(0.5 + (w.x + out) / (2 * section(foot + (solidFrom - foot) * v)[7]![0]), v);
        return [x, y + lift, z + lift * 0.5];
      };
      b.tube(on(0, 0.012), on(w.reach * 0.6, 0.034), 0.008, 4, TRIM);
      b.tube(on(w.reach * 0.22, 0.02), on(w.reach, 0.02), 0.007, 4, SEAL);
    }
    // The lining is the cabin's skin seen from inside: the same cells, turned round.
    const floor = along(deck, 1) - 0.118;
    const cab = at.map((_, k) => k).filter((k) => roofed(at[k]!)).reverse();
    const inner = [5, 6, 7, 8, 9, 10];
    b.sheet(cab.length, inner.length + 1, (i, j) => {
      const s = at[cab[i]!]!;
      if (j === 0) return [wide(s) * 0.93, floor, zAt(s)];
      const [x, y] = sections[cab[i]!]![inner[j - 1]!]!;
      return [x * 0.975, y - 0.02, zAt(s)];
    }, (i, j) => (j > 0 && look(cab[i + 1]!, inner[j - 1]!) === GLASS ? null : LINING), true);
    b.box([-half * 0.93, floor - 0.01, zAt(roof.at(-1)![0])], [half * 0.93, floor, zAt(roof[0]![0])], LINING, "xXyzZ");
    inside(b, kind, shape, floor, zAt);
  }
  if (shape.blade) plough(b, shape, zAt);
  return b;
}

/** A wheel seen from far away: eight corners, flat. */
function disc(b: Builder, side: number, x: number, wheel: number, z: number): void {
  const p = (i: number): V3 => [x, wheel + Math.sin((i / 8) * Math.PI * 2) * wheel, z - side * Math.cos((i / 8) * Math.PI * 2) * wheel];
  for (let i = 1; i < 7; i++) b.triangle(p(0), p(i), p(i + 1), TYRE);
}

/** A wheel some way off: a tyre, a rim and the dark gaps between its spokes. */
function plainWheel(b: Builder, side: number, inner: number, outer: number, wheel: number, z: number): void {
  b.tube([inner, wheel, z], [outer, wheel, z], wheel, 12, TREAD);
  const p = (x: number, r: number, turn: number): V3 => [outer + side * x, wheel + Math.sin(turn * Math.PI * 2) * r * wheel, z - side * Math.cos(turn * Math.PI * 2) * r * wheel];
  for (const [x, r, sides, look] of [[0, 1, 12, TYRE], [0.006, 0.66, 10, RIM]] as const) for (let i = 1; i < sides - 1; i++) b.triangle(p(x, r, 0), p(x, r, i / sides), p(x, r, (i + 1) / sides), look);
  for (let i = 0; i < 5; i++) b.triangle(p(0.012, 0.16, (i + 0.5) / 5), p(0.012, 0.6, (i + 0.22) / 5), p(0.012, 0.6, (i + 0.78) / 5), HUB);
}

/** Tyre with a rounded shoulder, and a five-spoke rim set back inside it. */
function roadWheel(b: Builder, side: number, inner: number, outer: number, wheel: number, z: number): void {
  const sides = 20;
  b.tube([inner, wheel, z], [outer - side * 0.02, wheel, z], wheel, sides, TREAD);
  const p = (x: number, r: number, i: number): V3 => [outer + side * x, wheel + Math.sin((i / sides) * Math.PI * 2) * r * wheel, z + Math.cos((i / sides) * Math.PI * 2) * r * wheel];
  // From the tread over the shoulder, a raised line on the sidewall and the edge of the rim into the wheel.
  const profile: [x: number, r: number, look: Look][] = [[-0.02, 1, TREAD], [0.004, 0.94, SIDEWALL], [0.008, 0.85, TYRE], [0.003, 0.835, SIDEWALL], [-0.002, 0.68, RIM], [-0.012, 0.61, HUB], [-0.075, 0.57, HUB]];
  b.sheet(sides + 1, profile.length, (k, j) => p(profile[j]![0], profile[j]![1], side > 0 ? sides - k : k), (_, j) => profile[j]![2]);
  b.tube([outer - side * 0.09, wheel, z], [outer - side * 0.075, wheel, z], wheel * 0.57, 10, HUB, true);
  b.tube([outer - side * 0.075, wheel, z], [outer - side * 0.014, wheel, z], wheel * 0.17, 8, RIM, true, wheel * 0.13);
  for (let i = 0; i < 5; i++) {
    const spoke = (x: number, r: number, d: number) => p(x, r, (i / 5) * sides + d);
    const quad: [V3, V3, V3, V3] = [spoke(-0.014, 0.62, -0.75), spoke(-0.014, 0.62, 0.75), spoke(-0.03, 0.12, 2), spoke(-0.03, 0.12, -2)];
    if (side > 0) b.quad(quad[1], quad[0], quad[3], quad[2], RIM); else b.quad(...quad, RIM);
  }
}

function lamps(b: Builder, kind: CarKind, shape: Shape, length: number, zAt: (s: number) => number, sections: [number, number][][], level: Level): void {
  const coarse = level === "far";
  const tall = shape.deck[1]![1];
  const w = sections[0]![3]![0];
  const [front, back] = [zAt(0) + 0.012, zAt(length) - 0.012];
  const flat = (x0: number, x1: number, y0: number, y1: number, rear: boolean, look: Look, lift = 0) => {
    const z = rear ? back - lift : front + lift;
    if (rear) b.quad([x1, y0, z], [x0, y0, z], [x0, y1, z], [x1, y1, z], look);
    else b.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], look);
  };
  const big = kind !== "sedan";
  const lampY = tall - (big ? 0.17 : 0.13);
  const high = big ? 0.09 : 0.06;
  // Grille with bars, a dark lower bumper with an intake, and the number plate.
  const [grille, low, up] = [w * (coarse ? 0.54 : 0.74), lampY - (big ? 0.17 : 0.09), tall - 0.05];
  flat(-grille, grille, low, up, false, GAP);
  const { sill } = shape;
  flat(-w * (big ? 0.97 : 0.62), w * (big ? 0.97 : 0.62), sill + 0.02, sill + (big ? 0.17 : 0.13), false, TRIM);
  if (level === "near") {
    const bars = big ? 4 : 3;
    for (let i = 0; i < bars; i++) {
      const y = low + ((i + 0.5) / bars) * (up - low);
      b.box([-grille + 0.02, y - 0.012, front - 0.01], [grille - 0.02, y + 0.012, front + 0.014], kind === "pickup" ? CHROME : BARS, "zxX");
    }
    for (const y of [low, up]) b.box([-grille - 0.015, y - 0.01, front - 0.01], [grille + 0.015, y + 0.01, front + 0.018], CHROME, "z");
    flat(-0.1, 0.1, sill + 0.245, sill + 0.285, false, LETTERS, 0.008);
  }
  const rear = kind === "van" || kind === "suv" ? shape.deck.at(-2)![1] - 0.02 : shape.deck.at(-2)![1] - 0.05;
  // Alberta has plates at the back only.
  flat(-0.155, 0.155, rear - 0.3, rear - 0.15, true, PLATE, 0.004);
  if (level === "near") PLATES[kind].forEach((text, i) => [...text].forEach((letter, k) => {
    for (const [u0, v0, u1, v1] of (LETTER[letter] ?? []) as [number, number, number, number][]) {
      // Read from behind, where the car's left is on the left.
      const [x, y] = [0.119 - k * 0.052, rear - 0.257];
      flat(x - u1 * 0.03 - 0.0045, x - u0 * 0.03 + 0.0045, y + v0 * 0.032 - 0.0045, y + v1 * 0.032 + 0.0045, true, STROKES[i]!, 0.009 - PULL);
    }
  }));
  if (!coarse) return;
  const rw = sections.at(-1)![3]![0];
  for (const side of [-1, 1]) {
    const pair = (p: number, q: number) => (side > 0 ? [p, q] : [-q, -p]) as [number, number];
    // From far away flat lamps do.
    const [h0, h1] = pair(w * 0.58, w * 1.02);
    flat(h0, h1, lampY - high, lampY + high, false, LENS, 0.002);
    const [l0, l1] = pair(w * 0.68, w * 0.86);
    flat(l0, l1, lampY - high * 0.2, lampY + high * 0.62, false, HEAD, 0.004);
    const [t0, t1] = pair(rw * (kind === "sedan" ? 0.55 : 0.78), rw * 1.02);
    const tail = kind === "sedan" ? 0.13 : 0.32;
    b.box([t0, rear - tail, back - 0.01], [t1, rear, back + 0.2], TAIL, side > 0 ? "ZYyx" : "ZYyX");
  }
}

type Skin = (k: number, y: number, lift: number) => V3;

/** Door gaps, handles, mirrors and the exhaust pipe. */
function details(b: Builder, kind: CarKind, shape: Shape, at: number[], sections: [number, number][][], zAt: (s: number) => number, skin: Skin): void {
  const cut = (s: number) => at.reduce((best, v, k) => (Math.abs(v - s) < Math.abs(at[best]! - s) ? k : best), 0);
  const near = (s: number) => sections[cut(s)]!;
  /** A flat patch on the side of the body, between two distances from the front end and two heights. */
  const patch = (side: number, s0: number, s1: number, y0: number, y1: number, look: Look, lift = 0.003) => {
    const p = (s: number, y: number): V3 => [side * skin(cut(s), y, lift)[0], y, zAt(s)];
    if (side > 0) b.quad(p(s0, y0), p(s1, y0), p(s1, y1), p(s0, y1), look); else b.quad(p(s1, y0), p(s0, y0), p(s0, y1), p(s1, y1), look);
  };
  const mid = shape.pillars[0]!;
  const truckLike = kind !== "sedan" && kind !== "suv";
  const gaps = [shape.roof[0]![0] + 0.18, mid, ...(kind === "van" ? [3.5] : [kind === "pickup" || kind === "plow" ? 3.7 : shape.pillars.at(-1)! - 0.1])];
  for (const s of gaps) {
    const section = near(s);
    for (const side of [-1, 1]) {
      for (let j = 1; j < 4; j++) {
        const [[x0, y0], [x1, y1]] = [section[j]!, section[j + 1]!];
        const [p, q, r, t]: V3[] = [[side * (x0 + 0.003), y0, zAt(s) - 0.006], [side * (x0 + 0.003), y0, zAt(s) + 0.006], [side * (x1 + 0.003), y1, zAt(s) + 0.006], [side * (x1 + 0.003), y1, zAt(s) - 0.006]];
        if (side > 0) b.quad(q!, p!, t!, r!, GAP); else b.quad(p!, q!, r!, t!, GAP);
      }
    }
  }
  const belt = near(mid)[3]!;
  for (const side of [-1, 1]) {
    for (const s of gaps.slice(1)) {
      // Room for the fingers behind the handle.
      patch(side, s - 0.245, s - 0.055, belt[1] - 0.118, belt[1] - 0.056, GAP);
      const x = side * (belt[0] + 0.018);
      b.box([Math.min(x, x + side * 0.018), belt[1] - 0.1, zAt(s - 0.06)], [Math.max(x, x + side * 0.018), belt[1] - 0.072, zAt(s - 0.24)], kind === "pickup" ? CHROME : kind === "plow" ? TRIM : PAINT);
    }
    // The gap beside the hood.
    const hood = at.map((_, k) => k).filter((k) => at[k]! > 0.29 && at[k]! < shape.roof[0]![0] + 1e-6);
    b.sheet(hood.length, 2, (i, j) => {
      const k = hood[side > 0 ? i : hood.length - 1 - i]!;
      const [x, y] = sections[k]![5]!;
      return [side * (x + (j ? -0.005 : 0.005)), y + 0.003 + j * 0.001, zAt(at[k]!)];
    }, () => GAP);
    const s = shape.roof[0]![0] + 0.42;
    const y = along(shape.deck, s) + 0.04;
    // Mirror: a box with round corners and a domed front, its glass set into the back.
    const [r, deep] = truckLike ? [0.12, 0.062] : [0.075, 0.055];
    b.tube([side * shape.half * 0.84, y + r, zAt(s)], [side * (shape.half + 0.03), y + r, zAt(s)], 0.022, 5, TRIM);
    const rounded = (v: number) => Math.sign(v) * Math.sqrt(Math.abs(v));
    const rim = (k: number, size: number, z: number): V3 => {
      const a = side > 0 ? Math.PI - (k / 12) * Math.PI * 2 : (k / 12) * Math.PI * 2;
      return [side * (shape.half + 0.117) + rounded(Math.cos(a)) * 0.105 * size, y + r + rounded(Math.sin(a)) * r * size, zAt(s) + z * deep];
    };
    const rings: [size: number, z: number][] = [[0.86, -0.9], [1, -1], [0.97, 0.1], [0.8, 0.72], [0.42, 1], [0, 1.04]];
    b.sheet(13, rings.length, (k, j) => rim(side > 0 ? 12 - k : k, ...rings[j]!), (_, j) => (truckLike || j === 0 ? TRIM : PAINT));
    for (let k = 1; k < 11; k++) {
      const [q, u] = side > 0 ? [k, k + 1] : [k + 1, k];
      b.triangle(rim(0, 0.86, -0.9), rim(q, 0.86, -0.9), rim(u, 0.86, -0.9), MIRROR);
    }
  }
  b.tube([-0.5, shape.sill + 0.05, zAt(at.at(-1)! - 0.2)], [-0.5, shape.sill + 0.05, zAt(at.at(-1)! + 0.012)], 0.032, 7, CHROME);
  // Fuel door on the right, and the aerial.
  const [f0, f1, fy] = [shape.front + shape.wheelbase + 0.02, shape.front + shape.wheelbase + 0.18, belt[1] - 0.2];
  for (const [s0, s1, y0, y1] of [[f0, f1, fy, fy + 0.006], [f0, f1, fy + 0.13, fy + 0.136], [f0, f0 + 0.006, fy, fy + 0.136], [f1 - 0.006, f1, fy, fy + 0.136]] as const) patch(-1, s0, s1, y0, y1, GAP);
  const tip = shape.roof.at(-2)![0] - 0.2;
  const high = along(shape.roof, tip) + 0.016;
  for (const [p, q] of [[0.09, -0.09], [-0.09, 0.09]] as const) b.triangle([0, high, zAt(tip) + p], [0, high, zAt(tip) + q], [0, high + 0.06, zAt(tip) - 0.07], TRIM);
  if (kind === "suv") for (const x of [-0.58, 0.58]) {
    const rail = (s: number): V3 => [x, along(shape.roof, s) + 0.014, zAt(s)];
    b.tube(rail(2.5), rail(3.4), 0.018, 5, TRIM);
    b.tube(rail(3.4), rail(4.05), 0.018, 5, TRIM);
  }
}

/** Lamps of a near car: one curved unit on each corner, with the light sources behind a clear cover. */
function lampUnits(b: Builder, kind: CarKind, shape: Shape, length: number, at: number[], sections: [number, number][][], zAt: (s: number) => number, skin: Skin): void {
  // In front the units start beside the grille and sweep back along the edge of the hood.
  const w = sections[0]![3]![0];
  const front = at.map((_, k) => k).filter((k) => at[k]! < 0.401);
  const top = (k: number) => sections[k]![3]![1] - 0.006;
  const [low, end] = [top(0) - 0.062, top(front.at(-1)!) - 0.045];
  const bottom = (k: number) => Math.min(low + (end - low) * (at[k]! / at[front.at(-1)!]!), top(k) - 0.02);
  const levels = [0, 0.13, 0.62, 1];
  b.sheet(front.length + 1, levels.length, (i, j) => {
    const k = front[Math.max(i - 1, 0)]!;
    const y = bottom(k) + (top(k) - bottom(k)) * levels[j]!;
    return i ? skin(k, y, 0.008) : [w * 0.77, y, zAt(0) + 0.013];
  }, (_, j) => (j === 0 ? STRIP : LENS), true);
  for (const reach of [0.05, 0.15]) {
    const k = front.reduce((best, q) => (Math.abs(at[q]! - reach) < Math.abs(at[best]! - reach) ? q : best));
    const middle = bottom(k) + (top(k) - bottom(k)) * 0.62;
    const [p, off] = [skin(k, middle, 0.012), skin(k, middle, 0.112)];
    const radius = Math.min(0.05, (top(k) - bottom(k)) * 0.36);
    for (const side of [-1, 1]) for (const [r, lift, look] of [[radius, 0, CHROME], [radius * 0.74, 0.02, BEAM]] as const) {
      // A round lamp that faces away from the body.
      const [nx, nz] = [((off[0] - p[0]) / 0.1) * side, (off[2] - p[2]) / 0.1];
      const c: V3 = [p[0] * side + nx * lift, p[1], p[2] + nz * lift];
      const rim = (i: number): V3 => {
        const a = (i / 8) * Math.PI * 2;
        return [c[0] + nz * Math.cos(a) * r, c[1] + Math.sin(a) * r, c[2] - nx * Math.cos(a) * r];
      };
      for (let i = 1; i < 7; i++) b.triangle(rim(0), rim(i), rim(i + 1), look);
    }
  }

  // Behind they lie on the sloping tail and wrap round the corner.
  const sedan = kind === "sedan";
  const [[s0, y0], [s1, y1]] = [shape.deck.at(-2)!, shape.deck.at(-1)!];
  const rear = y0 - (kind === "van" || kind === "suv" ? 0.02 : 0.05);
  const tall = sedan ? 0.13 : 0.32;
  const rw = sections.at(-1)![3]![0];
  const back = at.map((_, k) => k).filter((k) => at[k]! > length - 0.3 && at[k]! < s0 + 1e-6);
  const bands = [0, 0.34, 0.66, 1];
  const height = (v: number) => rear - tall + tall * v;
  /** Share of the way up the tail, from its lower edge to the deck. */
  const up = (y: number) => Math.min(Math.max((y - 0.045 - y1) / (y0 - y1), 0), 1);
  const tail = (x: number, y: number, lift = 0.012): V3 => [x, y, zAt(s1 + (s0 - s1) * up(y)) - lift];
  // The side of the body turns in below the deck, and the lamp with it. The corner stays far enough in that no face there looks forwards.
  const outer = (y: number) => {
    const [x, , z] = skin(back.at(-1)!, y, 0.014);
    return Math.min(rw + (skin(back.at(-1)!, y, 0)[0] - rw) * Math.sqrt(up(y)) + 0.016, x - (z - tail(0, y, 0.022)[2]) * 0.36);
  };
  const inner = rw * (sedan ? 0.5 : 0.76);
  const white = inner + (rw - inner) * 0.34;
  b.sheet(back.length + 3, bands.length, (i, j) => {
    const y = height(bands[j]!);
    if (i >= back.length) return tail([outer(y), white, inner][i - back.length]!, y, i === back.length ? 0.022 : 0.012);
    const k = back[i]!;
    // It gets lower towards its front end.
    return skin(k, y + tall * (1 - bands[j]!) * 1.17 * (at[back.at(-1)!]! - at[k]!), 0.014);
  }, (i, j) => (j !== 1 ? TAIL_DARK : i === back.length + 1 ? REVERSE : TAIL), true, 0.5);
  // The gap above the rear bumper.
  const [seam, gap] = [shape.sill + 0.3, zAt(length) - 0.003];
  b.quad([rw * 0.98, seam, gap], [-rw * 0.98, seam, gap], [-rw * 0.98, seam + 0.009, gap], [rw * 0.98, seam + 0.009, gap], GAP);
}

/** Metres from the front end to the back of the front seats. */
const seatAt = (shape: Shape) => shape.pillars[0]! - 0.22;

/** What the windows show: seats, dashboard, steering wheel and the mirror on the windscreen. */
function inside(b: Builder, kind: CarKind, shape: Shape, floor: number, zAt: (s: number) => number): void {
  const belt = along(shape.deck, 2.5);
  const high = belt - floor + (kind === "sedan" ? 0.15 : 0.2);
  const seat = (x: number, s: number, width: number, heads: number[]) => {
    b.within(new Matrix4().makeTranslation(x, floor, zAt(s)).multiply(new Matrix4().makeRotationX(-0.2)), () => {
      b.box([-width / 2, 0, -0.13], [width / 2, high - 0.05, 0], SEAT, "y");
      b.box([-width * 0.42, high - 0.05, -0.115], [width * 0.42, high, -0.015], SEAT, "y");
      for (const head of heads) b.box([head - 0.125, high + 0.02, -0.11], [head + 0.125, high + 0.155, -0.015], SEAT);
    });
  };
  const s = seatAt(shape);
  for (const side of [-1, 1]) seat(side * 0.37, s, 0.5, [0]);
  if (kind !== "van") seat(0, kind === "suv" || kind === "sedan" ? shape.pillars[1]! - 0.15 : 3.52, shape.half * 1.45, [-0.4, 0.4]);
  b.box([-shape.half * 0.84, floor, zAt(s - 0.76)], [shape.half * 0.84, belt - 0.015, zAt(shape.roof[0]![0] + 0.1)], LINING, "xXyZ");
  const wheel = (i: number): V3 => {
    const a = (i / 10) * Math.PI * 2;
    return [0.37 + Math.cos(a) * 0.18, belt + 0.01 + Math.sin(a) * 0.165, zAt(s - 0.6) + Math.sin(a) * 0.07];
  };
  for (let i = 0; i < 10; i++) b.tube(wheel(i), wheel(i + 1), 0.015, 3, LINING);
  const [sTop, yTop] = shape.roof[1]!;
  b.box([-0.12, yTop - 0.14, zAt(sTop - 0.02) - 0.02], [0.12, yTop - 0.08, zAt(sTop - 0.02)], LINING);
}

/** Someone at the wheel, down to the hips. The coat takes the colour given with each copy. */
export function driver(): Builder {
  const b = new Builder();
  const coat = M(0xffffff, 0.95, 0, { paint: 1, open: INDOORS });
  const skin = M(0xb98463, 0.6, 0, { open: INDOORS });
  const hair = M(0x1e1713, 0.95, 0, { open: INDOORS });
  b.tube([0, 0, 0], [0, 0.32, -0.05], 0.165, 7, coat, false, 0.19);
  b.tube([0, 0.32, -0.05], [0, 0.45, -0.05], 0.19, 7, coat, true, 0.09);
  b.tube([0, 0.44, -0.05], [0, 0.52, -0.035], 0.055, 5, skin);
  b.tube([0, 0.5, -0.03], [0, 0.62, -0.025], 0.07, 7, skin, true, 0.092);
  b.tube([0, 0.62, -0.03], [0, 0.69, -0.035], 0.097, 7, hair, false, 0.092);
  b.tube([0, 0.69, -0.035], [0, 0.74, -0.035], 0.092, 7, hair, true, 0.045);
  for (const side of [-1, 1]) {
    b.tube([side * 0.19, 0.35, -0.05], [side * 0.25, 0.13, 0.1], 0.056, 5, coat);
    b.tube([side * 0.25, 0.13, 0.1], [side * 0.15, 0.27, 0.36], 0.046, 5, coat, true);
  }
  return b;
}

/** Where the driver sits, from the middle of the rear axle on the ground. */
export function driverSeat(kind: CarKind): V3 {
  const shape = SHAPES[kind];
  return [0.37, along(shape.deck, 2.5) - 0.38, shape.front + shape.wheelbase - seatAt(shape) + 0.13];
}

/** Yellow blade on arms, a salt spreader in the bed and a flashing amber bar (lamp group 3) on the roof. */
function plough(b: Builder, shape: Shape, zAt: (s: number) => number): void {
  const yellow = M(0xd8a012, 0.55, 0.1, { dirt: 0.11 });
  const front = zAt(-0.7);
  // The blade is hollow towards the front and stands a little askew.
  const at = (k: number, j: number): V3 => {
    const x = -1.2 + (k / 4) * 2.4;
    const t = j / 5;
    return [x, 0.12 + t * 0.72, front - 0.12 - 0.12 * Math.sin(t * Math.PI) - (x + 1.2) * 0.09];
  };
  b.sheet(5, 6, at, () => yellow);
  b.sheet(5, 6, (k, j) => at(4 - k, j).map((v, i) => (i === 2 ? v - 0.02 : v)) as V3, () => TRIM);
  for (const x of [-0.4, 0.4]) b.box([x - 0.05, 0.3, zAt(0) - 0.1], [x + 0.05, 0.42, front - 0.25], TRIM);
  const bed = zAt(4.9);
  b.box([-0.62, 0.95, bed - 0.55], [0.62, 1.62, bed + 0.6], yellow, "y");
  b.box([-0.7, 1.62, bed - 0.62], [0.7, 1.68, bed + 0.68], TRIM);
  b.tube([0, 0.62, zAt(5.95)], [0, 0.72, zAt(5.95)], 0.22, 10, TRIM, true);
  const roof = Math.max(...shape.roof.map(([, y]) => y));
  b.box([-0.45, roof, zAt(2.9)], [0.45, roof + 0.05, zAt(2.7)], TRIM);
  b.box([-0.42, roof + 0.05, zAt(2.88)], [0.42, roof + 0.15, zAt(2.72)], M(0xe08a10, 0.2, 0, { lamp: [3, 1] }));
}
