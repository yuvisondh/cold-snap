import { seeded } from "../world/random";
import { board, passenger, type Passenger } from "./figures";
import { Builder, INDOORS, unswept, type Look, type V3, type Wiper } from "./mesh";

/*
 * Half a light-rail car, from the joint in the middle (z = 0) to the cab (+z). y = 0 is the rail top, -x is the right side.
 * A car is two of these back to back with a short bellows piece between them, so it bends in curves like the real one.
 *
 * Sizes from the makers' public figures: Siemens S200 26 m and SD-160 24.8 m long over couplers, 2.65 m wide.
 * Shapes and colours follow Wikimedia Commons photos ("Calgary S200.jpg", "CT SD160 refurb.jpg"), without any lettering or logo.
 */

export type TrainKind = "s200" | "sd160";

const M = (tint: number, rough: number, metal = 0, more: Partial<Look> = {}): Look => ({ tint, rough, metal, ...more });
const WHITE = M(0xe4e4df, 0.32, 0.05, { dirt: 0.07 });
const RED = M(0xb3131f, 0.3, 0.05, { dirt: 0.06 });
const SKIRT = M(0x8f8676, 0.42, 0.25, { dirt: 0.17 });
const BLACK = M(0x0b0d10, 0.12, 0.1);
const TRIM = M(0x17191c, 0.55);
const ROOF = M(0x8d9092, 0.7, 0.2, { dirt: 0.14 });
const UNDER = M(0x1b1a19, 0.9, 0.2, { open: 0.15, dirt: 0.22 });
const WHEEL = M(0x54504b, 0.5, 0.7, { open: 0.3, dirt: 0.14 });
/** Inside surfaces carry a little of the ceiling light themselves, because no lamp in the game lights a moving cabin. */
const FLOOR = M(0x46494d, 0.8, 0, { open: INDOORS, lamp: [2, 0.12] });
const LINING = M(0xd6d6d2, 0.6, 0, { open: INDOORS, lamp: [2, 0.2] });
const SEAT = M(0x26395c, 0.95, 0, { open: INDOORS, lamp: [2, 0.2] });
const POLE = M(0xd8a21c, 0.35, 0.3, { open: INDOORS, lamp: [2, 0.2] });
const DESK = M(0x17191c, 0.55, 0, { open: INDOORS });
const STEEL = M(0x9b9fa2, 0.35, 0.8);
const LAMP = M(0xfff3dc, 0.5, 0, { lamp: [2, 1] });
const HEAD = M(0xfff4e2, 0.2, 0, { lamp: [0, 1] });
const TAIL = M(0xe0140c, 0.25, 0, { lamp: [1, 1] });
const CHROME = M(0xb9bdc1, 0.18, 1);
const AMBER = M(0xc05a08, 0.25);
const GLASS = M(0x28343a, 0.05, 0, { dirt: 1 });
/** The driver's cab is dark, so that the windscreen does not mirror it. */
const CAB = M(0x34373b, 0.8, 0, { open: INDOORS, lamp: [2, 0.03] });
const WIPERS: Wiper[] = [-0.98, 0.04].map((x) => ({ x, up: 0.07, reach: 0.9, swing: 1.65 }));

/** Slide directions for door leaves: metres are set per vehicle, the sign says which way this leaf goes. */
const leafLook = (look: Look, right: boolean, way: 1 | -1): Look => ({ ...look, slide: right ? [way, 0] : [0, way] });
const LEAVES = new Map<Look, Look[]>();
/** The same look object for the same leaf, so that corners are shared. */
function leaf(look: Look, right: boolean, way: 1 | -1): Look {
  const four = LEAVES.get(look) ?? [leafLook(look, true, 1), leafLook(look, true, -1), leafLook(look, false, 1), leafLook(look, false, -1)];
  LEAVES.set(look, four);
  return four[(right ? 0 : 2) + (way === 1 ? 0 : 1)]!;
}

