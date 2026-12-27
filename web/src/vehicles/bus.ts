import { seeded } from "../world/random";
import { passenger } from "./figures";
import { Builder, unswept, type Look, type V3, type Wiper } from "./mesh";

/*
 * City buses: a 12.2 m low-floor bus and an 18.3 m articulated one in two parts.
 * Origin of each part: its rear axle on the road; +z is forward, -x the right side, where the doors are.
 * Sizes are typical North American transit bus figures. The livery is a guess: white with a red sweep and black windows, no lettering.
 */

export type BusPart = "city" | "front" | "rear";

interface Shape {
  /** z of the front end, the back end, and the front axle or the joint. */
  nose: number;
  tail: number;
  wheels: number[];
  /** Doors on the right side: middle and width. */
  doors: [number, number][];
  open: { front: boolean; back: boolean };
  seats: number[];
  driver: boolean;
}

/** Distances used to place each part on the road: rear axle to front axle, or to the joint. */
export const BUS = {
  city: { base: 6.2, nose: 8.75, tail: -3.45 },
  front: { base: 5.9, nose: 8.5, tail: -2.1 },
  /** The rear part hangs on the joint, 1.75 m behind the front part's rear axle. */
  rear: { base: 4.75, nose: 4.4, tail: -3 },
  joint: -1.75,
};

const SHAPES: Record<BusPart, Shape> = {
  city: { nose: 8.75, tail: -3.45, wheels: [6.2, 0], doors: [[7.55, 1.15], [1.75, 1.3]], open: { front: false, back: false }, seats: [4.6, 3.8, 3, 0.4, -0.5, -1.4, -2.3], driver: true },
  front: { nose: 8.5, tail: -2.1, wheels: [5.9, 0], doors: [[7.3, 1.15], [1.75, 1.3]], open: { front: false, back: true }, seats: [4.4, 3.6, 2.9, 0.2, -0.7], driver: true },
  rear: { nose: 4.4, tail: -3, wheels: [0], doors: [[2, 1.3]], open: { front: true, back: false }, seats: [3.6, 0.6, -0.4, -1.4, -2.2], driver: false },
};

/** Middle of each door on the right side, metres from the part's rear axle. */
export const busDoors = (part: BusPart) => SHAPES[part].doors.map(([middle]) => middle);

const M = (tint: number, rough: number, metal = 0, more: Partial<Look> = {}): Look => ({ tint, rough, metal, ...more });
const WHITE = M(0xe2e3e0, 0.32, 0.05, { dirt: 0.04 });
const RED = M(0xb3131f, 0.32, 0.05, { dirt: 0.04 });
const LOWER = M(0x6f7174, 0.45, 0.1, { dirt: 0.08 });
const BLACK = M(0x0c0e11, 0.14, 0.1, { dirt: 0.03 });
const TRIM = M(0x17191c, 0.6, 0, { dirt: 0.03 });
const ROOF = M(0xc9cbc9, 0.55, 0, { dirt: 0.08 });
const UNDER = M(0x0e0e0f, 0.95, 0, { open: 0.1, dirt: 0.08 });
const TYRE = M(0x17171a, 0.92, 0, { open: 0.5, dirt: 0.03 });
const RIM = M(0x8f9294, 0.45, 0.7, { open: 0.6, dirt: 0.06 });
const FLOOR = M(0x3e4043, 0.8, 0, { open: 0.4, lamp: [2, 0.12] });
const LINING = M(0xcfcdc5, 0.6, 0, { open: 0.55, lamp: [2, 0.2] });
const SEAT = M(0x2c4270, 0.95, 0, { open: 0.4, lamp: [2, 0.2] });
const POLE = M(0xd8a21c, 0.35, 0.3, { open: 0.5, lamp: [2, 0.2] });
const LAMP = M(0xfff3dc, 0.5, 0, { lamp: [2, 1] });
const HEAD = M(0xfff4e2, 0.15, 0, { lamp: [0, 1] });
const TAIL = M(0xc3120c, 0.25, 0, { lamp: [1, 1] });
const LENS = M(0x1b1e21, 0.08, 0.3);
const CHROME = M(0xb8bcc0, 0.2, 0.9);
const AMBER = M(0xd9821c, 0.3, 0, { lamp: [0, 0.12] });
const GLASS = M(0x28343a, 0.05, 0, { dirt: 1 });
const [IN, OUT]: Look[][] = [BLACK, TRIM].map((look) => [{ ...look, slide: [1, 0] }, { ...look, slide: [-1, 0] }]) as [Look[], Look[]];
const PANES: Look[] = [{ ...GLASS, slide: [1, 0] }, { ...GLASS, slide: [-1, 0] }];

