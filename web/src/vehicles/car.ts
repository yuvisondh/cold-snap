import { Matrix4, Vector3 } from "three/webgpu";
import { Builder, type Look, type V3 } from "./mesh";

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
const TRIM = M(0x131416, 0.6, 0, { dirt: 0.11 });
const UNDER = M(0x0c0c0d, 0.95, 0, { open: 0.1, dirt: 0.22 });
const TYRE = M(0x141416, 0.92, 0, { open: 0.6, dirt: 0.06 });
const RIM = M(0x8d9093, 0.38, 0.75, { open: 0.7, dirt: 0.07 });
const HUB = M(0x1c1d1f, 0.7, 0.3, { open: 0.35, dirt: 0.08 });
const CHROME = M(0xb8bcc0, 0.2, 0.9);
const HEAD = M(0xf6f3ea, 0.12, 0, { lamp: [0, 1] });
const TAIL = M(0xb00d0d, 0.2, 0, { lamp: [1, 1] });
const PLATE = M(0xb9bab6, 0.6, 0, { dirt: 0.08 });
const LETTERS = M(0x7d828a, 0.6);
/** Clear covers over dark lamp housings. */
const LENS = M(0x23272b, 0.06, 0.3);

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

export function car(kind: CarKind, coarse = false): Builder {
  const shape = SHAPES[kind];
  const truck = kind === "pickup" || kind === "plow";
  const b = new Builder();
  const { half, wheel, sill, deck, roof } = shape;
  const length = shape.front + shape.wheelbase + shape.back;
  const axles = [shape.front, shape.front + shape.wheelbase];
  const arch = wheel + 0.055;
  const zAt = (s: number) => shape.front + shape.wheelbase - s;
  const top = Math.max(...roof.map(([, y]) => y));

  // Cross-sections along the car: at every corner of the outlines, at the pillars and around the wheel arches.
  const cuts = new Set([...deck.map(([s]) => s), ...roof.map(([s]) => s)]);
  if (!coarse) {
    for (const p of shape.pillars) for (const d of [-0.04, 0.04]) cuts.add(p + d);
    for (const a of axles) for (let i = 0; i <= 6; i++) cuts.add(a - arch * Math.cos((i / 6) * Math.PI));
    for (const d of [0.02, 0.07, 0.15, 0.26, 0.4]) cuts.add(d).add(length - d);
  }
  let last = -1;
  const at = [...cuts].sort((p, q) => p - q).filter((s) => {
    if (s - last < (coarse && s < length ? 0.18 : 0.004)) return false;
    last = s;
    return true;
  });
  const lower = (s: number) => {
    const end = s < 0.3 ? (0.3 - s) * 0.12 : s > length - 0.3 ? (s - length + 0.3) * 0.3 : 0;
    let y = sill + end;
    if (!coarse) for (const a of axles) if (Math.abs(s - a) < arch) y = Math.max(y, wheel + Math.sqrt(arch ** 2 - (s - a) ** 2));
    return y;
  };
  // Seen from above, the corners are round: a wide curve in front, a tighter one at the back.
  const corner = (d: number, reach: number, least: number) => (d < reach ? least + (1 - least) * Math.sqrt(1 - (1 - d / reach) ** 2) : 1);
  const wide = (s: number) => half * corner(s, 0.45, coarse ? 0.86 : 0.66) * corner(length - s, 0.3, coarse || truck || kind === "van" ? 0.86 : 0.76);
  const roofed = (s: number) => s > roof[0]![0] - 1e-6 && s < roof.at(-1)![0] + 1e-6;
  const section = (s: number): [number, number][] => {
    const [w, d, low] = [wide(s), along(deck, s), lower(s)];
    const g = roofed(s) ? Math.max(along(roof, s) - d, 0) : 0;
    const k = g / (top - along(deck, 2.5));
    const crown = (x: number) => 0.05 * (1 - x * x);
    return [
      [w * 0.95, low], [w * 0.985, Math.max(low + 0.02, Math.min(sill + 0.2, d - 0.2))], [w, Math.max(low + 0.03, d * 0.72)], [w * 0.985, d - 0.05], [w * 0.95, d - 0.005],
      [w * 0.9, d + (g ? 0.015 : crown(0.9))], [w * (0.88 - 0.14 * k), d + (g ? 0.015 + 0.85 * g : crown(0.88))],
      [w * (0.85 - 0.17 * k), d + (g ? 0.96 * g + 0.012 : crown(0.85))], [w * (0.5 - 0.1 * k), d + (g ? g + 0.008 : crown(0.5))], [0, d + (g ? g + 0.02 : crown(0))],
    ];
  };
  const sections = at.map(section);
  const inCab = (s: number) => s > roof[0]![0] && s < roof.at(-1)![0];
  const solidFrom = roof[1]![0];
  const solidTo = roof.at(-2)![0];
  const look = (k: number, j: number): Look | null => {
    const s = (at[k]! + at[k + 1]!) / 2;
    if (j === 0) return kind === "suv" || truck ? TRIM : PAINT;
    if (!coarse && j === 2) {
      // Lamps follow the round corners: a dark clear cover with the beam inside, red ones behind.
      if (s > 0.02 && s < 0.4) return s > 0.07 && s < 0.15 ? HEAD : LENS;
      if (s > length - 0.26 && s < deck.at(-2)![0]) return TAIL;
    }
    if (!coarse && j === 3 && s > 0.02 && s < 0.26) return HEAD;
    if (!inCab(s)) return truck && s > 3.78 && j >= 5 ? null : PAINT;
    const pillar = shape.pillars.some((p) => Math.abs(s - p) < 0.045);
    if (j === 5) return pillar || (kind === "van" && s > 2.2) ? (kind === "van" ? PAINT : TRIM) : GLASS;
    if (j >= 7) {
      if (s < solidFrom) return GLASS;
      if (s > solidTo && kind !== "van") return GLASS;
    }
    return PAINT;
  };
  const rows = coarse ? [0, 3, 5, 7, 9] : [0, 1, 2, 3, 5, 6, 7, 8, 9];
  b.sheet(at.length, rows.length, (k, j) => {
    const [x, y] = sections[k]![rows[j]!]!;
    return [x, y, zAt(at[k]!)];
  }, (k, j) => look(k, coarse && j === 0 ? 1 : rows[j]!), true);

  // Close both ends.
  for (const [k, back] of [[0, false], [at.length - 1, true]] as const) {
    const z = zAt(at[k]!);
    const s = sections[k]!;
    for (let j = 0; j < 5; j++) {
      const [[x0, y0], [x1, y1]] = [s[j]!, s[j + 1]!];
      const face: [V3, V3, V3, V3] = back ? [[x0, y0, z], [-x0, y0, z], [-x1, y1, z], [x1, y1, z]] : [[-x0, y0, z], [x0, y0, z], [x1, y1, z], [-x1, y1, z]];
      b.quad(...face, j === 0 && back ? TRIM : PAINT);
    }
  }
  // Dark filling, so nobody sees through the wheel arches.
  b.box([-half * 0.62, sill - 0.06, zAt(length - 0.15)], [half * 0.62, along(deck, 1) - 0.12, zAt(0.15)], UNDER);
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
  lamps(b, kind, shape, length, zAt, sections, coarse);
  for (const a of axles) {
    for (const side of [-1, 1]) {
      const [x0, x1] = [side * (half * 0.95 - 0.23), side * (half * 0.95 + 0.005)];
      const z = zAt(a);
      if (coarse) {
        disc(b, side, x1 + side * 0.02, wheel, z);
        continue;
      }
      roadWheel(b, side, x0, x1, wheel, z);
    }
  }
  if (!coarse) details(b, kind, shape, at, sections, zAt);
  if (shape.blade) plough(b, shape, zAt);
  return b;
}

