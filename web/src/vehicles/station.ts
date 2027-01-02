import { Matrix4 } from "three/webgpu";
import { Line, type XZ } from "./line";
import { Builder, type Look, type V3 } from "./mesh";
import { across, PLATFORM } from "./place";
import type { Sign } from "./signs";
import { platformHeight, stationMatrix } from "./track";

/*
 * University station: an island platform between the tracks, a two-storey house with a blue metal roof,
 * a small glass shelter, and the footbridge over Crowchild Trail with a spiral ramp, stairs and a straight ramp.
 *
 * Sources: outline, roof edges and ridge heights from the City's 3D shape 1371864; platform, bridge, ramps and stairs
 * (with step counts) from OpenStreetMap; look from two Wikimedia Commons photos, "University Ctrain Station Calgary.jpg"
 * (CC BY-SA 3.0) and "Calgary, January 17 (2).jpg" (CC BY 2.0).
 * Guesses: everything inside the house (the stairs from platform to bridge level are not mapped), the east side (mirrored from the west side), bridge railings and piers,
 * the platform ends, and the furniture.
 */

const M = (tint: number, rough: number, metal = 0, more: Partial<Look> = {}): Look => ({ tint, rough, metal, ...more });
const BRICK = M(0x8a4a35, 0.9);
const CONCRETE = M(0xb0aa9e, 0.9, 0, { dirt: 0.35 });
const UNDERSIDE = M(0x8c877d, 0.95, 0, { open: 0.3, dirt: 0.6 });
const RISER = M(0x9b958a, 0.92, 0, { open: 0.7, dirt: 0.6 });
const ROOF = M(0x46759e, 0.42, 0.6);
const SIDING = M(0x2c5a85, 0.5, 0.2, { dirt: 0.2 });
const POST = M(0x2a4f73, 0.45, 0.2);
const WHITE = M(0xe6e2d8, 0.55, 0, { dirt: 0.25 });
const SOFFIT = M(0xc9c3b4, 0.8, 0, { open: 0.5 });
const CREAM = M(0xd8d2bd, 0.5, 0, { dirt: 0.15 });
const YELLOW = [M(0xd6a01e, 0.75, 0, { dirt: 0.32 }), M(0xd19c20, 0.77, 0, { dirt: 0.4 }), M(0xd9a424, 0.74, 0, { dirt: 0.27 })];
const STEEL = M(0xaab0b3, 0.4, 0.85);
const RAILING = M(0x35618b, 0.5, 0.3);
const DARK = M(0x24282b, 0.6, 0.2);
const BLACK = M(0x0c1014, 0.8);
const TILE = M(0x8e8578, 0.55, 0, { open: 0.5, dirt: 0.3 });
const WALL_IN = M(0xcfc8b8, 0.8, 0, { open: 0.5 });
const LIGHT = M(0xfff0d2, 0.6, 0, { lamp: [2, 1] });
const GLASS = M(0x5c6b70, 0.06, 0);
const GOLD = M(0xc9a040, 0.3, 0.9);
const GLOBE = M(0xf2dcae, 0.4, 0, { lamp: [2, 1] });
const BLUE_BIN = M(0x1d4e94, 0.5);
const BOARD = M(0x16325c, 0.45);
const WOOD = M(0x7c5b3c, 0.75, 0, { dirt: 0.3 });
const SCREEN = M(0x9fc6e8, 0.2, 0, { lamp: [3, 0.6] });
const PAPER = M(0xe3ded2, 0.35);
const POSTERS = [M(0x5f8d86, 0.35), M(0xb8653f, 0.35), M(0x49648f, 0.35), M(0xc2a34e, 0.35)];

/** Middle of the house across the platform, its floor at bridge level, and the heights of the two eaves. */
const MID = 1.4;
const UPPER = 10;
const EAVE = 12.62;
const LOW_EAVE = 8.4;
/** Middle line and half width of the bridge deck. */
const BRIDGE_A = -20.85;
const DECK = 1.85;
const DECK_THICK = 0.38;
const DECK_BEAM = 0.42;

export interface Station {
  brick: Builder;
  concrete: Builder;
  roof: Builder;
  trim: Builder;
  glass: Builder;
  /** One simple shape that throws the shadow of everything above. */
  shadow: Builder;
  /** Floors, ramps and walls for the player, never drawn. */
  solid: Builder;
  signs: Sign[];
  /** What stands on the open platform, as circles in station metres. */
  things: { a: number; b: number; radius: number }[];
  /** Lamp positions and light, world metres. */
  lamps: { x: number; y: number; z: number; colour: [number, number, number] }[];
}

type Side = "W" | "E" | "N" | "S";
const TURN: Record<Side, number> = { W: 0, E: Math.PI, S: Math.PI / 2, N: -Math.PI / 2 };

/** A frame on a wall: x to the right, y up, z out of the wall, starting at station metres (a, y, b). */
const facing = (side: Side, a: number, y: number, b: number) => new Matrix4().makeRotationY(TURN[side]).setPosition(a, y, -b);

/** A point in station metres. */
type P = [a: number, y: number, b: number];
const local = ([a, y, b]: P, drop = 0): V3 => [a, y - drop, -b];

