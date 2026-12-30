import type { Finish, Look, Shape } from "../streets/shape";
import type { Season, When } from "./season";

/** One placed thing. `h` is the compass direction it faces. */
export interface Thing {
  k: string;
  x: number;
  z: number;
  h: number;
  /** Length in metres, or how many. */
  n?: number;
  /** Depth or height in metres, where a kind comes in several sizes. */
  w?: number;
  /** Height above sea level as on the map, for things that stand on a bridge. Without it they stand on the ground. */
  y?: number;
  /** Colour or version. */
  c?: string;
  /** Words. */
  t?: string;
  /** When it is out; without it, all year. */
  s?: When;
}

/** A place to sit, in the thing's own axes: the middle of the surface, and the way the sitter faces (radians from +z). */
export type Seat = [x: number, y: number, z: number, turn: number, table: boolean];

export interface Kind {
  /** Things face +z and stand on y = 0. `s.near` asks for all details. */
  make(s: Shape, thing: Thing, season: Season): void;
  /** Looks different from season to season, such as a pot with flowers. */
  turns?: true;
  /** Lies flat on the ground and follows its slope, and close by the bumps of worn asphalt. */
  flat?: true | "asphalt";
  /** Solid for people: a box (width, height, depth) or a round post (radius). Nothing means walk-through. */
  box?: (thing: Thing) => [number, number, number];
  post?: (thing: Thing) => number;
  /** Width and depth of the floor that people in the crowd leave free, where that is not the box. */
  floor?: (thing: Thing) => [number, number];
  /** Can be knocked over: kilograms. */
  push?: number;
  /** Still drawn, simplified, this many metres away. */
  far: number;
  seats?: (thing: Thing) => Seat[];
  /** Lamp light and where it hangs. */
  light?: { colour: [number, number, number]; y: number; z: number };
}

export type P3 = [number, number, number];
export const TAU = Math.PI * 2;

export const BLACK = "#1b1c1e";
export const STEEL = "#a9adb0";
export const DARK = "#0b0c0d";
export const PALE = "#eeeeea";
export const INK = "#121314";

/** Rows of points for `count` seats `gap` metres apart, all looking the same way. */
export const row = (count: number, gap: number, y: number, z = 0, turn = 0, table = false): Seat[] =>
  Array.from({ length: count }, (_, i): Seat => [(i - (count - 1) / 2) * gap, y, z, turn, table]);

export const rect = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

export const iron = (s: Shape, hex = BLACK, more: Finish = {}) => s.use("tinted", hex, { rough: 0.46, metal: 0.35, dirt: 0.06, ...more });
export const brushed = (s: Shape, more: Finish = {}) => s.use("tinted", STEEL, { rough: 0.34, metal: 0.85, dirt: 0.05, ...more });

/** Runs `make`, then moves every corner it added of one look. For slanted and tapered solids; use it before `at`. */
export function bend(s: Shape, look: Look, make: () => void, move: (p: P3) => P3): void {
  const from = s.parts.get(look)?.position.length ?? 0;
  make();
  const list = s.parts.get(look)!.position;
  for (let i = from; i < list.length; i += 3) [list[i], list[i + 1], list[i + 2]] = move([list[i]!, list[i + 1]!, list[i + 2]!]);
}

/** Boards of outdoor wood, silvered or freshly oiled. Each takes its own piece of the grain. */
const SHADES = {
  warm: ["#8a5d38", "#7b5130", "#94683f", "#85603d"],
  grey: ["#8c8478", "#7d756a", "#978f82", "#857b6c"],
  red: ["#7a4a33", "#6c402c", "#84523a", "#744631"],
};
export type Shade = keyof typeof SHADES;
const GRAIN = 1;

/** A board w along x, h high and d deep, its foot at x, y, z. */
export function board(s: Shape, shade: Shade, x: number, y: number, z: number, w: number, h: number, d: number, turn = 0, lean = 0, bevel = 0.006): void {
  const hexes = SHADES[shade];
  s.use("wood", hexes[Math.floor(s.chance() * hexes.length)]!, { dirt: 0.08 + s.chance() * 0.22 }).at(x, y, z, turn, lean);
  const { uv } = s.parts.get("wood")!;
  const from = uv.length;
  s.box(w, h, d, bevel);
  // The picture holds eight boards per GRAIN metres: stay in the middle of one.
  const [u, v] = [s.chance() * 3, ((Math.floor(s.chance() * 8) + 0.5) * GRAIN) / 8];
  for (let i = from; i < uv.length; i += 2) {
    uv[i]! += u;
    uv[i + 1]! += v;
  }
}

/** A cast concrete block that is `lean` metres longer and deeper at its foot than at its top. */
export function cast(s: Shape, w: number, h: number, d: number, lean = 0, hex = "#b3ada1", y = 0, x = 0, z = 0): void {
  s.use("concrete", hex, { dirt: 0.12, wear: 0.05 }).at();
  bend(s, "concrete", () => s.box(w, h, d, 0.012, y), ([px, py, pz]) => {
    const down = 1 - Math.min(Math.max((py - y) / h, 0), 1);
    return [px + Math.sign(px) * lean * down * Math.min(Math.abs(px) / (w / 2), 1) + x, py, pz + z];
  });
}