interface Shape {
  /** Joint to coupler face. */
  length: number;
  /** Half the nose seen from above, from the middle of the front to where the straight side begins. */
  nose: [x: number, z: number][];
  /** Height rows from skirt to roof: share of the half width, height, metres the middle of the front leans back. */
  rows: [width: number, y: number, back: number][];
  /** Row numbers of the window band, the door opening and the red roof edge. */
  sill: number;
  head: number;
  doorFrom: number;
  doorTo: number;
  roofEdge: number;
  /** Nose columns the windscreen covers, from the middle outwards. */
  screen: number;
  /** Where the wall behind the driver stands. */
  cab: number;
  /** Lower left corner of the destination sign, and its size. */
  sign: { y: number; z: number; width: number; height: number };
  /** Along the side, from the cab back to the joint: where each part ends and what it is. */
  side: [z: number, kind: "wall" | "window" | "door" | "cabWindow"][];
  seats: number[];
}

const HALF_WIDTH = 1.325;
const FLOOR_Y = 0.98;

const S200: Shape = {
  length: 13,
  nose: [[0, 12.72], [0.55, 12.68], [0.95, 12.5], [1.2, 12.1], [1.3, 11.5], [1.325, 10.9]],
  rows: [[0.93, 0.36, 0.3], [0.985, 0.62, 0.08], [1, 0.98, 0], [1, 1.2, 0], [1, 1.66, 0.06], [0.985, 2.3, 0.25], [0.955, 2.93, 0.5], [0.93, 3.1, 0.62], [0.86, 3.34, 0.85], [0.68, 3.5, 1.2], [0.35, 3.57, 1.5], [0, 3.59, 1.7]],
  sill: 4, head: 6, doorFrom: 2, doorTo: 6, roofEdge: 7, screen: 4, cab: 10.5, sign: { y: 2.62, z: 12.21, width: 1.2, height: 0.17 },
  side: [[10.4, "wall"], [9, "door"], [8.85, "wall"], [7.65, "window"], [7.55, "wall"], [6.35, "window"], [6.25, "wall"], [5.05, "window"], [4.9, "wall"], [3.5, "door"], [3.35, "wall"], [2.05, "window"], [1.95, "wall"], [0.65, "window"], [0.32, "wall"]],
  seats: [1.2, 2.1, 5.5, 6.3, 7.1, 7.9],
};

const SD160: Shape = {
  length: 12.4,
  nose: [[0, 12.1], [0.7, 12.06], [1.12, 11.92], [1.26, 11.7], [1.325, 11.3]],
  rows: [[0.95, 0.38, 0.12], [1, 0.72, 0.03], [1, 0.98, 0], [1, 1.2, 0], [1, 1.62, 0.02], [0.995, 2.15, 0.06], [0.985, 2.68, 0.12], [0.97, 3.02, 0.17], [0.9, 3.28, 0.3], [0.7, 3.45, 0.55], [0.36, 3.52, 0.75], [0, 3.54, 0.8]],
  sill: 4, head: 6, doorFrom: 2, doorTo: 6, roofEdge: 7, screen: 2, cab: 10.15, sign: { y: 2.76, z: 11.99, width: 1.3, height: 0.19 },
  side: [[11.1, "wall"], [10.3, "cabWindow"], [10, "wall"], [8.7, "door"], [8.4, "wall"], [7.35, "window"], [7.05, "wall"], [6, "window"], [5.7, "wall"], [4.75, "window"], [4.5, "wall"], [3.2, "door"], [2.9, "wall"], [1.85, "window"], [1.55, "wall"], [0.6, "window"], [0.3, "wall"]],
  seats: [1.1, 2, 5.2, 6, 6.8, 7.6],
};

const SHAPES: Record<TrainKind, Shape> = { s200: S200, sd160: SD160 };
export const carLength = (kind: TrainKind) => SHAPES[kind].length * 2;
/** Middle of each door along one half, metres from the joint. */
export const trainDoors = (kind: TrainKind) => {
  const { side } = SHAPES[kind];
  return side.flatMap(([z, part], i) => (part === "door" ? [(z + side[i - 1]![0]) / 2] : []));
};
export const trainSign = (kind: TrainKind) => SHAPES[kind].sign;
/** Where the driver sits, from the joint. */
export const trainSeat = (kind: TrainKind): V3 => [0, 1.45, SHAPES[kind].cab + 0.45];
/** Distance from the joint to the wheel set under the cab end. */
export const TRUCK = 8.7;