/** A wheel seen from far away: eight corners, flat. */
function disc(b: Builder, side: number, x: number, wheel: number, z: number): void {
  const p = (i: number): V3 => [x, wheel + Math.sin((i / 8) * Math.PI * 2) * wheel, z - side * Math.cos((i / 8) * Math.PI * 2) * wheel];
  for (let i = 1; i < 7; i++) b.triangle(p(0), p(i), p(i + 1), TYRE);
}

/** Tyre with a rounded shoulder, and a five-spoke rim set back inside it. */
function roadWheel(b: Builder, side: number, inner: number, outer: number, wheel: number, z: number): void {
  const sides = 14;
  b.tube([inner, wheel, z], [outer - side * 0.02, wheel, z], wheel, sides, TYRE);
  const p = (x: number, r: number, i: number): V3 => [outer + side * x, wheel + Math.sin((i / sides) * Math.PI * 2) * r * wheel, z + Math.cos((i / sides) * Math.PI * 2) * r * wheel];
  const ring = (x0: number, r0: number, x1: number, r1: number, look: Look) => {
    for (let i = 0; i < sides; i++) {
      const quad: [V3, V3, V3, V3] = [p(x0, r0, i), p(x0, r0, i + 1), p(x1, r1, i + 1), p(x1, r1, i)];
      if (side > 0) b.quad(quad[1], quad[0], quad[3], quad[2], look); else b.quad(...quad, look);
    }
  };
  ring(-0.02, 1, 0.004, 0.93, TYRE);
  ring(0.004, 0.93, -0.002, 0.68, TYRE);
  ring(-0.002, 0.68, -0.012, 0.61, RIM);
  ring(-0.012, 0.61, -0.075, 0.57, HUB);
  b.tube([outer - side * 0.09, wheel, z], [outer - side * 0.075, wheel, z], wheel * 0.57, 10, HUB, true);
  b.tube([outer - side * 0.075, wheel, z], [outer - side * 0.014, wheel, z], wheel * 0.17, 8, RIM, true, wheel * 0.13);
  for (let i = 0; i < 5; i++) {
    const spoke = (x: number, r: number, d: number) => p(x, r, (i / 5) * sides + d);
    const quad: [V3, V3, V3, V3] = [spoke(-0.014, 0.62, -0.75), spoke(-0.014, 0.62, 0.75), spoke(-0.03, 0.12, 2), spoke(-0.03, 0.12, -2)];
    if (side > 0) b.quad(quad[1], quad[0], quad[3], quad[2], RIM); else b.quad(...quad, RIM);
  }
}

