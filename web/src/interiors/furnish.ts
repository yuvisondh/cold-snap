import { chance, type Builder, type Spot, type Surface, type UV, type V3 } from "./build";
import { books, cup, leaves } from "./dress";
import type { Piece } from "./plan";

const LEG: Surface = ["metal", 0x55595d];
const SEATS = [0xb3262e, 0xe0a526, 0x2f5d7c, 0x3b7a5a, 0xd8d3c6];

/** What stands at every spot of a hall, and how far it reaches from there. Zero means nothing solid. */
export const REACH: Record<NonNullable<Piece["use"]>, number> = {
  food: 0.42, library: 0.6, study: 0.6, lounge: 0.7, museum: 0.6, atrium: 0.75, foyer: 0.6, lobby: 0.6, ice: 0,
};

/** Draws one piece of furniture. The spot's directions follow the hall. */
export function furnish(build: Builder, use: NonNullable<Piece["use"]>, s: Spot, simple: boolean): void {
  const roll = chance(s.x, s.z, 9);
  switch (use) {
    case "food": {
      table(build, s, 0.76, 0.76, ["wood", 0xc79a63]);
      const seats = simple ? [0, 180] : [0, 90, 180, 270];
      const colour = SEATS[Math.floor(roll * SEATS.length)]!;
      for (const turn of seats) chair(build, s.turned(turn + (chance(s.x, s.z, turn) - 0.5) * 34).moved(0, 0, 0.62 + chance(s.z, s.x, turn) * 0.16), colour, simple);
      // Somebody's lunch: a tray with a bowl and a cup.
      if (!simple && roll > 0.45) {
        const tray = s.turned(roll * 720).moved(0.04, 0.745, 0.14);
        tray.box(build, ["plastic", 0x6b3a2c], -0.2, 0.2, 0, 0.014, -0.14, 0.14, "fklrt");
        tray.box(build, ["paint", 0xf4f1e8], -0.13, 0.03, 0.014, 0.06, -0.08, 0.08, "fklr");
        tray.box(build, ["fabric", [0xc77a35, 0x6f8f3f, 0xb04a2c][Math.floor(roll * 30) % 3]!], -0.12, 0.02, 0.05, 0.052, -0.07, 0.07, "t");
        cup(build, tray.moved(0.12, 0.014, 0.03));
      }
      return;
    }
    case "library":
    case "study":
      if (roll < 0.42 && use === "library") {
        for (const turn of [0, 180]) {
          const side = s.turned(turn).moved(-1.1, 0, 0.02);
          books(build, side, 2.2, 1.7, 0);
          side.box(build, ["wood", 0xc9a273], 0, 0.03, 0, 1.72, 0, 0.3, "flrt");
          side.box(build, ["wood", 0xc9a273], 2.17, 2.2, 0, 1.72, 0, 0.3, "flrt");
          side.box(build, ["wood", 0xc9a273], 0, 2.2, 1.7, 1.73, 0, 0.3, "flrt");
        }
        return;
      }
      table(build, s, 1.7, 0.85, ["wood", 0xd2ae7e]);
      for (const [turn, u] of [[0, -0.42], [0, 0.42], [180, -0.42], [180, 0.42]] as const) {
        if (chance(s.x + u, s.z + turn, 3) < 0.85) chair(build, s.turned(turn).moved(u, 0, 0.62 + chance(s.x, s.z + u, turn) * 0.15), use === "library" ? 0xd0502f : 0x3f6f8c, simple);
      }
      // A desk lamp and somebody's open laptop.
      if (roll > 0.6) {
        s.box(build, ["plastic", 0x2a2d30], -0.2, 0.12, 0.745, 0.76, 0.05, 0.28, "flrt");
        s.turned(180).moved(-0.12, 0.76, -0.05).sheet(build, ["show", 0x9fb7c9], 0, 0.32, 0, 0.2, 0, [0.5, 0.5, 0.5001, 0.5001]);
      }
      return;
    case "lounge":
      sofa(build, s.moved(0, 0, -0.35), SEATS[Math.floor(roll * 4)]!, simple);
      sofa(build, s.turned(180).moved(0, 0, -1.25), SEATS[Math.floor(roll * 4)]!, simple);
      s.moved(0, 0, 0.45).box(build, ["wood", 0x7d5436], -0.45, 0.45, 0.32, 0.36, -0.25, 0.25, "fklrtb");
      if (simple) return;
      for (const u of [-0.42, 0.38]) for (const o of [0.23, 0.63]) s.box(build, LEG, u, u + 0.04, 0, 0.32, o, o + 0.04, "fklr");
      if (roll > 0.4) cup(build, s.moved(roll * 0.6 - 0.4, 0.36, 0.4));
      return;
    case "museum":
      s.box(build, ["wood", 0x6b4a30], -0.55, 0.55, 0, 0.85, -0.35, 0.35, "fklrt");
      for (const [u, o] of [[-0.55, -0.35], [0.52, -0.35], [-0.55, 0.32], [0.52, 0.32]] as const) s.box(build, LEG, u, u + 0.03, 0.85, 1.35, o, o + 0.03, "fklr");
      s.box(build, LEG, -0.55, 0.55, 1.35, 1.38, -0.35, 0.35, "fklrtb");
      for (let k = 0; k < 7; k++) {
        const g = 0.06 + chance(s.x, s.z, k) * 0.09;
        s.moved(-0.4 + (k % 4) * 0.27, 0.85, k < 4 ? -0.15 : 0.15).turned(k * 50).box(build, ["concrete", [0x9b7bb0, 0xb58a4a, 0x5f7f86, 0x8a5a48][k % 4]!], -g / 2, g / 2, 0, g * 1.4, -g / 2, g / 2, "fklrt");
      }
      return;
    default:
      // A big planter with a bench around it.
      s.box(build, ["concrete", 0xa8a196], -0.62, 0.62, 0, 0.5, -0.62, 0.62, "fklr");
      s.box(build, ["wood", 0xb4875a], -0.75, 0.75, 0.42, 0.5, 0.42, 0.75, "fklrtb");
      s.box(build, ["wood", 0xb4875a], -0.75, 0.75, 0.42, 0.5, -0.75, -0.42, "fklrtb");
      s.box(build, ["fabric", 0x3a2c20], -0.6, 0.6, 0.46, 0.47, -0.42, 0.42, "t");
      for (const u of [-0.3, 0.3]) leaves(build, s.moved(u, 0.44, 0), 1.35 + roll * 0.4);
  }
}