/** Height of the red band's upper edge along the side: it swells behind the cab and again over the joint. */
const swoosh = (z: number) => 1.1 + 0.34 * Math.exp(-(((z - 10.6) / 2.6) ** 2)) + 0.24 * Math.exp(-(((z - 0.4) / 1.9) ** 2));

/** `full` is the share of the usual passengers on board. `close` makes the body with rounder people, for a visitor at the window. */
export function trainHalf(kind: TrainKind, warm = false, full = 1): { body: Builder; close: () => Builder; glass: Builder; far: Builder } {
  const shape = SHAPES[kind];
  const [body, glass, far] = [new Builder(), new Builder(), new Builder()];
  shell(kind, shape, body, glass);
  const people = inside(shape, body, warm, full);
  underneath(shape, body);
  farShell(kind, shape, far);
  return { body: board(body.copy(), people), close: () => board(body, people, true), glass, far };
}

function columnsOf(shape: Shape): { x: number; z: number; kind: string }[] {
  // `kind` describes the part between this column and the next one.
  const nose = shape.nose.map(([x, z], i) => ({ x, z, kind: i < shape.nose.length - 1 ? "nose" : shape.side[0]![1] as string }));
  return [...nose, ...shape.side.map(([z], i) => ({ x: HALF_WIDTH, z, kind: shape.side[i + 1]?.[1] ?? "end" }))];
}