const HALF = 1.28;
const WHEEL = 0.48;
const ARCH = 0.56;
const FLOOR_Y = 0.4;
const ROWS: [width: number, y: number][] = [[0.97, 0.3], [0.995, 0.62], [1, 0.98], [1, 1.06], [0.99, 2.36], [0.985, 2.62], [0.96, 2.86], [0.86, 3], [0.5, 3.08], [0, 3.1]];
const [SILL, HEAD_ROW] = [3, 4];
/** The front end seen from above: metres from the middle and back from the nose. */
const NOSE: [x: number, back: number][] = [[0, 0], [0.7, 0.02], [1.05, 0.1], [1.22, 0.28], [HALF, 0.55]];
const WIPERS: Wiper[] = [-1.02, 0.02].map((x) => ({ x, up: 0.07, reach: 0.96, swing: 1.65 }));

export function bus(part: BusPart, warm = false): { body: Builder; glass: Builder } {
  const shape = SHAPES[part];
  const [body, glass] = [new Builder(), new Builder()];
  const right = columns(shape, true);
  const left = columns(shape, false);
  for (const [list, side] of [[left, 1], [right, -1]] as const) {
    const at = (k: number, j: number): V3 => {
      const { x, z } = list[k]!;
      const [w, y] = ROWS[j]!;
      let low = y;
      if (j < 3) for (const wheel of shape.wheels) if (Math.abs(z - wheel) < ARCH && x === HALF) low = Math.max(y, WHEEL + Math.sqrt(ARCH ** 2 - (z - wheel) ** 2) + j * 0.015);
      const back = z > shape.nose - 0.6 && !shape.open.front ? Math.max(0, (y - 1) * 0.06) : 0;
      return [side * x * w, low, z - back];
    };
    const paint = (k: number, j: number): Look | null => {
      const { kind, z } = list[k]!;
      if (kind === "door" && j >= 1 && j < 5) return null;
      if (j >= 7) return ROOF;
      if (j === 6) return WHITE;
      if (kind === "nose") return j >= SILL && j < HEAD_ROW ? null : j >= 4 ? BLACK : j === 0 ? LOWER : j === 1 ? RED : WHITE;
      if (kind === "tail") return j === 0 ? LOWER : j < 3 ? RED : j < 5 ? BLACK : RED;
      if (j === HEAD_ROW) return BLACK;
      if (j === SILL) return kind === "window" ? null : BLACK;
      if (j === 0) return LOWER;
      // The red sweep rises towards the back.
      return j === 1 ? RED : part !== "front" && z < -0.7 ? RED : WHITE;
    };
    // Seen from the right side the columns run the other way, so faces keep pointing outwards.
    const turn = (k: number) => (side > 0 ? k : list.length - 1 - k);
    body.sheet(list.length, ROWS.length, (k, j) => at(turn(k), j), (k, j) => paint(side > 0 ? k : turn(k) - 1, j));
    glass.sheet(list.length, ROWS.length, (k, j) => {
      const [x, y, z] = at(turn(k), j);
      return [x * 0.985, y, z];
    }, (k, j) => {
      const c = side > 0 ? k : turn(k) - 1;
      return j === SILL && paint(c, j) === null && list[c]!.kind !== "door" && list[c]!.kind !== "nose" ? GLASS : null;
    });
  }
  if (!shape.open.front) glass.screen(22, 8, (u, v) => windscreen(shape.nose, u * 2 - 1, v), GLASS, (p) => unswept(WIPERS, p[0], p[1] - ROWS[SILL]![1]));
  doors(shape, body, glass);
  ends(shape, body);
  inside(shape, body, part, warm);
  for (const z of shape.wheels) wheels(body, z, z !== 0);
  return { body, glass };
}

/** A point on the windscreen: `across` from -1 to 1 between the front corners, `v` from its foot to its top. */
function windscreen(nose: number, across: number, v: number): V3 {
  const [[w0, y0], [w1, y1]] = [ROWS[SILL]!, ROWS[HEAD_ROW]!];
  const y = y0 + (y1 - y0) * v;
  return [across * HALF * (w0 + (w1 - w0) * v) * 0.985, y, nose - curve(Math.abs(across) * HALF) - (y - 1) * 0.06];
}