function lamps(b: Builder, kind: CarKind, shape: Shape, length: number, zAt: (s: number) => number, sections: [number, number][][], coarse: boolean): void {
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
  flat(-grille, grille, low, up, false, UNDER);
  const { sill } = shape;
  flat(-w * (big ? 0.97 : 0.62), w * (big ? 0.97 : 0.62), sill + 0.02, sill + (big ? 0.17 : 0.13), false, TRIM);
  if (!coarse) {
    const bars = big ? 4 : 3;
    for (let i = 0; i < bars; i++) {
      const y = low + ((i + 0.5) / bars) * (up - low);
      b.box([-grille + 0.02, y - 0.012, front - 0.01], [grille - 0.02, y + 0.012, front + 0.014], kind === "pickup" ? CHROME : TRIM, "zxX");
    }
    for (const y of [low, up]) b.box([-grille - 0.015, y - 0.01, front - 0.01], [grille + 0.015, y + 0.01, front + 0.018], CHROME, "z");
    flat(-0.1, 0.1, sill + 0.245, sill + 0.285, false, LETTERS, 0.008);
  }
  flat(-0.15, 0.15, sill + 0.19, sill + 0.335, false, PLATE, 0.005);
  const rear = kind === "van" || kind === "suv" ? shape.deck.at(-2)![1] - 0.02 : shape.deck.at(-2)![1] - 0.05;
  flat(-0.16, 0.16, rear - 0.3, rear - 0.15, true, PLATE, 0.004);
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

/** Door gaps, handles, mirrors, wipers and the exhaust pipe. */
function details(b: Builder, kind: CarKind, shape: Shape, at: number[], sections: [number, number][][], zAt: (s: number) => number): void {
  const near = (s: number) => sections[at.reduce((best, v, k) => (Math.abs(v - s) < Math.abs(at[best]! - s) ? k : best), 0)]!;
  const mid = shape.pillars[0]!;
  const truckLike = kind !== "sedan" && kind !== "suv";
  const gaps = [shape.roof[0]![0] + 0.18, mid, ...(kind === "van" ? [3.5] : [kind === "pickup" || kind === "plow" ? 3.7 : shape.pillars.at(-1)! - 0.1])];
  for (const s of gaps) {
    const section = near(s);
    for (const side of [-1, 1]) {
      for (let j = 1; j < 4; j++) {
        const [[x0, y0], [x1, y1]] = [section[j]!, section[j + 1]!];
        const [p, q, r, t]: V3[] = [[side * (x0 + 0.003), y0, zAt(s) - 0.006], [side * (x0 + 0.003), y0, zAt(s) + 0.006], [side * (x1 + 0.003), y1, zAt(s) + 0.006], [side * (x1 + 0.003), y1, zAt(s) - 0.006]];
        if (side > 0) b.quad(q!, p!, t!, r!, UNDER); else b.quad(p!, q!, r!, t!, UNDER);
      }
    }
  }
  const belt = near(mid)[3]!;
  for (const side of [-1, 1]) {
    for (const s of gaps.slice(1)) {
      const x = side * (belt[0] + 0.012);
      b.box([Math.min(x, x + side * 0.02), belt[1] - 0.1, zAt(s - 0.07)], [Math.max(x, x + side * 0.02), belt[1] - 0.07, zAt(s - 0.23)], kind === "pickup" ? CHROME : kind === "plow" ? TRIM : PAINT);
    }
    const s = shape.roof[0]![0] + 0.42;
    const y = along(shape.deck, s) + 0.04;
    // Mirror: a rounded housing, flatter than it is high, with the glass facing back.
    const [x0, x1, r] = [side * (shape.half + 0.01), side * (shape.half + 0.19), truckLike ? 0.105 : 0.075];
    b.tube([side * shape.half * 0.9, y + r, zAt(s)], [x0, y + r, zAt(s)], 0.022, 5, TRIM);
    b.within(new Matrix4().makeTranslation(0, y + r, zAt(s)).scale(new Vector3(1, 1, 0.62)), () => {
      b.tube([x0, 0, 0], [x1, 0, 0], r, 8, truckLike ? TRIM : PAINT, true, r * 0.86);
      const [a, c] = side > 0 ? [x1 - 0.015, x0 + 0.015] : [x0 - 0.015, x1 + 0.015];
      b.quad([a, -r * 0.6, -r * 0.97], [c, -r * 0.6, -r * 0.97], [c, r * 0.6, -r * 0.97], [a, r * 0.6, -r * 0.97], GLASS);
    });
  }
  const cowl = shape.roof[0]!;
  for (const x of [-0.35, 0.25]) b.tube([x, cowl[1] + 0.05, zAt(cowl[0] + 0.03)], [x + 0.3, cowl[1] + 0.16, zAt(cowl[0] + 0.17)], 0.009, 4, TRIM);
  b.tube([-0.5, shape.sill - 0.02, zAt(sections.length ? at.at(-1)! - 0.2 : 0)], [-0.5, shape.sill - 0.02, zAt(at.at(-1)! + 0.02)], 0.03, 7, CHROME, true);
  if (kind === "suv") for (const x of [-0.58, 0.58]) b.tube([x, 1.71, zAt(2.3)], [x, 1.69, zAt(4)], 0.018, 5, TRIM);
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