function shell(kind: TrainKind, shape: Shape, body: Builder, glass: Builder): void {
  const columns = columnsOf(shape);
  const { rows } = shape;
  const straight = shape.nose.at(-1)![1];
  const deep = shape.nose[0]![1] - straight;
  const at = (k: number, j: number): V3 => {
    const { x, z } = columns[k]!;
    const [width, y, back] = rows[j]!;
    const lifted = j === 3 ? swoosh(z) : y;
    return [x * width, lifted, z > straight ? straight + (z - straight) * (1 - back / deep) : z];
  };
  const s200 = kind === "s200";
  const paint = (k: number, j: number): Look | null => {
    const part = columns[k]!.kind;
    if (part === "door" && j >= shape.doorFrom && j < shape.doorTo) return null;
    if (j >= shape.roofEdge + 2) return part === "nose" || !s200 ? (j < shape.roofEdge + 3 ? RED : s200 ? RED : ROOF) : ROOF;
    if (j >= shape.roofEdge) return RED;
    if (j < 2) return SKIRT;
    if (part === "nose") {
      if (s200) {
        // Black mask with the windscreen, framed in red at the corners.
        if (k < 3) return j >= shape.sill && j < shape.head ? null : BLACK;
        if (j >= shape.sill && j < shape.head) return k < shape.screen ? null : RED;
        return j === 2 ? RED : j < shape.sill ? WHITE : BLACK;
      }
      if (j >= shape.sill && j < shape.head && k < shape.screen) return null;
      if (j >= shape.head && k < shape.screen) return BLACK;
      return j === 2 ? RED : WHITE;
    }
    if (j === 2) return RED;
    if (j >= shape.sill && j < shape.head) {
      if (part === "window" || part === "cabWindow") return null;
      return s200 ? BLACK : WHITE;
    }
    if (j === shape.head) return s200 ? BLACK : WHITE;
    return WHITE;
  };
  body.sheet(columns.length, rows.length, at, paint, true);
  // Glass fills the openings that are not doors, a finger's width behind the skin.
  glass.sheet(columns.length, rows.length, (k, j) => {
    const [x, y, z] = at(k, j);
    return [x - 0.02, y, z];
  }, (k, j) => (columns[k]!.kind !== "nose" && columns[k]!.kind !== "door" && j >= shape.sill && j < shape.head && paint(k, j) === null ? GLASS : null), true);
  const pane = windscreen(shape, at);
  const foot = rows[shape.sill]![1];
  glass.screen(22, 8, (u, v) => pane((u * 2 - 1) * shape.nose[shape.screen]![0], v * (rows[shape.head]![1] - foot)), GLASS, (p) => unswept(WIPERS, p[0], p[1] - foot));
  for (const w of WIPERS) body.wiper(w, pane, TRIM, BLACK);

  // The cab's own floor, walls and ceiling.
  for (let k = 0; columns[k]!.z > shape.cab; k++) {
    for (let j = shape.doorFrom; j < shape.head; j++) {
      if (paint(k, j) === null) continue;
      const [a, b, c, d] = [at(k, j), at(k + 1, j), at(k + 1, j + 1), at(k, j + 1)].map(([x, y, z]): V3 => [x * 0.965, y, z - (columns[k]!.kind === "nose" ? 0.05 : 0)]) as [V3, V3, V3, V3];
      const other = ([x, y, z]: V3): V3 => [-x, y, z];
      body.quad(b, a, d, c, CAB);
      body.quad(other(a), other(b), other(c), other(d), CAB);
    }
    for (const [j, way] of [[shape.doorFrom, -1], [shape.head, 1]] as const) {
      const [[x0, y, z0], [x1, , z1]] = [at(k, j), at(k + 1, j)];
      body.quad([-x1 * way, y, z1], [x1 * way, y, z1], [x0 * way, y, z0], [-x0 * way, y, z0], CAB);
    }
  }

  // Dark rubber frames around separate windows.
  const [y0, y1] = [rows[shape.sill]![1], rows[shape.head]![1]];
  columns.forEach((column, k) => {
    if (column.kind !== "window" && column.kind !== "cabWindow") return;
    const [z1, z0] = [column.z, columns[k + 1]!.z];
    for (const side of [-1, 1]) {
      const x = side * (HALF_WIDTH + 0.004);
      const strip = (ya: number, yb: number, za: number, zb: number) => {
        const quad: [V3, V3, V3, V3] = [[x, ya, zb], [x, ya, za], [x, yb, za], [x, yb, zb]];
        if (side > 0) body.quad(...quad, TRIM); else body.quad(quad[1], quad[0], quad[3], quad[2], TRIM);
      };
      strip(y0 - 0.03, y0 + 0.02, z0 - 0.03, z1 + 0.03);
      if (!s200) for (const z of [z0 - 0.03, z1 - 0.02]) strip(y0, y1 - 0.05, z, z + 0.05);
    }
  });
  doors(shape, body, glass, s200);
  front(shape, body, at, s200);

  // The open end at the joint, closed around the passage.
  const end = shape.side.at(-1)![0];
  for (const x of [-1, 1]) body.box([x > 0 ? 0.75 : -1.29, FLOOR_Y - 0.4, end - 0.05], [x > 0 ? 1.29 : -0.75, 3.05, end], LINING);
  body.box([-1.25, 3.05, end - 0.05], [1.25, 3.45, end], TRIM, "Z");
}