/** How far the front end has curved back, `x` metres from its middle. */
function curve(x: number): number {
  const i = Math.max(1, NOSE.findIndex(([edge]) => edge >= x - 1e-6));
  const [[x0, b0], [x1, b1]] = [NOSE[i - 1]!, NOSE[i]!];
  return b0 + ((b1 - b0) * (x - x0)) / (x1 - x0);
}

interface Column { x: number; z: number; kind: "nose" | "wall" | "window" | "door" | "tail" }

/** Cuts along one side, front to back. `kind` describes the part behind each cut. */
function columns(shape: Shape, right: boolean): Column[] {
  const out: Column[] = [];
  const { nose, tail, open } = shape;
  if (!open.front) for (const [x, back] of NOSE.slice(0, -1)) out.push({ x, z: nose - back, kind: "nose" });
  const start = open.front ? nose : nose - 0.55;
  const end = open.back ? tail : tail + 0.35;
  const cuts = new Map<number, Column["kind"]>([[start, "wall"], [end, open.back ? "wall" : "tail"]]);
  const doors = right ? shape.doors : [];
  for (const [mid, wide] of doors) {
    cuts.set(mid + wide / 2, "door");
    cuts.set(mid - wide / 2, "wall");
  }
  // Windows fill the rest, about 1.5 m each with thin posts between.
  const edges = [start - 0.12, ...doors.flatMap(([mid, wide]) => [mid + wide / 2 + 0.08, mid - wide / 2 - 0.08]), open.back ? end + 0.12 : end + 0.9];
  for (let i = 0; i < edges.length; i += 2) {
    const [from, to] = [edges[i]!, edges[i + 1]!];
    if (from - to < 0.5) continue;
    const count = Math.max(1, Math.round((from - to) / 1.5));
    const step = (from - to) / count;
    for (let k = 0; k < count; k++) {
      cuts.set(from - k * step, "window");
      cuts.set(from - (k + 1) * step + 0.07, "wall");
    }
  }
  const kinds = [...cuts].sort((p, q) => q[0] - p[0]);
  const all = new Map(kinds);
  for (const wheel of shape.wheels) for (let i = 0; i <= 8; i++) {
    const z = wheel + ARCH * Math.cos((i / 8) * Math.PI);
    if (kinds.some(([c]) => Math.abs(c - z) < 0.02)) continue;
    all.set(z, kinds.findLast(([c]) => c > z)?.[1] ?? "wall");
  }
  for (const [z, kind] of [...all].sort((p, q) => q[0] - p[0])) out.push({ x: HALF, z, kind });
  if (!open.back) for (const [x, z] of [[1.24, tail + 0.12], [1.1, tail + 0.02], [0, tail]] as const) out.push({ x, z, kind: "tail" });
  return out;
}

/** Two leaves per door, sliding apart just outside the skin. */
function doors(shape: Shape, body: Builder, glass: Builder): void {
  const [y0, y1] = [FLOOR_Y + 0.02, ROWS[5]![1]];
  for (const [mid, wide] of shape.doors) {
    const half = wide / 2;
    [[mid - half, mid - 0.005, 1], [mid + 0.005, mid + half, 0]].forEach(([z0, z1, way]) => {
      const bar = (ya: number, yb: number, za: number, zb: number, look: Look) => body.box([-HALF - 0.03, ya, za], [-HALF + 0.02, yb, zb], look);
      const frame = IN[way!]!;
      bar(y0, y0 + 0.16, z0!, z1!, frame);
      bar(y1 - 0.14, y1, z0!, z1!, frame);
      bar(y0 + 0.16, y1 - 0.14, z0!, z0! + 0.06, frame);
      bar(y0 + 0.16, y1 - 0.14, z1! - 0.06, z1!, frame);
      const x = -HALF - 0.012;
      glass.quad([x, y0 + 0.16, z0! + 0.06], [x, y0 + 0.16, z1! - 0.06], [x, y1 - 0.14, z1! - 0.06], [x, y1 - 0.14, z0! + 0.06], PANES[way!]!);
      const pole = way ? z1! - 0.1 : z0! + 0.1;
      body.tube([-HALF + 0.05, 0.9, pole], [-HALF + 0.05, 1.8, pole], 0.014, 5, OUT[way!]!);
    });
    body.box([-HALF - 0.02, FLOOR_Y - 0.05, mid - half], [-HALF + 0.1, FLOOR_Y, mid + half], M(0xc9a020, 0.7), "X");
  }
}