function table(build: Builder, s: Spot, wide: number, deep: number, top: Surface): void {
  s.box(build, top, -wide / 2, wide / 2, 0.71, 0.745, -deep / 2, deep / 2, "fklrtb");
  if (wide < 1) {
    s.box(build, LEG, -0.03, 0.03, 0.03, 0.71, -0.03, 0.03, "fklr");
    return s.box(build, LEG, -0.24, 0.24, 0, 0.03, -0.24, 0.24, "fklrt");
  }
  for (const u of [-wide / 2 + 0.06, wide / 2 - 0.1]) for (const o of [-deep / 2 + 0.06, deep / 2 - 0.1]) s.box(build, LEG, u, u + 0.04, 0, 0.71, o, o + 0.04, "fklr");
}

/** A chair whose sitter looks towards the spot's back, where the table is. */
function chair(build: Builder, s: Spot, colour: number, simple: boolean): void {
  const shell: Surface = ["plastic", colour];
  if (simple) {
    s.box(build, shell, -0.21, 0.21, 0.43, 0.46, -0.2, 0.22, "fklrtb");
    s.box(build, shell, -0.2, 0.2, 0.56, 0.84, 0.2, 0.225, "fklrt");
    return s.box(build, LEG, -0.03, 0.03, 0, 0.43, -0.03, 0.03, "fklr");
  }
  // A moulded seat with cut corners, a back that bends around the sitter, and legs that lean outwards.
  const rim: [number, number][] = [[-0.13, 0.21], [0.13, 0.21], [0.21, 0.13], [0.2, -0.14], [0.13, -0.21], [-0.13, -0.21], [-0.2, -0.14], [-0.21, 0.13]];
  const flat = (p: V3) => [p[0], p[2]] as const;
  build.polygon(shell, rim.map(([u, o]) => s.at(u, 0.455, o)), flat);
  build.polygon(shell, rim.map(([u, o]) => s.at(u * 0.94, 0.425, o * 0.94)).reverse(), flat);
  rim.forEach(([u, o], k) => {
    const [v, q] = rim[(k + 1) % rim.length]!;
    build.polygon(shell, [s.at(u * 0.94, 0.425, o * 0.94), s.at(v * 0.94, 0.425, q * 0.94), s.at(v, 0.455, q), s.at(u, 0.455, o)], (p) => [p[0] + p[2], p[1]]);
  });
  const bend = (k: number, up: number, thick: number): V3 => {
    const u = -0.21 + k * 0.105;
    return s.at(u * (up > 0.7 ? 1 : 0.92), up, 0.235 + (up - 0.55) * 0.16 - u * u * 1.5 + thick);
  };
  for (let k = 0; k < 4; k++) {
    const side = (p: V3) => [p[0] + p[2], p[1]] as const;
    build.polygon(shell, [bend(k + 1, 0.55, 0), bend(k, 0.55, 0), bend(k, 0.83, 0), bend(k + 1, 0.83, 0)], side);
    build.polygon(shell, [bend(k, 0.55, 0.018), bend(k + 1, 0.55, 0.018), bend(k + 1, 0.83, 0.018), bend(k, 0.83, 0.018)], side);
    build.polygon(shell, [bend(k, 0.83, 0.018), bend(k + 1, 0.83, 0.018), bend(k + 1, 0.83, 0), bend(k, 0.83, 0)], side);
  }
  for (const u of [-1, 1]) {
    rod(build, LEG, s.at(u * 0.21, 0, -0.21), s.at(u * 0.16, 0.43, -0.16), 0.013);
    rod(build, LEG, s.at(u * 0.21, 0, 0.23), s.at(u * 0.16, 0.44, 0.16), 0.013);
    rod(build, LEG, s.at(u * 0.16, 0.43, 0.17), s.at(u * 0.17, 0.66, 0.235), 0.011);
  }
}