/** Double leaves that hang just outside the skin and slide apart. */
function doors(shape: Shape, body: Builder, glass: Builder, s200: boolean): void {
  const columns = columnsOf(shape);
  const [y0, y1] = [FLOOR_Y + 0.02, shape.rows[shape.head]![1] + 0.02];
  columns.forEach((column, k) => {
    if (column.kind !== "door") return;
    const [z1, z0] = [column.z, columns[k + 1]!.z];
    const mid = (z0 + z1) / 2;
    for (const side of [-1, 1]) {
      const right = side < 0;
      for (const [za, zb, way] of [[z0 + 0.01, mid - 0.006, -1], [mid + 0.006, z1 - 0.01, 1]] as const) {
        const frame = leaf(s200 ? BLACK : WHITE, right, way);
        const seal = leaf(TRIM, right, way);
        const [x0, x1] = [HALF_WIDTH - 0.015, HALF_WIDTH + 0.03];
        const bar = (ya: number, yb: number, zc: number, zd: number, look: Look) =>
          body.box([side > 0 ? x0 : -x1, ya, zc], [side > 0 ? x1 : -x0, yb, zd], look);
        const wide = s200 ? 0.07 : 0.14;
        const low = s200 ? 0.24 : 0.5;
        bar(y0, y0 + low, za, zb, s200 ? leaf(BLACK, right, way) : leaf(RED, right, way));
        bar(y1 - 0.12, y1, za, zb, frame);
        bar(y0 + low, y1 - 0.12, za, za + wide, frame);
        bar(y0 + low, y1 - 0.12, zb - wide, zb, frame);
        bar(y0, y1, way > 0 ? za - 0.004 : zb - 0.008, way > 0 ? za + 0.008 : zb + 0.004, seal);
        const pane = leaf(GLASS, right, way);
        const x = side * (HALF_WIDTH + 0.012);
        const quad: [V3, V3, V3, V3] = [[x, y0 + low, zb - wide], [x, y0 + low, za + wide], [x, y1 - 0.12, za + wide], [x, y1 - 0.12, zb - wide]];
        if (side > 0) glass.quad(...quad, pane); else glass.quad(quad[1], quad[0], quad[3], quad[2], pane);
      }
    }
    // Step edge.
    for (const side of [-1, 1]) body.box([side > 0 ? 1.26 : -1.35, FLOOR_Y - 0.06, z0], [side > 0 ? 1.35 : -1.26, FLOOR_Y, z1], STEEL);
  });
}

type Grid = (k: number, j: number) => V3;

/** A point of the front at `x` metres from the middle, between two of its height rows (`t` from 0 to 1). */
function onNose(shape: Shape, at: Grid, x: number, low: number, t: number): V3 {
  const point = (k: number): V3 => {
    const [a, b] = [at(k, low), at(k, low + 1)];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  };
  let k = 0;
  while (k < shape.nose.length - 2 && point(k + 1)[0] < Math.abs(x)) k++;
  const [p, q] = [point(k), point(k + 1)];
  return [x, p[1], p[2] + ((q[2] - p[2]) * (Math.abs(x) - p[0])) / (q[0] - p[0])];
}

/** The windscreen: `x` from the middle, `up` from its foot. */
function windscreen(shape: Shape, at: Grid): (x: number, up: number) => V3 {
  const [foot, middle, top] = [0, 1, 2].map((j) => shape.rows[shape.sill + j]![1]) as [number, number, number];
  return (x, up) => {
    const [low, t] = foot + up < middle ? [shape.sill, up / (middle - foot)] : [shape.sill + 1, (foot + up - middle) / (top - middle)];
    const [, y, z] = onNose(shape, at, x, low, Math.min(t, 1));
    return [x * 0.985, y, z - 0.03];
  };
}

/** Lamps, camera arms and coupler. */
function front(shape: Shape, body: Builder, at: Grid, s200: boolean): void {
  // The lamps sit between the floor's edge and the windscreen, in housings that follow the curve.
  const lampY = s200 ? 1.38 : 1.05;
  const row = shape.rows.findIndex(([, y]) => y > lampY) - 1;
  const flat = (x: number, y: number, lift: number): V3 => {
    const [low, high] = [onNose(shape, at, x, row, 0), onNose(shape, at, x, row, 1)];
    return [x, y, low[2] + ((high[2] - low[2]) * (y - low[1])) / (high[1] - low[1]) + lift];
  };
  for (const side of [-1, 1]) {
    const housing = [0.56, 0.66, 0.78, 0.9, 1.0, 1.1];
    body.sheet(housing.length, 2, (k, j) => flat(side * housing[side > 0 ? k : housing.length - 1 - k]!, lampY - 0.1 + j * 0.2, 0.012), (k) => ((side > 0 ? k : 4 - k) === 4 ? AMBER : TRIM));
    for (const [x, lens] of [[0.69, HEAD], [0.89, TAIL]] as const) for (const [r, lift, look] of [[0.088, 0.018, CHROME], [0.072, 0.024, lens]] as const) {
      body.disc((dx, dy) => flat(side * x + dx, lampY + dy, lift), r, look);
    }
    body.box([side > 0 ? 1.28 : -1.52, 2.72, s200 ? 10.95 : 11.35], [side > 0 ? 1.52 : -1.28, 2.84, s200 ? 11.1 : 11.5], TRIM);
  }
  const nose = shape.nose[0]![1];
  // Coupler: a bar, a head with a cone and a funnel, and the cable box under it.
  const face = shape.length;
  body.tube([0, 0.52, nose - 0.7], [0, 0.52, face - 0.2], 0.09, 8, UNDER);
  body.box([-0.2, 0.36, face - 0.24], [0.2, 0.68, face - 0.04], UNDER);
  body.box([-0.17, 0.39, face - 0.04], [0.17, 0.65, face - 0.03], STEEL);
  body.tube([0.09, 0.52, face - 0.03], [0.09, 0.52, face], 0.06, 8, STEEL, true, 0.03);
  body.tube([-0.09, 0.52, face - 0.026], [-0.09, 0.52, face - 0.024], 0.055, 8, TRIM, true);
  body.box([-0.14, 0.24, face - 0.22], [0.14, 0.34, face - 0.06], TRIM);
  body.box([-0.8, 0.28, nose - 0.95], [0.8, 0.6, nose - 0.55], UNDER);
}