function ends(shape: Shape, b: Builder): void {
  const { nose, tail, open } = shape;
  if (open.front || open.back) {
    // Bellows, drawn by the front part so that both parts keep their own rigid shape.
    const z = open.front ? nose : tail;
    const out = open.front ? 1 : -1;
    for (const x of [-1, 1]) b.box([x > 0 ? 0.6 : -1.26, FLOOR_Y - 0.1, z - 0.04], [x > 0 ? 1.26 : -0.6, 2.75, z + 0.04], TRIM);
    b.box([-1.26, 2.3, z - 0.04], [1.26, 2.98, z + 0.04], TRIM);
    if (open.back) {
      const rings = 6;
      const ring = (i: number): V3[] => {
        const g = i % 2 ? 1.02 : 0.97;
        return [[1.24 * g, 0.42], [1.24 * g, 2.8], [1, 3 * g], [-1, 3 * g], [-1.24 * g, 2.8], [-1.24 * g, 0.42]].map(([x, y]): V3 => [x!, y!, z + out * (0.02 + i * 0.11)]);
      };
      const rubber = M(0x202224, 0.88, 0, { dirt: 0.04 });
      for (let i = 0; i < rings; i++) {
        const [p, q] = [ring(i), ring(i + 1)];
        for (let k = 0; k < 5; k++) b.quad(p[k]!, p[k + 1]!, q[k + 1]!, q[k]!, rubber);
      }
    }
  }
  if (!open.front) {
    for (const side of [-1, 1]) {
      // Two round lamps with chrome rings in a dark housing that follows the curve.
      for (const x of [0.74, 0.94]) for (const [r, lift, look] of [[0.092, 0.014, CHROME], [0.074, 0.02, HEAD]] as const) {
        const rim = (i: number): V3 => {
          const [dx, dy] = [Math.cos((i / 12) * Math.PI * 2) * r, Math.sin((i / 12) * Math.PI * 2) * r];
          return [side * x + dx, 0.75 + dy, nose - curve(Math.abs(side * x + dx)) + lift];
        };
        for (let i = 1; i < 11; i++) b.triangle(rim(0), rim(i), rim(i + 1), look);
      }
      b.box([side > 0 ? 1.12 : -1.24, 2.88, nose - 0.45], [side > 0 ? 1.24 : -1.12, 2.93, nose - 0.35], AMBER);
      // Mirror on an arm in front of the corner.
      b.tube([side * 1.15, 2.4, nose - 0.2], [side * 1.45, 2.25, nose + 0.12], 0.018, 5, TRIM);
      b.box([side * 1.45 - 0.1, 1.85, nose + 0.08], [side * 1.45 + 0.1, 2.25, nose + 0.16], TRIM);
    }
    const housing = [0.6, 0.7, 0.88, 1.05, 1.09, 1.19];
    b.sheet(housing.length, 2, (k, j) => [housing[k]!, 0.63 + j * 0.24, nose - curve(housing[k]!) + 0.008], (k) => (k === 4 ? AMBER : LENS), true);
    // The bumper wraps round the corners and has a rounded edge.
    const bumper: [y: number, out: number][] = [[0.27, 0], [0.31, 0.05], [0.5, 0.06], [0.55, 0.035], [0.56, -0.02]];
    b.sheet(NOSE.length, bumper.length, (k, j) => [NOSE[k]![0] + (k > 2 ? bumper[j]![1] * 0.5 : 0), bumper[j]![0], nose - NOSE[k]![1] + bumper[j]![1] * (k > 2 ? 0.5 : 1)], () => TRIM, true);
    // At rest the wipers lie along the foot of the windscreen: an arm, and the blade on its outer half.
    for (const w of WIPERS) {
      const on = (out: number, lift: number): V3 => {
        const [x, y, z] = windscreen(nose, (w.x + out) / HALF, (w.up + out * 0.06) / (ROWS[HEAD_ROW]![1] - ROWS[SILL]![1]));
        return [x, y, z + lift];
      };
      b.tube(on(0, 0.03), on(w.reach * 0.6, 0.055), 0.013, 5, TRIM);
      b.tube(on(w.reach * 0.22, 0.025), on(w.reach, 0.025), 0.011, 4, BLACK);
    }
    // Bicycle rack folded up against the front.
    for (const y of [0.62, 0.95]) b.tube([-0.7, y, nose + 0.12], [0.7, y, nose + 0.12], 0.02, 5, TRIM);
    for (const x of [-0.7, 0, 0.7]) b.tube([x, 0.5, nose + 0.05], [x, 0.98, nose + 0.12], 0.018, 5, TRIM);
  }
  if (!open.back) {
    for (const side of [-1, 1]) for (const [y, look] of [[0.92, TAIL], [1.12, TAIL], [1.32, AMBER]] as const) b.box([side * 1.03 - 0.08, y - 0.08, tail - 0.015], [side * 1.03 + 0.08, y + 0.08, tail + 0.1], look, "Z");
    b.box([-1.18, 0.32, tail - 0.06], [1.18, 0.58, tail + 0.2], TRIM, "Z");
    // Engine grille.
    for (let i = 0; i < 7; i++) b.box([-0.75, 0.75 + i * 0.09, tail - 0.012], [0.75, 0.79 + i * 0.09, tail], TRIM, "Z");
  }
  // Roof units.
  b.box([-0.8, 3.05, tail + 0.9], [0.8, 3.32, tail + 2.9], ROOF, "y");
}