export function buildStation(heightAt: (x: number, z: number) => number, detail: "laptop" | "phone"): Station {
  const s: Station = {
    brick: new Builder(), concrete: new Builder(), roof: new Builder(), trim: new Builder(), glass: new Builder(),
    shadow: new Builder(), solid: new Builder(), signs: [], things: [], lamps: [],
  };
  const e = stationMatrix.elements;
  const worldX = (a: number, b: number) => e[0]! * a - e[8]! * b + e[12]!;
  const worldZ = (a: number, b: number) => e[2]! * a - e[10]! * b + e[14]!;
  const groundAt = (a: number, b: number) => heightAt(worldX(a, b), worldZ(a, b));

  // Every part below is written in station metres; the builders turn them into world metres.
  const builders = [s.brick, s.concrete, s.roof, s.trim, s.glass, s.shadow, s.solid];
  const nest = (i: number): void => {
    if (i < builders.length) return builders[i]!.within(stationMatrix, () => nest(i + 1));
    for (const part of [platform, house, roofs, inside, shelter, bridge, furniture, barriers]) part();
  };
  nest(0);
  return s;

  function lamp(a: number, y: number, b: number, colour: [number, number, number]): void {
    s.lamps.push({ x: worldX(a, b), y, z: worldZ(a, b), colour });
  }

  function sign(side: Side, a: number, y: number, b: number, width: number, height: number, text: string, style: Sign["style"]): void {
    s.signs.push({ matrix: stationMatrix.clone().multiply(facing(side, a, y, b)), width, height, text, style });
  }

  /** `skip` letters: x X for the low and high end along the platform, y Y for below and above, Z z for west and east. */
  function box(to: Builder, a0: number, a1: number, y0: number, y1: number, b0: number, b1: number, look: Look, skip = ""): void {
    to.box([a0, y0, -b1], [a1, y1, -b0], look, skip);
  }

  function wall(a0: number, a1: number, y0: number, y1: number, b0: number, b1: number): void {
    box(s.solid, a0, a1, y0, y1, b0, b1, CONCRETE);
  }

  /* ---------------------------------------------------------------- platform */

  function platform(): void {
    const { start, end, west, east } = PLATFORM;
    const slab = 3.5;
    const flat = (to: Builder, a0: number, a1: number, b0: number, b1: number, lift: number, look: Look) =>
      to.quad([a0, platformHeight(a0) + lift, -b0], [a1, platformHeight(a1) + lift, -b0], [a1, platformHeight(a1) + lift, -b1], [a0, platformHeight(a0) + lift, -b1], look);
    const sheltered = M(0xa9a397, 0.85, 0, { open: 0.7, dirt: 0.35 });
    const foot = M(0x8f8a80, 0.95, 0, { open: 0.35, dirt: 0.8 });
    for (let a = start; a < end - 0.1; a += slab) {
      const next = Math.min(a + slab, end);
      const y = platformHeight(next);
      const top = a > -23 && a < 21 ? sheltered : CONCRETE;
      flat(s.concrete, a + 0.006, next - 0.006, west, MID, 0, top);
      flat(s.concrete, a + 0.006, next - 0.006, MID, east, 0, top);
      // Yellow warning strips in worn lengths.
      for (let k = 0; k < 3; k++) {
        const [p, q] = [a + (k * slab) / 3, Math.min(a + ((k + 1) * slab) / 3, end)];
        if (q <= p) continue;
        const shade = YELLOW[Math.abs(Math.floor(a * 7 + k * 5)) % 3]!;
        flat(s.trim, p + 0.004, q - 0.004, west + 0.12, west + 0.72, 0.006, shade);
        flat(s.trim, p + 0.004, q - 0.004, east - 0.72, east - 0.12, 0.006, shade);
      }
      // Overhanging edge and the darker wall below it.
      box(s.concrete, a, next, y - 0.22, y - 0.002, west, west + 0.2, CONCRETE, "xX");
      box(s.concrete, a, next, y - 0.22, y - 0.002, east - 0.2, east, CONCRETE, "xX");
      box(s.concrete, a, next, y - 1.5, y - 0.2, west + 0.2, east - 0.2, foot, "xXyY");
    }
    for (const [a, inward] of [[start, 1], [end, -1]] as const) {
      const y = platformHeight(a);
      box(s.concrete, a - 0.02, a + 0.02, y - 1.5, y - 0.002, west, east, CONCRETE, "y");
      fence(a + inward * 0.1, west + 0.3, a + inward * 0.1, east - 0.3, y, y, 1.15);
    }
    flat(s.solid, start, end, west, east, 0, CONCRETE);
    wall(start, end, 3, 4.95, west, west + 0.1);
    wall(start, end, 3, 4.95, east - 0.1, east);
  }

  /** Steel fence between two points of the plan, with pickets. */
  function fence(a0: number, b0: number, a1: number, b1: number, y0: number, y1: number, height: number, look = RAILING): void {
    const length = Math.hypot(a1 - a0, b1 - b0);
    const at = (t: number, up: number): V3 => [a0 + (a1 - a0) * t, y0 + (y1 - y0) * t + up, -(b0 + (b1 - b0) * t)];
    const phone = detail === "phone";
    s.trim.tube(at(0, height), at(1, height), 0.028, phone ? 3 : 6, look);
    s.trim.tube(at(0, 0.12), at(1, 0.12), 0.018, phone ? 3 : 4, look);
    const posts = Math.max(1, Math.round(length / 2.2));
    for (let i = 0; i <= posts - (phone ? 1 : 0); i++) s.trim.tube(at(i / posts, 0), at(i / posts, height), 0.032, phone ? 3 : 5, look);
    if (!phone) s.shadow.tube(at(0, height), at(1, height), 0.03, 3, look);
    const pickets = Math.round(length / (phone ? 0.55 : 0.16));
    for (let i = 1; i < pickets; i++) s.trim.tube(at(i / pickets, 0.12), at(i / pickets, height), 0.009, 3, look);
    s.solid.quad(at(0, -0.2), at(1, -0.2), at(1, height), at(0, height), CONCRETE);
    s.solid.quad(at(1, -0.2), at(0, -0.2), at(0, height), at(1, height), CONCRETE);
  }

  /* ------------------------------------------------------------------- house */

  /** Glass in a grid of pale bars. The frame starts at the lower left corner seen from outside. */
  function pane(side: Side, a: number, y: number, b: number, width: number, height: number, columns: number, rows: number): void {
    const at = facing(side, a, y, b);
    s.glass.within(at, () => s.glass.quad([0, 0, -0.04], [width, 0, -0.04], [width, height, -0.04], [0, height, -0.04], GLASS));
    s.trim.within(at, () => {
      const [frame, bar] = [0.055, 0.02];
      const flat = detail === "phone" ? "xXyY" : "";
      s.trim.box([0, 0, -0.08], [width, frame, 0.03], CREAM, "xXy");
      s.trim.box([0, height - frame, -0.08], [width, height, 0.03], CREAM, "xXY");
      for (const x of [0, width - frame]) s.trim.box([x, 0, -0.08], [x + frame, height, 0.03], CREAM, "yY");
      for (let i = 1; i < columns; i++) s.trim.box([(width * i) / columns - bar, frame, -0.06], [(width * i) / columns + bar, height - frame, 0.005], CREAM, flat || "yY");
      for (let i = 1; i < rows; i++) s.trim.box([frame, (height * i) / rows - bar, -0.06], [width - frame, (height * i) / rows + bar, 0.004], CREAM, flat || "xX");
    });
  }

  /** Corrugated metal: a flat sheet with raised ribs. */
  function siding(side: Side, a: number, y: number, b: number, width: number, height: number): void {
    s.trim.within(facing(side, a, y, b), () => {
      s.trim.quad([0, 0, 0], [width, 0, 0], [width, height, 0], [0, height, 0], SIDING);
      const spacing = detail === "phone" ? 0.6 : 0.25;
      for (let x = spacing / 2; x < width; x += spacing) {
        const [l, r] = [x - 0.045, x + 0.045];
        s.trim.quad([l, 0, 0], [l + 0.02, 0, 0.03], [l + 0.02, height, 0.03], [l, height, 0], SIDING);
        s.trim.quad([l + 0.02, 0, 0.03], [r - 0.02, 0, 0.03], [r - 0.02, height, 0.03], [l + 0.02, height, 0.03], SIDING);
        s.trim.quad([r - 0.02, 0, 0.03], [r, 0, 0], [r, height, 0], [r - 0.02, height, 0.03], SIDING);
      }
    });
  }

  function poster(side: Side, a: number, y: number, b: number, length: number): void {
    s.trim.within(facing(side, a, y, b), () => {
      const [x0, x1] = [length / 2 - 0.65, length / 2 + 0.65];
      s.trim.box([x0, 0.85, 0], [x1, 2.55, 0.07], DARK, "z");
      s.trim.quad([x0 + 0.06, 0.91, 0.072], [x1 - 0.06, 0.91, 0.072], [x1 - 0.06, 2.49, 0.072], [x0 + 0.06, 2.49, 0.072], PAPER);
      s.trim.quad([x0 + 0.14, 1.35, 0.074], [x1 - 0.14, 1.35, 0.074], [x1 - 0.14, 2.41, 0.074], [x0 + 0.14, 2.41, 0.074], POSTERS[Math.abs(Math.round(a * 3)) % 4]!);
    });
  }

  function house(): void {
    lowerStorey();
    upperStorey();
  }

  /** Platform level: brick, glass, posters and doors under the overhanging upper floor. */
  function lowerStorey(): void {
    const half = 2.05;
    const top = LOW_EAVE - 0.25;
    // One side, from the south end to the north end.
    const parts: [length: number, kind: "glass" | "brick" | "poster" | "door"][] = [
      [2.9, "glass"], [2.9, "glass"], [2.2, "door"], [2.6, "brick"], [3.1, "glass"], [3.2, "poster"], [3.6, "brick"],
      [2.8, "glass"], [2.2, "door"], [3.0, "glass"], [3.4, "poster"], [3.6, "brick"], [3.2, "glass"], [3.4, "brick"], [4.0, "brick"],
    ];
    for (const side of ["W", "E"] as const) {
      const west = side === "W";
      const b = west ? MID - half : MID + half;
      const [b0, b1] = west ? [b, b + 0.25] : [b - 0.25, b];
      let a = 21.8;
      for (const [length, kind] of parts) {
        const from = a - length;
        const y = platformHeight(from) - 0.02;
        // Seen from outside, "right" is towards the south end on the west side and the other way on the east side.
        const left = west ? from : a;
        if (kind === "brick" || kind === "poster") {
          box(s.brick, from, a, y, top, b0, b1, BRICK, west ? "zxXyY" : "ZxXyY");
          if (kind === "poster") poster(side, left, y, b, length);
        } else if (kind === "glass") {
          box(s.brick, from, a, y, y + 0.42, b0, b1, BRICK, west ? "zxXy" : "ZxXy");
          pane(side, left, y + 0.42, b, length, top - y - 0.42, Math.round(length / 0.75), 4);
        } else {
          pane(side, left, y + 2.35, b, length, top - y - 2.35, 3, 1);
          for (const t of [0.08, length / 2]) pane(side, left + (west ? t : -t), y + 0.02, b, length / 2 - 0.08, 2.33, 1, 3);
        }
        box(s.trim, a - 0.09, a + 0.09, y, top, b - 0.09, b + 0.09, POST, "yY");
        if (kind !== "door") wall(from, a, y, top, b - 0.1, b + 0.1);
        a = from;
      }
      const outer = west ? MID - 4.35 : MID + 4.35;
      box(s.trim, -24.3, 22, LOW_EAVE - 0.22, LOW_EAVE + 0.06, west ? outer - 0.12 : outer, west ? outer : outer + 0.12, WHITE);
    }
    // Flat ceiling over the platform with lamps above the walkways.
    ceiling(-24.3, 22, MID - 4.35, MID + 4.35, LOW_EAVE - 0.2, SOFFIT);
    for (let i = 0; i < 12; i++) {
      const a = -22 + i * 3.9;
      for (const b of [MID - 3.2, MID + 3.2]) {
        box(s.trim, a - 0.6, a + 0.6, LOW_EAVE - 0.26, LOW_EAVE - 0.2, b - 0.11, b + 0.11, LIGHT, "Y");
        if (i % 3 === 1) lamp(a, LOW_EAVE - 0.4, b, [15, 12.5, 9]);
      }
    }
    // South end: doors under the small gable. North end: brick.
    const y = platformHeight(21.8) - 0.02;
    pane("S", 21.8, y + 2.35, MID - half, half * 2, top - y - 2.35, 5, 1);
    for (const [b, width] of [[MID - half, 1.23], [MID - 0.8, 0.79], [MID + 0.01, 0.79], [MID + 0.82, 1.23]] as const) pane("S", 21.8, y + 0.02, b, width, 2.33, 1, 3);
    box(s.brick, -24.05, -23.8, platformHeight(-24), top, MID - half, MID + half, BRICK, "XyY");
    wall(-24.1, -23.8, 5, top, MID - half, MID + half);
    wall(21.7, 21.9, 5, top, MID - half, MID - 0.8);
    wall(21.7, 21.9, 5, top, MID + 0.8, MID + half);
  }

  /** Bridge level: a wide storey under the big roof and a narrower one over the stairs. */
  function upperStorey(): void {
    const sill = UPPER + 0.62;
    const bay = 2.8125;
    for (const side of ["W", "E"] as const) {
      const out = side === "W" ? -1 : 1;
      const wide = MID + out * 4.35;
      const narrow = MID + out * 2.95;
      const left = (from: number, to: number) => (side === "W" ? from : to);
      siding(side, left(-18.4, 4.1), LOW_EAVE, wide, 22.5, sill - LOW_EAVE);
      siding(side, left(4.1, 10.1), LOW_EAVE + 0.3, narrow, 6, sill - LOW_EAVE);
      box(s.trim, -18.4, 4.1, sill, sill + 0.07, wide - 0.07, wide + 0.07, WHITE, "xXy");
      for (let i = 0; i < 8; i++) {
        const from = -18.4 + i * bay;
        // The bay window takes the place of two ordinary ones.
        if (i !== 3 && i !== 4) pane(side, left(from, from + bay), sill + 0.07, wide, bay, EAVE - sill - 0.1, 4, 3);
        box(s.trim, from - 0.08, from + 0.08, sill, EAVE, wide - 0.1, wide + 0.1, POST, "yY");
      }
      for (let i = 0; i < 2; i++) pane(side, left(4.1 + i * 3, 7.1 + i * 3), sill + 0.3, narrow, 3, EAVE - sill - 0.35, 4, 3);
      for (const a of [4.1, 7.1, 10.1]) box(s.trim, a - 0.08, a + 0.08, sill, EAVE, narrow - 0.1, narrow + 0.1, POST, "yY");
      wall(-18.4, 4.1, UPPER - 0.2, EAVE, wide - 0.1, wide + 0.1);
      wall(4.1, 10.1, 7, EAVE, narrow - 0.1, narrow + 0.1);
      bayWindow(side, wide, sill);
    }
    // South wall of the stair part, and the shoulders of the wide part beside it.
    siding("S", 10.1, LOW_EAVE + 0.3, MID - 2.95, 5.9, sill - LOW_EAVE);
    pane("S", 10.1, sill + 0.3, MID - 2.95, 5.9, EAVE - sill - 0.35, 8, 3);
    for (const b of [MID - 4.35, MID + 2.95]) {
      siding("S", 4.1, LOW_EAVE, b, 1.4, sill - LOW_EAVE);
      pane("S", 4.1, sill + 0.07, b, 1.4, EAVE - sill - 0.1, 2, 3);
    }
    // North wall with two pairs of doors to the bridge.
    siding("N", -18.4, LOW_EAVE, MID + 4.35, 8.7, UPPER - LOW_EAVE);
    let from = MID - 4.35;
    const glazed = (to: number) => {
      pane("N", -18.4, UPPER + 0.02, to, to - from, EAVE - UPPER - 0.05, Math.max(2, Math.round((to - from) / 0.75)), 4);
      wall(-18.5, -18.3, UPPER, EAVE, from, to);
    };
    for (const door of [-0.8, 4.0]) {
      glazed(door - 0.9);
      for (const b of [door, door + 0.88]) pane("N", -18.4, UPPER + 0.02, b, 0.86, 2.1, 1, 3);
      pane("N", -18.4, UPPER + 2.14, door + 0.9, 1.8, EAVE - UPPER - 2.17, 2, 1);
      sign("N", -18.46, UPPER + 2.24, door + 0.75, 1.5, 0.22, "C-Train", "blue");
      from = door + 0.9;
    }
    glazed(MID + 4.35);
  }

  /** The projecting window with a round arch under each cross gable. */
  function bayWindow(side: Side, wallB: number, sill: number): void {
    const [out, width, mid, radius] = [0.95, 5.4, -7.2, 1.5];
    const [l, r] = [-width / 2, width / 2];
    const spring = EAVE - 0.55;
    const arc = (t: number, scale: number, z: number): V3 => [Math.cos(t) * radius * scale, spring + Math.sin(t) * radius * scale, z];
    const peak = (x: number) => 14.75 - (Math.abs(x) * (14.75 - EAVE)) / 3.45;
    s.trim.within(facing(side, mid, 0, wallB), () => {
      const floor = sill - 0.5;
      s.trim.box([l - 0.1, floor - 0.22, 0], [r + 0.1, floor, out + 0.1], WHITE, "z");
      s.trim.box([l, floor, 0], [r, sill, out], SIDING, "zyY");
      for (let x = l + 0.12; x < r; x += 0.25) s.trim.box([x - 0.03, floor, out], [x + 0.03, sill, out + 0.03], SIDING, "zyY");
      // White gable wall with a round-headed opening, cut into strips above the arch.
      const steps = 12;
      for (let i = 0; i < steps; i++) {
        const [t0, t1] = [Math.PI * (1 - i / steps), Math.PI * (1 - (i + 1) / steps)];
        const [p, q] = [arc(t0, 1, out), arc(t1, 1, out)];
        s.trim.quad(p, q, [q[0], peak(q[0]), out], [p[0], peak(p[0]), out], WHITE);
        s.trim.quad(q, p, arc(t0, 1, out - 0.14), arc(t1, 1, out - 0.14), POST);
        s.trim.tube(arc(t0, 0.98, out), arc(t1, 0.98, out), 0.05, 5, POST);
        s.trim.tube(arc(t0, 0.3, out - 0.05), arc(t1, 0.3, out - 0.05), 0.02, 4, CREAM);
        if (i % 2 === 0 && i) s.trim.tube(arc(t0, 0.3, out - 0.05), arc(t0, 1, out - 0.05), 0.02, 4, CREAM);
      }
      for (const [x0, x1] of [[l, -radius], [radius, r]] as const) {
        s.trim.quad([x0, EAVE - 0.35, out], [x1, EAVE - 0.35, out], [x1, peak(x1), out], [x0, peak(x0), out], WHITE);
      }
      for (const x of [l + 0.06, -radius, radius, r - 0.06]) s.trim.box([x - 0.07, sill, out - 0.1], [x + 0.07, EAVE - 0.2, out + 0.03], POST, "yY");
    });
    const sheet = (x: number, z: number, turn: number, wide: number, height: number, columns: number, rows: number) => {
      const m = facing(side, mid, 0, wallB).multiply(new Matrix4().makeRotationY(turn).setPosition(x, sill, z));
      s.glass.within(m, () => s.glass.quad([0, 0, 0], [wide, 0, 0], [wide, height, 0], [0, height, 0], GLASS));
      s.trim.within(m, () => {
        for (let i = 1; i < columns; i++) s.trim.box([(wide * i) / columns - 0.02, 0, -0.03], [(wide * i) / columns + 0.02, height, 0.02], CREAM, "yYz");
        for (let i = 0; i <= rows; i++) s.trim.box([0, (height * i) / rows - 0.025, -0.03], [wide, (height * i) / rows + 0.025, 0.02], CREAM, "xXz");
      });
    };
    const high = EAVE - 0.35 - sill;
    sheet(-radius, out - 0.06, 0, radius * 2, spring - sill, 4, 2);
    sheet(l, out - 0.06, 0, r - radius, high, 2, 3);
    sheet(radius, out - 0.06, 0, r - radius, high, 2, 3);
    sheet(l, 0, -Math.PI / 2, out, high, 1, 3);
    sheet(r, out, Math.PI / 2, out, high, 1, 3);
    s.glass.within(facing(side, mid, 0, wallB), () => {
      for (let i = 0; i < 12; i++) s.glass.triangle([0, spring, out - 0.06], arc((Math.PI * i) / 12, 1, out - 0.06), arc((Math.PI * (i + 1)) / 12, 1, out - 0.06), GLASS);
    });
    // Globe lamps on both sides of the gable, as in the photo.
    const away = side === "W" ? -1 : 1;
    for (const a of [mid - 3.3, mid + 3.3]) {
      s.trim.tube([a, EAVE - 0.35, -wallB], [a, EAVE - 0.35, -(wallB + away * 0.35)], 0.025, 5, POST);
      ball(a, EAVE - 0.35, wallB + away * 0.45, 0.17, GLOBE);
      lamp(a, EAVE - 0.35, wallB + away * 0.7, [5, 3.9, 2.4]);
    }
  }

  function ball(a: number, y: number, b: number, radius: number, look: Look): void {
    const [columns, rows] = [9, 6];
    s.trim.sheet(columns, rows, (k, j) => {
      const [t, p] = [(k / (columns - 1)) * Math.PI * 2, (j / (rows - 1) - 0.5) * Math.PI];
      return [a + Math.cos(t) * Math.cos(p) * radius, y + Math.sin(p) * radius, -b - Math.sin(t) * Math.cos(p) * radius];
    }, () => look);
  }

  /* ------------------------------------------------------------------- roofs */

  function ceiling(a0: number, a1: number, b0: number, b1: number, y: number, look: Look): void {
    s.trim.quad([a0, y, -b1], [a1, y, -b1], [a1, y, -b0], [a0, y, -b0], look);
  }

  /** One roof plane with raised seams running down it. Corners: eave left, eave right, ridge right, ridge left, seen from outside. */
  function plane(...corners: [P, P, P, P]): void {
    const [e0, e1, r1, r0] = corners.map((p) => local(p)) as [V3, V3, V3, V3];
    s.roof.quad(e0, e1, r1, r0, ROOF);
    s.shadow.quad(e0, e1, r1, r0, ROOF);
    const length = Math.hypot(e1[0] - e0[0], e1[2] - e0[2]);
    const along = [(e1[0] - e0[0]) / length, (e1[2] - e0[2]) / length] as const;
    const project = (p: V3) => (p[0] - e0[0]) * along[0] + (p[2] - e0[2]) * along[1];
    const [l, r] = [project(r0), project(r1)];
    // Straight up the slope as far as the left ridge corner; the right one may be lower.
    const slope: V3 = [r0[0] - e0[0] - along[0] * l, r0[1] - e0[1], r0[2] - e0[2] - along[1] * l];
    const rightShare = (r1[1] - e1[1]) / slope[1];
    const spacing = detail === "phone" ? 1.2 : 0.42;
    for (let x = spacing / 2; x < length; x += spacing) {
      const t = x < l ? x / l : x > r ? (rightShare * (length - x)) / (length - r) : 1 + ((rightShare - 1) * (x - l)) / (r - l || 1);
      if (t < 0.05) continue;
      const at = (up: number, side: number, lift: number): V3 => [e0[0] + along[0] * (x + side) + slope[0] * up, e0[1] + slope[1] * up + lift, e0[2] + along[1] * (x + side) + slope[2] * up];
      s.roof.quad(at(0, -0.03, 0), at(0, 0, 0.04), at(t, 0, 0.04), at(t, -0.03, 0), ROOF);
      s.roof.quad(at(0, 0, 0.04), at(0, 0.03, 0), at(t, 0.03, 0), at(t, 0, 0.04), ROOF);
    }
  }

  /** White edge board under an eave, as a box between two corners. */
  function fascia(a0: number, b0: number, a1: number, b1: number, y: number): void {
    const t = 0.06;
    box(s.trim, Math.min(a0, a1) - t, Math.max(a0, a1) + t, y - 0.3, y - 0.015, Math.min(b0, b1) - t, Math.max(b0, b1) + t, WHITE);
  }

  function roofs(): void {
    // Big hipped roof. The two cross gables cut into its long sides.
    const [w, east, n, so] = [MID - 6.3, MID + 6.3, -18.6, 4.3];
    const ridge = 15.3;
    const [mid, half, top] = [-7.2, 3.5, 14.9];
    const cut = ((top - EAVE) / (ridge - EAVE)) * 6.3;
    for (const [b, inward] of [[w, 1], [east, -1]] as const) {
      const [inner, front] = [b + inward * cut, b - inward * 0.05];
      const add = (e0: P, e1: P, r1: P, r0: P) => (inward === 1 ? plane(e0, e1, r1, r0) : plane(e1, e0, r0, r1));
      add([n, EAVE, b], [mid - half, EAVE, b], [mid, top, inner], [n + 6.3, ridge, MID]);
      add([mid + half, EAVE, b], [so, EAVE, b], [so - 6.3, ridge, MID], [mid, top, inner]);
      const face = (p: P, q: P, r: P) => {
        for (const to of [s.roof, s.shadow]) to.triangle(...((inward === 1 ? [p, q, r] : [p, r, q]).map((v) => local(v)) as [V3, V3, V3]), ROOF);
      };
      face([mid, top, inner], [so - 6.3, ridge, MID], [n + 6.3, ridge, MID]);
      face([mid + half, EAVE, front], [mid, top, inner], [mid, top, front]);
      face([mid - half, EAVE, front], [mid, top, front], [mid, top, inner]);
      for (const a of [mid - half, mid + half]) s.trim.tube(local([a, EAVE - 0.08, front]), local([mid, top - 0.08, front]), 0.12, 4, WHITE);
      s.trim.tube(local([mid, top, front + inward * 0.3]), local([mid, top + 1.5, front + inward * 0.3]), 0.035, 6, WHITE);
      ball(mid, top + 1.58, front + inward * 0.3, 0.1, GOLD);
      fascia(n, b, mid - half, b, EAVE);
      fascia(mid + half, b, so, b, EAVE);
      const [s0, s1] = inward === 1 ? [w, MID - 4.3] : [MID + 4.3, east];
      ceiling(n, so, s0, s1, EAVE - 0.12, SOFFIT);
      fascia(so, s0, so, s1, EAVE);
    }
    plane([so, EAVE, w], [so, EAVE, east], [so - 6.3, ridge, MID], [so - 6.3, ridge, MID]);
    plane([n, EAVE, east], [n, EAVE, w], [n + 6.3, ridge, MID], [n + 6.3, ridge, MID]);
    fascia(n, w, n, east, EAVE);
    ceiling(n, -18.4, MID - 4.3, MID + 4.3, EAVE - 0.12, SOFFIT);

    // The smaller roof over the stairs and the long low one over the exit.
    for (const [a0, a1, wide, eave, high] of [[4.2, 10.5, 4.3, EAVE, 14.3], [10.1, 22.3, 4.4, LOW_EAVE, 10.2]] as const) {
      const [b0, b1] = [MID - wide, MID + wide];
      plane([a0, eave, b0], [a1, eave, b0], [a1 - wide, high, MID], [a0, high, MID]);
      plane([a1, eave, b1], [a0, eave, b1], [a0, high, MID], [a1 - wide, high, MID]);
      plane([a1, eave, b0], [a1, eave, b1], [a1 - wide, high, MID], [a1 - wide, high, MID]);
      fascia(a0, b0, a1, b0, eave);
      fascia(a0, b1, a1, b1, eave);
      fascia(a1, b0, a1, b1, eave);
      ceiling(a0, a1, b0, b1, eave - 0.12, SOFFIT);
    }
    // Flat roof between house and bridge, and the short low roof north of the bridge.
    box(s.concrete, -22.7, -18.4, LOW_EAVE - 0.1, LOW_EAVE + 0.1, MID - 4.3, MID + 4.3, CONCRETE, "yxX");
    plane([-24.6, LOW_EAVE, MID + 4.4], [-24.6, LOW_EAVE, MID - 4.4], [-22.7, LOW_EAVE + 0.8, MID - 4.4], [-22.7, LOW_EAVE + 0.8, MID + 4.4]);
    fascia(-24.6, MID - 4.4, -24.6, MID + 4.4, LOW_EAVE);
    box(s.shadow, -24, 10, 5.1, LOW_EAVE, MID - 2, MID + 2, BRICK);
    box(s.shadow, -18.4, 4.1, LOW_EAVE, EAVE, MID - 4.3, MID + 4.3, BRICK, "Y");
  }

  /* ------------------------------------------------------------------ inside */

  function inside(): void {
    const well = { from: 0.4, foot: 10, west: MID - 2.05, east: MID + 1.75 };
    const floor = (a0: number, a1: number, b0: number, b1: number) => {
      for (const to of [s.trim, s.solid]) box(to, a0, a1, UPPER - 0.3, UPPER, b0, b1, TILE);
    };
    floor(-19.1, well.from, MID - 4.3, MID + 4.3);
    floor(well.from, 4.1, MID - 4.3, well.west);
    floor(well.from, 4.1, well.east, MID + 4.3);
    const low = platformHeight(well.foot);
    const steps = 28;
    const run = (well.foot - well.from) / steps;
    const rise = (UPPER - low) / steps;
    const [s0, s1, e0, e1] = [MID - 1.95, MID - 0.15, MID + 0.2, MID + 1.55];
    const step = M(0x7f7a72, 0.7, 0, { open: 0.4, dirt: 0.4 });
    const tread = M(0x3a3d40, 0.45, 0.7, { open: 0.4 });
    for (let i = 0; i < steps; i++) {
      const [a, y] = [well.from + i * run, UPPER - (i + 1) * rise];
      // Each step shows its top and the riser above it, which faces down the stairs.
      for (const [b0, b1, look] of [[s0, s1, step], [e0 + 0.18, e1 - 0.18, tread]] as const) box(s.trim, a - run, a, y, y + rise, b0, b1, look, "xyzZY");
      for (const [b0, b1, look] of [[s0, s1, step], [e0 + 0.18, e1 - 0.18, tread]] as const) s.trim.quad([a, y, -b0], [a + run, y, -b0], [a + run, y, -b1], [a, y, -b1], look);
    }
    // Escalator sides with black handrails, and handrails for the stairs.
    for (const b of [e0, e1 - 0.16]) {
      const side = (at: number, up: 0 | 1): V3 => (up ? [well.from, UPPER + 0.85, -at] : [well.from, UPPER - 0.3, -at]);
      const foot = (at: number, up: 0 | 1): V3 => (up ? [well.foot, low + 0.85, -at] : [well.foot, low - 0.1, -at]);
      s.trim.quad(side(b, 0), foot(b, 0), foot(b, 1), side(b, 1), STEEL);
      s.trim.quad(foot(b + 0.16, 0), side(b + 0.16, 0), side(b + 0.16, 1), foot(b + 0.16, 1), STEEL);
      const rail: V3[] = [[well.from - 0.7, UPPER + 0.92, -b - 0.08], [well.from, UPPER + 0.92, -b - 0.08], [well.foot, low + 0.92, -b - 0.08], [well.foot + 0.8, low + 0.92, -b - 0.08]];
      for (let i = 0; i < 3; i++) s.trim.tube(rail[i]!, rail[i + 1]!, 0.05, 6, DARK, true);
    }
    for (const b of [s0 + 0.08, s1 - 0.08]) s.trim.tube([well.from, UPPER + 0.95, -b], [well.foot, low + 0.95, -b], 0.024, 6, STEEL);
    // For walking, stairs and escalator are one smooth slope.
    s.solid.quad([well.from, UPPER, -s0], [well.foot, low, -s0], [well.foot, low, -e1], [well.from, UPPER, -e1], TILE);
    for (const b of [s0 - 0.05, e1 + 0.05]) wall(well.from, well.foot, low, UPPER + 1, b - 0.04, b + 0.04);
    // Walls of the well below the upper floor.
    const deep = well.foot + 1.6 - well.from;
    for (const [b, side, a] of [[well.west - 0.06, "E", well.foot + 1.6], [well.east + 0.06, "W", well.from]] as const) {
      s.trim.within(facing(side, a, low - 0.05, b), () => s.trim.quad([0, 0, 0], [deep, 0, 0], [deep, UPPER - low, 0], [0, UPPER - low, 0], WALL_IN));
    }
    // The space under the stairs is closed.
    box(s.trim, well.from + 0.1, well.from + 0.2, low - 0.1, UPPER - 0.3, well.west - 0.06, well.east + 0.06, WALL_IN, "yY");
    wall(well.from + 0.1, well.from + 0.2, low - 0.1, UPPER - 0.4, well.west, well.east);
    fence(well.from, well.west, 4.1, well.west, UPPER, UPPER, 1.05, STEEL);
    fence(well.from, well.east, 4.1, well.east, UPPER, UPPER, 1.05, STEEL);
    // Lift, ticket machines and benches upstairs.
    box(s.trim, -5.2, -3.1, UPPER, EAVE - 0.1, MID + 2.2, MID + 4.2, WALL_IN, "y");
    box(s.trim, -5.24, -5.2, UPPER + 0.02, UPPER + 2.1, MID + 2.7, MID + 3.75, STEEL, "X");
    wall(-5.2, -3.1, UPPER, EAVE, MID + 2.2, MID + 4.2);
    for (const a of [-13.5, -12.5, -11.5]) machine(a, UPPER, MID + 4.05, "W");
    for (const a of [-14, -10.5, -1.5]) bench(a, UPPER, MID - 3.7);
    // Ceiling with rows of lamps, seen from below through the windows.
    ceiling(-18.4, 4.1, MID - 4.3, MID + 4.3, EAVE - 0.05, WALL_IN);
    for (let a = -16.5; a < 9; a += 2.9) {
      for (const b of a < 4 ? [MID - 2.4, MID + 2.4] : [MID - 1.6, MID + 1.6]) box(s.trim, a - 0.7, a + 0.7, EAVE - 0.2, EAVE - 0.14, b - 0.13, b + 0.13, LIGHT, "Y");
    }
    for (const a of [-14, -4, 6]) lamp(a, EAVE - 0.4, MID, [18, 15.5, 12]);
    lamp(16, LOW_EAVE - 0.4, MID, [14, 12, 9]);
  }

  function machine(a: number, y: number, b: number, side: "W" | "E"): void {
    s.trim.within(facing(side, a, y, b), () => {
      s.trim.box([-0.38, 0, -0.1], [0.38, 1.85, 0.4], BOARD, "y");
      s.trim.quad([-0.28, 1.15, 0.402], [0.28, 1.15, 0.402], [0.28, 1.6, 0.402], [-0.28, 1.6, 0.402], SCREEN);
      s.trim.box([-0.28, 0.45, 0.4], [0.28, 0.72, 0.42], DARK, "z");
    });
    if (y < UPPER) s.things.push({ a, b, radius: 0.6 });
    if (y < UPPER) box(s.shadow, a - 0.38, a + 0.38, y, y + 1.85, b - 0.2, b + 0.2, BOARD, "y");
    wall(a - 0.4, a + 0.4, y, y + 1.9, side === "W" ? b - 0.4 : b - 0.1, side === "W" ? b + 0.1 : b + 0.4);
  }

  function bench(a: number, y: number, b: number): void {
    if (y < UPPER) s.things.push({ a: a - 0.45, b, radius: 0.55 }, { a: a + 0.45, b, radius: 0.55 });
    for (let i = 0; i < 4; i++) box(s.trim, a - 0.9, a + 0.9, y + 0.43, y + 0.47, b - 0.24 + i * 0.12, b - 0.15 + i * 0.12, WOOD);
    for (const x of [-0.7, 0.7]) box(s.trim, a + x - 0.03, a + x + 0.03, y, y + 0.43, b - 0.22, b + 0.2, DARK, "yY");
    if (y < UPPER) box(s.shadow, a - 0.9, a + 0.9, y + 0.4, y + 0.47, b - 0.24, b + 0.21, WOOD);
    wall(a - 0.9, a + 0.9, y, y + 0.47, b - 0.24, b + 0.21);
  }

  /* ----------------------------------------------------------------- shelter */

  /** The small glass waiting room on the open platform. */
  function shelter(): void {
    const [a0, a1, b0, b1, over] = [28, 32.6, MID - 1.85, MID + 1.85, 0.75];
    const y = platformHeight(30);
    const top = y + 2.75;
    const [n, so, w, east] = [a0 - over, a1 + over, b0 - over, b1 + over];
    const mid = (a0 + a1) / 2;
    const [r0, r1]: [P, P] = [[mid - 0.4, top + 1.35, MID], [mid + 0.4, top + 1.35, MID]];
    plane([n, top, w], [so, top, w], r1, r0);
    plane([so, top, east], [n, top, east], r0, r1);
    plane([so, top, w], [so, top, east], r1, r1);
    plane([n, top, east], [n, top, w], r0, r0);
    for (const [p, q, r, t] of [[n, w, so, w], [n, east, so, east], [n, w, n, east], [so, w, so, east]] as const) fascia(p, q, r, t, top);
    ceiling(n, so, w, east, top - 0.1, SOFFIT);
    box(s.trim, mid - 0.9, mid + 0.9, top - 0.17, top - 0.1, MID - 0.13, MID + 0.13, LIGHT, "Y");
    lamp(mid, top - 0.3, MID, [10, 8.5, 6.4]);
    for (const a of [a0, mid, a1]) for (const b of [b0, b1]) box(s.trim, a - 0.07, a + 0.07, y, top - 0.1, b - 0.07, b + 0.07, POST, "yY");
    const h = top - 0.3 - y;
    // Half of the west side is open: that is the way in.
    pane("W", a0, y + 0.15, b0, mid - a0, h, 3, 3);
    pane("E", a1, y + 0.15, b1, mid - a0, h, 3, 3);
    pane("E", mid, y + 0.15, b1, mid - a0, h, 3, 3);
    pane("S", a1, y + 0.15, b0, b1 - b0, h, 5, 3);
    pane("N", a0, y + 0.15, b1, b1 - b0, h, 5, 3);
    wall(a0, mid, y, top, b0 - 0.06, b0 + 0.06);
    wall(a0, a1, y, top, b1 - 0.06, b1 + 0.06);
    for (const a of [a0, a1]) wall(a - 0.06, a + 0.06, y, top, b0, b1);
    for (const a of [mid - 1.1, mid + 1.1]) bench(a, y, b1 - 0.5);
  }

  /* ------------------------------------------------------------------ bridge */

  /** A concrete strip along a path, with fences on both sides unless told otherwise. */
  function strip(path: P[], half: number, thick: number, beam = 0, fences = { left: true, right: true }, open: (a: number, y: number) => boolean = () => false): void {
    const edge = path.map(([a, y, b], i) => {
      const [p, q] = [path[Math.max(i - 1, 0)]!, path[Math.min(i + 1, path.length - 1)]!];
      const length = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
      const left = [-(q[2] - p[2]) / length, (q[0] - p[0]) / length] as const;
      return { l: [a + left[0] * half, y, b + left[1] * half] as P, r: [a - left[0] * half, y, b - left[1] * half] as P };
    });
    for (let i = 0; i < path.length - 1; i++) {
      const [p, q] = [edge[i]!, edge[i + 1]!];
      for (const to of [s.concrete, s.solid, s.shadow]) to.quad(local(p.r), local(q.r), local(q.l), local(p.l), CONCRETE);
      s.concrete.quad(local(p.l, thick), local(q.l, thick), local(q.r, thick), local(p.r, thick), UNDERSIDE);
      s.concrete.quad(local(p.r, thick + beam), local(q.r, thick + beam), local(q.r), local(p.r), CONCRETE);
      s.concrete.quad(local(q.l, thick + beam), local(p.l, thick + beam), local(p.l), local(q.l), CONCRETE);
      if (fences.right) fence(p.r[0], p.r[2], q.r[0], q.r[2], p.r[1], q.r[1], 1.3);
      if (fences.left && !open((p.l[0] + q.l[0]) / 2, p.l[1])) fence(p.l[0], p.l[2], q.l[0], q.l[2], p.l[1], q.l[1], 1.3);
    }
  }

  /** A flight of steps going up, with solid sides and handrails. */
  function flight(from: P, to: P, half: number, count: number): void {
    const [da, dy, db] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const length = Math.hypot(da, db);
    /** `side` is metres to the left of the climbing direction. */
    const at = (t: number, y: number, side: number): V3 => [from[0] + da * t - (db / length) * side, y, -(from[2] + db * t + (da / length) * side)];
    const thick = 0.32;
    for (let i = 0; i < count; i++) {
      const [t0, t1] = [i / count, (i + 1) / count];
      const [y0, y1] = [from[1] + dy * t0, from[1] + dy * t1];
      s.concrete.quad(at(t0, y0, half), at(t0, y0, -half), at(t0, y1, -half), at(t0, y1, half), RISER);
      s.concrete.quad(at(t0, y1, -half), at(t1, y1, -half), at(t1, y1, half), at(t0, y1, half), CONCRETE);
      s.concrete.quad(at(t0, y0 - thick, -half), at(t1, y1 - thick, -half), at(t1, y1, -half), at(t0, y1, -half), CONCRETE);
      s.concrete.quad(at(t1, y1 - thick, half), at(t0, y0 - thick, half), at(t0, y1, half), at(t1, y1, half), CONCRETE);
    }
    s.concrete.quad(at(0, from[1] - thick, half), at(1, to[1] - thick, half), at(1, to[1] - thick, -half), at(0, from[1] - thick, -half), UNDERSIDE);
    for (const into of [s.solid, s.shadow]) into.quad(at(0, from[1], -half), at(1, to[1], -half), at(1, to[1], half), at(0, from[1], half), CONCRETE);
    for (const side of [-half + 0.06, half - 0.06]) {
      s.trim.tube(at(0, from[1] + 0.95, side), at(1, to[1] + 0.95, side), 0.024, 6, RAILING);
      s.trim.tube(at(0, from[1] + 0.5, side), at(1, to[1] + 0.5, side), 0.016, 4, RAILING);
      for (let i = 0; i <= 5; i++) s.trim.tube(at(i / 5, from[1] + (dy * i) / 5, side), at(i / 5, from[1] + (dy * i) / 5 + 0.95, side), 0.022, 5, RAILING);
      s.solid.quad(at(0, from[1], side), at(1, to[1], side), at(1, to[1] + 1, side), at(0, from[1] + 1, side), CONCRETE);
    }
  }

  function column(a: number, b: number, top: number, radius = 0.34): void {
    const ground = groundAt(a, b) - 0.4;
    for (const [to, sides] of [[s.concrete, 12], [s.shadow, 6], [s.solid, 8]] as const) to.tube([a, ground, -b], [a, top, -b], radius, sides, CONCRETE);
  }

  /** A flat landing at any height. */
  function landing(a0: number, a1: number, b0: number, b1: number, y: number, thick: number): void {
    box(s.concrete, a0, a1, y - thick, y, b0, b1, CONCRETE);
    box(s.solid, a0, a1, y - 0.3, y, b0, b1, CONCRETE);
    box(s.shadow, a0, a1, y - 0.3, y, b0, b1, CONCRETE, "xXyzZ");
  }

  function bridge(): void {
    const A = BRIDGE_A;
    const [west, east] = [A - DECK, A + DECK];
    // Main deck. The fence is open at the station doors, where the floor reaches out to meet the deck.
    const doors = [MID - 4.35, MID + 4.35] as const;
    strip([[A, UPPER, -33.2], [A, UPPER, doors[0]]], DECK, DECK_THICK, DECK_BEAM);
    strip([[A, UPPER, doors[0]], [A, UPPER, doors[1]]], DECK, DECK_THICK, DECK_BEAM, { left: true, right: false });
    strip([[A, UPPER, doors[1]], [A, UPPER, 32.7]], DECK, DECK_THICK, DECK_BEAM);
    for (const a of [A - 1.1, A + 1.1]) box(s.concrete, a - 0.22, a + 0.22, UPPER - 0.92, UPPER - DECK_THICK, -33.2, 32.7, UNDERSIDE, "zZY");

    // East end: landing, a straight ramp south and a stair north.
    const thick = DECK_THICK + DECK_BEAM;
    landing(west, east, 32.7, 35.9, UPPER, thick);
    const [rampEnd, rampFoot] = [26.2, groundAt(26.2, 34.3) + 0.02];
    strip([[east, UPPER, 34.3], [3.6, (UPPER + rampFoot) / 2, 34.3], [rampEnd, rampFoot, 34.3]], 1.5, 0.3);
    flight([-31, groundAt(-31, 34.3) + 0.02, 34.3], [west, UPPER, 34.3], 1.4, 24);
    fence(west, 35.85, east, 35.85, UPPER, UPPER, 1.3);
    for (const a of [-12, -4, 4]) column(a, 34.3, UPPER + ((rampFoot - UPPER) * (a - east)) / (rampEnd - east) - 0.28, 0.3);

    // West end: walkway to the stairs, two double flights around a landing, and the spiral ramp.
    landing(west, east, -36.6, -33.2, UPPER, thick);
    landing(-31.8, west, -36.6, -33.4, UPPER, thick);
    fence(-31.75, -33.45, west, -33.45, UPPER, UPPER, 1.3);
    fence(-31.75, -36.55, -31.75, -33.45, UPPER, UPPER, 1.3);
    fence(-27.6, -36.55, west - 0.05, -36.55, UPPER, UPPER, 1.3);
    fence(east - 0.05, -36.55, east - 0.05, -33.2, UPPER, UPPER, 1.3);
    const ground = groundAt(-24.5, -35) + 0.02;
    const middle = (UPPER + ground) / 2;
    for (const a of [-23.7, -25.6]) flight([a, ground, -35.6], [a, middle, -42.5], 0.85, 16);
    landing(-31.8, -22.7, -44.4, -42.4, middle, 0.3);
    fence(-31.75, -44.35, -22.75, -44.35, middle, middle, 1.15);
    for (const a of [-22.75, -31.75]) fence(a, -44.35, a, -42.5, middle, middle, 1.15);
    fence(-27.7, -42.45, -26.4, -42.45, middle, middle, 1.15); // Between the two pairs of flights.
    for (const a of [-28.6, -30.7]) flight([a, middle, -42.5], [a, UPPER, -36.6], 0.95, 16);
    for (const a of [-31.2, -27.2, -23.2]) column(a, -43.4, middle - 0.3, 0.22);
    column(-31, -35, UPPER - thick, 0.26);

    // Once round, then out under the bridge to the ground, as mapped.
    const plan: XZ[] = [[A, -36.6], [-20.3, -39], [-18.9, -40.2], [-16.8, -39.9], [-15.7, -38.4], [-15.2, -36.6], [-13.7, -34.7], [-12.2, -34.1], [-8.4, -34.1], [-6.6, -34.8], [-5.4, -36.2], [-4.9, -38], [-4.9, -40.7], [-5.4, -42.3], [-6.6, -43.8], [-8.2, -44.6], [-10.2, -44.9], [-12.5, -44.7], [-14, -43.9], [-15.1, -42.4], [-15.6, -40.4], [-16, -37.2], [-17, -35.1], [-18.6, -34.4], [-22, -34.4]];
    const path = new Line(plan, 1.6);
    const base = groundAt(-22, -34.4) + 0.02;
    const points = Array.from({ length: Math.round(path.length / path.step) + 1 }, (_, i): P => {
      const at = path.at(i * path.step);
      const t = Math.min(Math.max((i * path.step - 2) / (path.length - 2), 0), 1);
      return [at.x, UPPER + (base - UPPER) * t, at.z];
    });
    // At its foot the ramp meets the footpath from the stairs, so the railing on the campus side ends early.
    strip(points, 1.35, 0.28, 0, { left: true, right: true }, (a, y) => a < -17.8 && y < base + 1.2);
    for (const share of [0.17, 0.3, 0.42, 0.54, 0.66]) {
      const [a, y, b] = points[Math.round(share * (points.length - 1))]!;
      column(a, b, y - 0.28, 0.24);
    }

    // Piers at the ends, beside the road and in the medians; lamps; the name towards campus.
    for (const b of [-32.6, -27.2, 10.6, 31.4]) {
      for (const a of [A - 1.1, A + 1.1]) column(a, b, UPPER - 1);
      box(s.concrete, A - 1.7, A + 1.7, UPPER - 1.35, UPPER - 0.98, b - 0.4, b + 0.4, CONCRETE);
    }
    for (const b of [-30, -18, 12, 24]) {
      s.trim.tube([west, UPPER, -b], [west, UPPER + 3.1, -b], 0.05, 7, RAILING, false, 0.035);
      box(s.trim, west, west + 0.5, UPPER + 3.05, UPPER + 3.13, b - 0.12, b + 0.12, DARK, "y");
      ceiling(west, west + 0.45, b - 0.1, b + 0.1, UPPER + 3.045, LIGHT);
      lamp(west + 0.3, UPPER + 3, b, [9, 7.4, 5.2]);
    }
    sign("W", A - 1.4, UPPER - 0.64, -36.62, 2.8, 0.42, "University Station", "blue");
  }

  /* --------------------------------------------------------------- furniture */

  function furniture(): void {
    // Lamp standards along the open platform.
    for (const a of [-36, -30, 26, 36.5, 44, 51.5, 59]) {
      const y = platformHeight(a);
      box(s.concrete, a - 0.2, a + 0.2, y, y + 0.35, MID - 0.2, MID + 0.2, CONCRETE, "y");
      s.trim.tube([a, y + 0.3, -MID], [a, y + 4.3, -MID], 0.065, 8, POST, false, 0.05);
      s.shadow.tube([a, y, -MID], [a, y + 4.3, -MID], 0.065, 4, POST);
      box(s.shadow, a - 0.2, a + 0.2, y, y + 0.35, MID - 0.2, MID + 0.2, CONCRETE, "yY");
      box(s.shadow, a - 0.13, a + 0.13, y + 4.3, y + 4.38, MID - 1.15, MID + 1.15, DARK, "xXyzZ");
      for (const b of [MID - 0.9, MID + 0.9]) {
        s.trim.tube([a, y + 4.25, -MID], [a, y + 4.35, -b], 0.03, 5, POST);
        box(s.trim, a - 0.13, a + 0.13, y + 4.3, y + 4.38, b - 0.25, b + 0.25, DARK, "y");
        ceiling(a - 0.11, a + 0.11, b - 0.23, b + 0.23, y + 4.295, LIGHT);
      }
      lamp(a, y + 4.2, MID, [22, 19.5, 16]);
      wall(a - 0.2, a + 0.2, y, y + 2.5, MID - 0.2, MID + 0.2);
      s.things.push({ a, b: MID, radius: 0.3 });
    }
    // Station name boards on two posts, readable from the trains.
    for (const a of [-33, 40, 55]) {
      const y = platformHeight(a);
      for (const x of [-0.95, 0.95]) for (const to of [s.trim, s.shadow]) to.tube([a + x, y, -MID], [a + x, y + 2.75, -MID], 0.045, to === s.trim ? 6 : 4, POST);
      box(s.shadow, a - 1, a + 1, y + 2.02, y + 2.72, MID - 0.05, MID + 0.05, BOARD, "xXyY");
      box(s.trim, a - 1, a + 1, y + 2.02, y + 2.72, MID - 0.05, MID + 0.05, BOARD);
      sign("W", a - 0.98, y + 2.04, MID - 0.056, 1.96, 0.66, "University", "blue");
      sign("E", a + 0.98, y + 2.04, MID + 0.056, 1.96, 0.66, "University", "blue");
      wall(a - 1, a + 1, y, y + 2.7, MID - 0.1, MID + 0.1);
      s.things.push({ a: a - 0.6, b: MID, radius: 0.5 }, { a: a + 0.6, b: MID, radius: 0.5 });
    }
    // Direction boards under the low roof: the east track goes north, the west track to downtown.
    for (const a of [20.6, -2]) {
      for (const [b, text] of [[MID - 3.3, "SOMERSET"], [MID + 3.3, "TUSCANY"]] as const) {
        box(s.trim, a - 0.09, a + 0.09, LOW_EAVE - 0.72, LOW_EAVE - 0.38, b - 0.8, b + 0.8, DARK);
        for (const x of [-0.6, 0.6]) s.trim.tube([a, LOW_EAVE - 0.4, -b - x], [a, LOW_EAVE - 0.2, -b - x], 0.015, 4, STEEL);
        sign("S", a + 0.096, LOW_EAVE - 0.7, b - 0.76, 1.52, 0.3, text, "led");
        sign("N", a - 0.096, LOW_EAVE - 0.7, b + 0.76, 1.52, 0.3, text, "led");
      }
    }
    // Recycling and waste bins, benches, ticket machines.
    for (const a of [24.5, 47.5, -28]) {
      const y = platformHeight(a);
      for (const [x, look] of [[0, BLUE_BIN], [0.62, DARK]] as const) {
        box(s.trim, a + x, a + x + 0.55, y, y + 1, MID - 0.3, MID + 0.3, look, "y");
        box(s.trim, a + x + 0.08, a + x + 0.47, y + 0.75, y + 0.9, MID - 0.305, MID + 0.305, BLACK, "xXyY");
      }
      box(s.shadow, a, a + 1.17, y, y + 1, MID - 0.3, MID + 0.3, DARK, "y");
      wall(a, a + 1.2, y, y + 1, MID - 0.3, MID + 0.3);
      s.things.push({ a: a + 0.6, b: MID, radius: 0.7 });
    }
    for (const a of [38.3, 42, 49.5, 53, 57.2, -38.2]) for (const b of [MID - 0.45, MID + 0.45]) bench(a, platformHeight(a), b);
    machine(26.9, platformHeight(27), MID - 0.12, "W");
    machine(-26.2, platformHeight(-26), MID + 0.12, "E");
  }

  /* ---------------------------------------------------------------- barriers */

  /** Concrete safety barrier. The west one is in the City's surface map; the east one is a guess. */
  function barriers(): void {
    const phone = detail === "phone";
    const profile: [number, number][] = phone ? [[-0.3, 0], [-0.13, 0.33], [-0.08, 0.85], [0.08, 0.85], [0.13, 0.33], [0.3, 0]] : [[-0.3, 0], [-0.3, 0.08], [-0.13, 0.33], [-0.08, 0.85], [0.08, 0.85], [0.13, 0.33], [0.3, 0.08], [0.3, 0]];
    const piece = phone ? 8 : 4;
    for (const b of [-7.15, 13.2]) {
      for (let a = -66; a < 96; a += piece) {
        const [y0, y1] = [groundAt(a, b) - 0.03, groundAt(a + piece - 0.03, b) - 0.03];
        const look = M(0xa8a296, 0.92, 0, { dirt: 0.55 + 0.35 * Math.abs(Math.sin(a)) });
        for (let i = 0; i < profile.length - 1; i++) {
          const [[p, h0], [q, h1]] = [profile[i]!, profile[i + 1]!];
          s.concrete.quad([a, y0 + h1, -(b + q)], [a, y0 + h0, -(b + p)], [a + piece - 0.03, y1 + h0, -(b + p)], [a + piece - 0.03, y1 + h1, -(b + q)], look);
        }
      }
      for (let a = -66; a < 96; a += 8) {
        const [y0, y1] = [groundAt(a, b), groundAt(Math.min(a + 8, 96), b)];
        for (const side of [-0.05, 0.05]) {
          const quad: [V3, V3, V3, V3] = [[a, y0, -(b + side)], [a + 8, y1, -(b + side)], [a + 8, y1 + 0.82, -(b + side)], [a, y0 + 0.82, -(b + side)]];
          if (side < 0) s.shadow.quad(...quad, CONCRETE); else s.shadow.quad(quad[1], quad[0], quad[3], quad[2], CONCRETE);
        }
      }
      wall(-66, 96, 3, 4.9, b - 0.15, b + 0.15);
    }
  }
}

/** Parts of the platform taken up by the house and the glass shelter, station metres. */
export const CLOSED = [{ a0: -24.3, a1: 22, b0: MID - 2.2, b1: MID + 2.2 }, { a0: 27.8, a1: 32.8, b0: MID - 2, b1: MID + 2 }];

/** True under the station roof, where snow and rain do not land. */
export function underStationRoof(x: number, z: number): boolean {
  const [a, b] = across(x, z);
  return a > -24.6 && a < 22.3 && Math.abs(b - MID) < 4.4;
}