function inside(shape: Shape, b: Builder, warm: boolean, full: number): Passenger[] {
  const people: Passenger[] = [];
  const random = seeded(shape.length * 100);
  const { cab } = shape;
  b.quad([-1.27, FLOOR_Y, cab], [1.27, FLOOR_Y, cab], [1.27, FLOOR_Y, 0], [-1.27, FLOOR_Y, 0], FLOOR);
  const top = 2.92;
  b.quad([-1.2, top, 0], [1.2, top, 0], [1.2, top, cab], [-1.2, top, cab], LINING);
  for (const x of [-0.55, 0.55]) b.quad([x - 0.09, top - 0.01, 0.3], [x + 0.09, top - 0.01, 0.3], [x + 0.09, top - 0.01, cab - 0.3], [x - 0.09, top - 0.01, cab - 0.3], LAMP);
  // Wall linings below and above the windows, and the cab wall with its door.
  const sill = shape.rows[shape.sill]![1];
  let from = cab;
  for (const [z, kind] of shape.side) {
    if (kind !== "door" && z < from) {
      for (const [y0, y1] of kind === "wall" ? [[FLOOR_Y, top]] as const : [[FLOOR_Y, sill], [2.75, top]] as const) {
        b.quad([1.25, y0, z], [1.25, y0, from], [1.25, y1, from], [1.25, y1, z], LINING);
        b.quad([-1.25, y0, from], [-1.25, y0, z], [-1.25, y1, z], [-1.25, y1, from], LINING);
      }
    }
    from = Math.min(z, from);
  }
  b.box([-1.24, FLOOR_Y, cab - 0.06], [1.24, top, cab], LINING, "xXyYZ");
  b.quad([-1.27, FLOOR_Y, cab], [1.27, FLOOR_Y, cab], [1.27, top, cab], [-1.27, top, cab], CAB);
  b.box([-0.4, FLOOR_Y + 0.02, cab - 0.07], [0.4, FLOOR_Y + 1.85, cab - 0.06], DESK, "xXyYZ");
  // Driver's desk and seat.
  b.box([-1, 0.98, cab + 0.95], [1, 1.52, cab + 1.4], DESK, "y");
  b.box([-0.25, 1.35, cab + 0.25], [0.25, 1.45, cab + 0.7], SEAT);
  b.box([-0.25, 1.45, cab + 0.2], [0.25, 2.1, cab + 0.3], SEAT);

  shape.seats.forEach((z, row) => {
    const back = row % 2 === 0;
    for (const side of [-1, 1]) {
      const [x0, x1] = side > 0 ? [0.32, 1.22] : [-1.22, -0.32];
      b.box([x0, FLOOR_Y + 0.4, z - 0.22], [x1, FLOOR_Y + 0.48, z + 0.22], SEAT);
      const zb = back ? z - 0.26 : z + 0.2;
      b.box([x0, FLOOR_Y + 0.46, zb], [x1, FLOOR_Y + 1.05, zb + 0.06], SEAT, "y");
      b.box([x0 + 0.38, FLOOR_Y, z - 0.05], [x0 + 0.5, FLOOR_Y + 0.4, z + 0.05], DESK, "yY");
      for (const x of [0.52, 1]) if (random() < 0.42 * full) people.push(passenger(side * x, FLOOR_Y, z, back ? 0 : Math.PI, false, random, warm));
    }
  });
  for (const [z, kind] of shape.side) {
    if (kind !== "door") continue;
    for (const x of [-0.5, 0.5]) b.tube([x, FLOOR_Y, z + 0.7], [x, top, z + 0.7], 0.018, 6, POLE);
    if (random() < 0.8 * full) people.push(passenger(0.3 - random() * 0.9, FLOOR_Y, z + 0.4 + random() * 0.7, random() * 6, true, random, warm));
  }
  for (const x of [-0.45, 0.45]) b.tube([x, 2.6, 0.4], [x, 2.6, cab - 0.4], 0.016, 5, POLE);
  return people;
}