function inside(shape: Shape, b: Builder, part: BusPart, warm: boolean): void {
  const random = seeded(part.length * 31 + 5);
  const [z0, z1] = [shape.tail + (shape.open.back ? 0 : 0.15), shape.nose - (shape.open.front ? 0 : 0.35)];
  b.quad([-1.22, FLOOR_Y, z1], [1.22, FLOOR_Y, z1], [1.22, FLOOR_Y, z0], [-1.22, FLOOR_Y, z0], FLOOR);
  b.quad([-1.2, 2.6, z0], [1.2, 2.6, z0], [1.2, 2.6, z1 - 0.6], [-1.2, 2.6, z1 - 0.6], LINING);
  for (const x of [-0.6, 0.6]) b.quad([x - 0.08, 2.59, z0 + 0.3], [x + 0.08, 2.59, z0 + 0.3], [x + 0.08, 2.59, z1 - 0.9], [x - 0.08, 2.59, z1 - 0.9], LAMP);
  // Lining below the windows, and the underside.
  b.quad([1.23, FLOOR_Y, z0], [1.23, FLOOR_Y, z1], [1.23, 1.05, z1], [1.23, 1.05, z0], LINING);
  const gaps = [z1, ...shape.doors.flatMap(([mid, wide]) => [mid + wide / 2, mid - wide / 2]), z0];
  for (let i = 0; i < gaps.length; i += 2) b.quad([-1.23, FLOOR_Y, gaps[i]!], [-1.23, FLOOR_Y, gaps[i + 1]!], [-1.23, 1.05, gaps[i + 1]!], [-1.23, 1.05, gaps[i]!], LINING);
  b.box([-1.18, 0.26, z0], [1.18, FLOOR_Y - 0.02, z1], UNDER, "Y");
  if (!shape.open.back) b.quad([-1.2, FLOOR_Y, z0], [1.2, FLOOR_Y, z0], [1.2, 2.6, z0], [-1.2, 2.6, z0], LINING);
  for (const wheel of shape.wheels) for (const side of [-1, 1]) b.box([side > 0 ? 0.72 : -1.22, FLOOR_Y, wheel - 0.6], [side > 0 ? 1.22 : -0.72, 1.1, wheel + 0.6], LINING, "y");
  for (const z of shape.seats) {
    const raised = z < 0.3 ? 0.35 : 0;
    for (const side of [-1, 1]) {
      if (side < 0 && shape.doors.some(([mid, wide]) => Math.abs(z - mid) < wide / 2 + 0.3)) continue;
      const [x0, x1] = side > 0 ? [0.34, 1.18] : [-1.18, -0.34];
      const y = FLOOR_Y + raised;
      if (raised) b.box([x0, FLOOR_Y, z - 0.4], [x1, y, z + 0.4], LINING, "y");
      b.box([x0, y + 0.4, z - 0.2], [x1, y + 0.48, z + 0.22], SEAT);
      b.box([x0, y + 0.46, z - 0.26], [x1, y + 1.02, z - 0.2], SEAT, "y");
      for (const x of [0.55, 0.98]) if (random() < 0.33) passenger(b, side * x, y, z, 0, false, random, warm);
    }
  }
  for (const [mid] of shape.doors) for (const x of [-0.75, 0.3]) b.tube([x, FLOOR_Y, mid - 0.7], [x, 2.6, mid - 0.7], 0.018, 6, POLE);
  for (const x of [-0.42, 0.42]) b.tube([x, 2.15, z0 + 0.4], [x, 2.15, z1 - 1.6], 0.016, 5, POLE);
  if (shape.driver) {
    b.box([0.1, FLOOR_Y, z1 - 0.35], [1.2, 1.1, z1 - 0.05], TRIM, "y");
    const wheel = (i: number): V3 => [0.62 + Math.cos((i / 10) * Math.PI * 2) * 0.22, 1.15 + Math.sin((i / 10) * Math.PI * 2) * 0.1, z1 - 0.46 + Math.sin((i / 10) * Math.PI * 2) * 0.19];
    for (let i = 0; i < 10; i++) b.tube(wheel(i), wheel(i + 1), 0.017, 3, TRIM);
    b.tube([0.62, 0.8, z1 - 0.3], [0.62, 1.15, z1 - 0.46], 0.03, 5, TRIM);
    b.box([0.36, 0.85, z1 - 1.25], [0.88, 0.95, z1 - 0.8], SEAT);
    b.box([0.36, 0.95, z1 - 1.32], [0.88, 1.65, z1 - 1.24], SEAT);
    passenger(b, 0.62, 0.45, z1 - 1.02, 0, false, seeded(8), warm);
  }
}