/** A thin round bar between two points, with three sides. */
function rod(build: Builder, surface: Surface, a: V3, b: V3, r: number): void {
  const corner = (p: V3, k: number): V3 => [p[0] + Math.cos((k * 2 * Math.PI) / 3) * r, p[1], p[2] - Math.sin((k * 2 * Math.PI) / 3) * r];
  for (let k = 0; k < 3; k++) build.polygon(surface, [corner(a, k), corner(a, k + 1), corner(b, k + 1), corner(b, k)], (p) => [p[0] + p[2], p[1]]);
}

function sofa(build: Builder, s: Spot, colour: number, simple: boolean): void {
  const cloth: Surface = ["fabric", colour];
  if (simple) {
    s.box(build, cloth, -0.8, 0.8, 0.1, 0.42, -0.3, 0.42, "fklrt");
    s.box(build, cloth, -0.8, 0.8, 0.42, 0.82, -0.36, -0.16, "fklrt");
    for (const u of [-0.92, 0.8]) s.box(build, cloth, u, u + 0.12, 0.1, 0.6, -0.36, 0.42, "fklrt");
    return;
  }
  s.box(build, cloth, -0.8, 0.8, 0.12, 0.3, -0.29, 0.38, "fk");
  for (const u of [-0.88, 0.84]) for (const o of [-0.32, 0.34]) s.box(build, LEG, u, u + 0.04, 0, 0.12, o, o + 0.04, "fklr");
  for (const u of [-0.8, 0.005]) {
    cushion(build, cloth, s, [u, u + 0.795], [0.28, 0.45], [-0.2, 0.42], 0.035);
    cushion(build, cloth, s, [u, u + 0.795], [0.24, 0.84], [-0.3, -0.12], 0.04, -0.07);
  }
  for (const u of [-0.93, 0.8]) cushion(build, cloth, s, [u, u + 0.13], [0.12, 0.6], [-0.36, 0.42], 0.03);
}

/** A stuffed block with its upright and upper edges cut off by `r`. The top is shifted by `lean`. */
function cushion(build: Builder, surface: Surface, s: Spot, [u0, u1]: UV, [y0, y1]: UV, [o0, o1]: UV, r: number, lean = 0): void {
  const ring = (up: number, inset: number, shift: number): V3[] => {
    const [a, b, c, d] = [u0 + inset, u1 - inset, o0 + inset + shift, o1 - inset + shift];
    return ([[a + r, d], [b - r, d], [b, d - r], [b, c + r], [b - r, c], [a + r, c], [a, c + r], [a, d - r]] as const).map(([u, o]) => s.at(u, up, o));
  };
  const rings = [ring(y0, 0, 0), ring(y1 - r, 0, lean), ring(y1, r, lean)] as const;
  for (const [low, high] of [[rings[0], rings[1]], [rings[1], rings[2]]] as const) {
    low.forEach((p, k) => build.polygon(surface, [p, low[(k + 1) % 8]!, high[(k + 1) % 8]!, high[k]!], ([x, y, z]) => [x + z, y]));
  }
  build.polygon(surface, rings[2], ([x, , z]) => [x, z]);
}