function underneath(shape: Shape, b: Builder): void {
  b.box([-1.15, 0.45, 0.4], [1.15, FLOOR_Y - 0.03, shape.length - 1.6], UNDER, "Y");
  for (const [z, long] of [[5.4, 1.6], [3, 1.2]] as const) b.box([-1.18, 0.28, z - long / 2], [1.18, 0.6, z + long / 2], UNDER, "Y");
  truck(b, TRUCK);
  // Air conditioning on the roof.
  b.box([-0.75, 3.45, 5.2], [0.75, 3.82, 7.6], ROOF, "y");
  b.box([-0.6, 3.45, 1.9], [0.6, 3.72, 3.2], ROOF, "y");
  for (let i = 0; i < 4; i++) b.quad([-0.68, 3.823, 5.4 + i * 0.52], [-0.68, 3.823, 5.75 + i * 0.52], [0.68, 3.823, 5.75 + i * 0.52], [0.68, 3.823, 5.4 + i * 0.52], TRIM);
}

/** Two axles in a frame. */
function truck(b: Builder, at: number): void {
  for (const side of [-1, 1]) {
    b.box([side * 0.98 - 0.07, 0.24, at - 1.25], [side * 0.98 + 0.07, 0.5, at + 1.25], UNDER);
    for (const z of [at - 0.95, at + 0.95]) b.tube([side * 0.69, 0.35, z], [side * 0.83, 0.35, z], 0.35, 14, WHEEL, true);
  }
  for (const z of [at - 0.95, at + 0.95]) b.tube([-0.7, 0.35, z], [0.7, 0.35, z], 0.07, 6, UNDER);
}

/** Bellows, middle wheels and the current collector. One per car. */
export function trainJoint(): Builder {
  const b = new Builder();
  const ring = (z: number, grow: number): V3[] => [[1.2, 0.75], [1.24, 2.9], [0.9, 3.3], [-0.9, 3.3], [-1.24, 2.9], [-1.2, 0.75]].map(([x, y]): V3 => [x! * grow, y! + (grow - 1) * 1.5, z]);
  const folds = 7;
  const rubber = M(0x1f2123, 0.85, 0, { dirt: 0.11 });
  for (let i = 0; i < folds; i++) {
    const [a, c] = [ring(-0.36 + (0.72 * i) / folds, i % 2 ? 1.03 : 0.98), ring(-0.36 + (0.72 * (i + 1)) / folds, i % 2 ? 0.98 : 1.03)];
    for (let k = 0; k < 5; k++) b.quad(a[k]!, a[k + 1]!, c[k + 1]!, c[k]!, rubber);
  }
  b.quad([-1.1, FLOOR_Y, 0.4], [1.1, FLOOR_Y, 0.4], [1.1, FLOOR_Y, -0.4], [-1.1, FLOOR_Y, -0.4], FLOOR);
  truck(b, 0);
  // Single-arm collector: base, lower arm, upper arm, and the carbon strip that touches the wire (WIRE_HEIGHT in track.ts).
  const base = 3.7;
  b.box([-0.55, 3.5, 0.75], [0.55, base, 2.1], STEEL);
  for (const x of [-0.35, 0.35]) b.tube([x, 3.4, 0.9], [x, base, 0.9], 0.06, 6, TRIM);
  b.tube([0, base, 1.9], [0, base + 0.5, 0.75], 0.045, 6, RED);
  for (const x of [-1, 1]) b.tube([x * 0.05, base + 0.5, 0.75], [x * 0.42, 4.53, 1.75], 0.022, 5, STEEL);
  for (const z of [1.62, 1.88]) {
    b.tube([-0.55, 4.59, z], [0.55, 4.59, z], 0.022, 5, TRIM);
    for (const x of [-1, 1]) b.tube([x * 0.55, 4.59, z], [x * 0.82, 4.43, z], 0.018, 5, STEEL);
  }
  for (const x of [-0.42, 0.42]) b.tube([x, 4.53, 1.6], [x, 4.53, 1.9], 0.018, 5, STEEL);
  return b;
}