function wheels(b: Builder, z: number, steered: boolean): void {
  for (const side of [-1, 1]) {
    const [x0, x1] = [side * (steered ? 0.96 : 0.72), side * 1.25];
    b.tube([x0, WHEEL, z], [x1, WHEEL, z], WHEEL, 18, TYRE, true);
    const face = x1 + side * 0.004;
    // Front hubs bulge out, rear ones are dished.
    b.tube([x1, WHEEL, z], [face, WHEEL, z], 0.29, 14, RIM, true);
    b.tube([face, WHEEL, z], [face + side * (steered ? 0.06 : 0.02), WHEEL, z], 0.13, 10, RIM, true);
    b.tube([x0, WHEEL, z], [x0 - side * 0.02, WHEEL, z], WHEEL, 10, UNDER, true);
    // Lining of the wheel arch.
    for (let i = 0; i < 8; i++) {
      const p = (k: number, x: number): V3 => [x, WHEEL + Math.sin((k / 8) * Math.PI) * ARCH, z + Math.cos((k / 8) * Math.PI) * ARCH];
      const [a, c, d, e] = [p(i, side * 0.6), p(i + 1, side * 0.6), p(i + 1, side * 1.26), p(i, side * 1.26)];
      if (side > 0) b.quad(a, e, d, c, UNDER); else b.quad(a, c, d, e, UNDER);
    }
  }
}

/** Plain bus for more than about 70 m away, 12.2 m long around z = 0. Shorter parts are drawn squeezed. */
export function farBus(): Builder {
  const b = new Builder();
  const window: Look = { ...BLACK, lamp: [2, 0.3] };
  const heights: [number, number][] = [[0.97, 0.35], [1, 0.62], [1, 1.04], [0.99, 2.4], [0.98, 2.62], [0.9, 2.98], [0, 3.1]];
  const looks = [LOWER, RED, WHITE, window, BLACK, WHITE, ROOF];
  const outline: [number, number][] = [[0, 6.1], [1, 6], [HALF, 5.6], [HALF, 2], [HALF, -2], [HALF, -5.8], [1.15, -6.05], [0, -6.1]];
  b.sheet(outline.length, heights.length, (k, j) => [outline[k]![0] * heights[j]![0], heights[j]![1], outline[k]![1]], (k, j) => (k >= 4 && j > 0 && j < 3 ? RED : looks[j]!), true);
  b.quad([-1.2, 0.35, 6], [1.2, 0.35, 6], [1.2, 0.35, -6], [-1.2, 0.35, -6], UNDER);
  for (const z of [3.5, -2.7]) for (const side of [-1, 1]) b.tube([side * 1.0, WHEEL, z], [side * 1.3, WHEEL, z], WHEEL, 8, TYRE, true);
  for (const side of [-1, 1]) {
    b.box([side * 0.93 - 0.17, 0.66, 5.9], [side * 0.93 + 0.17, 0.86, 6.12], HEAD, "z");
    b.box([side * 1.03 - 0.08, 0.84, -6.13], [side * 1.03 + 0.08, 1.2, -5.9], TAIL, "Z");
  }
  return b;
}