/** Shape for more than about 70 m away: the same outline and colours without an inside, doors or curves. */
function farShell(kind: TrainKind, shape: Shape, b: Builder): void {
  const s200 = kind === "s200";
  const nose = shape.nose[0]![1];
  const window: Look = { ...BLACK, tint: 0x14191d, lamp: [2, 0.3] };
  const columns = [{ x: 0, z: nose, kind: "nose" }, { x: 0.95, z: nose - 0.2, kind: "nose" }, { x: HALF_WIDTH, z: nose - 1.4, kind: "wall" },
    ...shape.side.map(([z], i) => ({ x: HALF_WIDTH, z, kind: shape.side[i + 1]?.[1] ?? "end" })).filter((c) => c.kind !== "wall")];
  const heights: [number, number, number][] = [[0.95, 0.36, 0], [1, 0.98, 0], [1, 1.25, 0], [1, 1.64, 0.05], [0.96, 2.8, 0.4], [0.94, 3.1, 0.55], [0.7, 3.48, 0.9], [0, 3.56, 1.2]];
  b.sheet(columns.length, heights.length, (k, j) => {
    const { x, z } = columns[k]!;
    const [w, y, back] = heights[j]!;
    return [x * w, j === 2 ? swoosh(z) : y, k < 2 ? z - back : z];
  }, (k, j) => {
    const part = columns[k]!.kind;
    if (j === 0) return SKIRT;
    if (j === 1) return part === "door" && s200 ? BLACK : RED;
    if (j === 2) return part === "door" && s200 ? BLACK : part === "nose" && s200 ? BLACK : WHITE;
    if (j === 3) return window;
    if (j === 4) return s200 ? BLACK : WHITE;
    return j === 5 ? RED : ROOF;
  }, true);
  // White posts between the older car's separate windows.
  if (!s200) for (const [z, part] of shape.side) if (part === "window" || part === "door") for (const side of [-1, 1]) b.box([side * 1.3 - 0.035, 1.62, z - 0.3], [side * 1.3 + 0.035, 2.8, z], WHITE, "yY");
  b.quad([-1.2, 0.36, nose - 0.3], [1.2, 0.36, nose - 0.3], [1.2, 0.36, 0], [-1.2, 0.36, 0], UNDER);
  b.box([-1, 0.05, TRUCK - 1.2], [1, 0.4, TRUCK + 1.2], UNDER, "Y");
  b.box([-1, 0.05, 0], [1, 0.4, 1.2], UNDER, "Y");
  b.box([-0.75, 3.45, 5.2], [0.75, 3.82, 7.6], ROOF, "y");
  for (const side of [-1, 1]) {
    b.box([side * 0.84 - 0.14, 1.2, nose - 0.4], [side * 0.84 + 0.14, 1.3, nose - 0.08], HEAD, "z");
    b.box([side * 0.84 - 0.14, 1.1, nose - 0.4], [side * 0.84 + 0.14, 1.19, nose - 0.08], TAIL, "z");
  }
}
