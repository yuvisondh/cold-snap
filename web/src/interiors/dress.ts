import { chance, type Builder, type Spot, type Surface, type V3 } from "./build";
import type { Look } from "./looks";
import type { Sheet } from "./sheet";

const WHITE = 0xffffff;
const PRINT: Surface = ["print", WHITE];
const SHOW: Surface = ["show", 0xb8b8b8];
const STEEL: Surface = ["metal", 0x9a9da0];
const DARK: Surface = ["metal", 0x3a3d40];
const OAK: Surface = ["wood", 0xb4875a];
const CORK: Surface = ["fabric", 0xb08a5c];

/** Everything that can stand along a wall: metres of wall it needs, how far it reaches into the room, and how high it is in the way. */
export const THINGS: Record<string, { wide: number; deep: number; tall: number }> = {
  door: { wide: 1.25, deep: 0.06, tall: 0 },
  doors: { wide: 2, deep: 0.06, tall: 0 },
  arch: { wide: 2.5, deep: 0.08, tall: 0 },
  board: { wide: 2.6, deep: 0.05, tall: 0 },
  poster: { wide: 1.4, deep: 0.01, tall: 0 },
  mural: { wide: 4.2, deep: 0.01, tall: 0 },
  frog: { wide: 1.9, deep: 0.01, tall: 0 },
  screen: { wide: 1.5, deep: 0.08, tall: 0 },
  locker: { wide: 3.72, deep: 0.36, tall: 1.8 },
  bench: { wide: 2, deep: 0.45, tall: 0.45 },
  vending: { wide: 2.1, deep: 0.62, tall: 1.85 },
  bins: { wide: 1.75, deep: 0.45, tall: 1.05 },
  fountain: { wide: 0.7, deep: 0.35, tall: 1.2 },
  case: { wide: 2.4, deep: 0.45, tall: 2 },
  plant: { wide: 0.9, deep: 0.5, tall: 0.6 },
  stall: { wide: 5.4, deep: 0.9, tall: 1.1 },
  shelf: { wide: 2.9, deep: 0.36, tall: 2 },
  glass: { wide: 4.7, deep: 0.08, tall: 0 },
  clock: { wide: 0.5, deep: 0.05, tall: 0 },
  safety: { wide: 0.9, deep: 0.16, tall: 0 },
  // These three stand under windows.
  radiator: { wide: 1.8, deep: 0.13, tall: 0.6 },
  ledge: { wide: 2.4, deep: 0.8, tall: 1.05 },
};

/** What stands along a wall `length` metres long: the word and where it begins. The same wall always gets the same things. */
export function along(words: string[], length: number, x: number, z: number): { word: string; from: number }[] {
  const out: { word: string; from: number }[] = [];
  let at = 0.5 + chance(x, z, 1) * 1.2;
  let pick = Math.floor(chance(x, z, 2) * words.length);
  for (let tries = 0; at < length && tries < 60; tries++) {
    const word = words[pick++ % words.length]!;
    const { wide } = THINGS[word]!;
    if (at + wide + 0.4 > length) continue;
    out.push({ word, from: at });
    at += wide + 0.5 + chance(x + at, z, 3) ** 2 * 3.5;
  }
  return out;
}

/** Draws one thing. `s` is its lower left corner on the wall. */
export function thing(build: Builder, word: string, s: Spot, look: Look, sheet: Sheet): void {
  const roll = (salt: number) => chance(s.x, s.z, salt);
  const pick = <T>(list: readonly T[], salt: number) => list[Math.floor(roll(salt) * list.length)]!;
  const { wide, deep, tall } = THINGS[word]!;

  switch (word) {
    case "door": {
      const [a, b] = [0.13, 1.09];
      const frame: Surface = ["metal", 0x6e7276];
      s.box(build, frame, a - 0.07, a, 0, 2.2, 0, deep);
      s.box(build, frame, b, b + 0.07, 0, 2.2, 0, deep);
      s.box(build, frame, a - 0.07, b + 0.07, 2.13, 2.2, 0, deep, "fbt");
      s.sheet(build, ["wood", look.door], a, b, 0.01, 2.13, 0.012, [a, 0, b, 2.13]);
      s.sheet(build, STEEL, a + 0.04, b - 0.04, 0.03, 0.24, 0.016, undefined, 0.35);
      if (roll(4) < 0.6) s.sheet(build, ["plastic", 0x1b2125], b - 0.27, b - 0.14, 1.1, 1.85, 0.016);
      s.box(build, STEEL, b - 0.12, b - 0.03, 1.0, 1.03, 0.012, 0.07, "fltb");
      s.sheet(build, PRINT, b + 0.12, b + 0.32, 1.5, 1.6, 0.012, pick(sheet.rooms, 5));
      // The lock, the light switch of the room, three hinges and an arm that closes the door.
      s.sheet(build, STEEL, b - 0.1, b - 0.05, 0.86, 0.93, 0.016);
      s.box(build, ["plastic", 0xe9e6dc], b + 0.18, b + 0.26, 1.08, 1.2, 0, 0.008, "flrt");
      for (const up of [0.25, 1.05, 1.85]) s.sheet(build, STEEL, a - 0.012, a + 0.012, up, up + 0.1, deep + 0.002);
      if (roll(6) < 0.7) s.box(build, STEEL, a + 0.03, a + 0.3, 2.0, 2.06, 0.012, 0.07, "flrb");
      return;
    }
    case "doors": {
      // Two closed steel doors with narrow panes and push bars.
      for (const u of [0.05, wide - 0.11]) s.box(build, DARK, u, u + 0.06, 0, 2.24, 0, deep);
      s.box(build, DARK, 0.05, wide - 0.05, 2.18, 2.24, 0, deep, "fbt");
      for (const side of [0, 1]) {
        const [a, b] = side ? [wide / 2 + 0.005, wide - 0.11] : [0.11, wide / 2 - 0.005];
        s.sheet(build, ["metal", 0x8d9296], a, b, 0.01, 2.18, 0.012);
        s.sheet(build, ["plastic", 0x1b2125], side ? a + 0.1 : b - 0.24, side ? a + 0.24 : b - 0.1, 1.15, 1.9, 0.016);
        s.box(build, STEEL, a + 0.06, b - 0.06, 0.98, 1.04, 0.012, 0.09, "fltb");
      }
      return;
    }
    case "arch": {
      // Two doors to a lecture theatre under a round arch.
      const [middle, r] = [wide / 2, 0.95];
      const rim: V3[] = [];
      for (let k = 0; k <= 10; k++) rim.push(s.at(middle + Math.cos((k * Math.PI) / 10) * r, 1.75 + Math.sin((k * Math.PI) / 10) * r * 0.72, 0.012));
      build.polygon(["paint", 0x3a2a22], [...rim], (p) => [p[0], p[1]]);
      for (let k = 0; k < 10; k++) {
        const ring = (q: number, f: number): V3 => s.at(middle + Math.cos((q * Math.PI) / 10) * r * f, 1.75 + Math.sin((q * Math.PI) / 10) * r * 0.72 * f, 0.05);
        build.polygon(["concrete", 0xc4b49c], [ring(k, 1), ring(k, 1.14), ring(k + 1, 1.14), ring(k + 1, 1)], (p) => [p[0], p[1]]);
      }
      s.box(build, ["concrete", 0xc4b49c], middle - r * 1.14, middle - r, 0, 1.75, 0, 0.05, "flr");
      s.box(build, ["concrete", 0xc4b49c], middle + r, middle + r * 1.14, 0, 1.75, 0, 0.05, "flr");
      for (const side of [0, 1]) {
        const u = middle - r + side * r;
        s.sheet(build, ["wood", look.door], u + 0.01, u + r - 0.01, 0.01, 1.75, 0.016);
        s.sheet(build, ["plastic", 0x1b2125], u + (side ? 0.12 : r - 0.24), u + (side ? 0.24 : r - 0.12), 1, 1.55, 0.02);
        s.box(build, STEEL, u + (side ? 0.04 : r - 0.07), u + (side ? 0.07 : r - 0.04), 0.9, 1.3, 0.016, 0.06, "flr");
      }
      const { frame } = { frame: pick(sheet.rooms, 6) };
      s.sheet(build, PRINT, middle + r * 1.14 + 0.06, middle + r * 1.14 + 0.26, 1.5, 1.6, 0.012, frame);
      return;
    }
    case "board": {
      s.box(build, OAK, 0.05, wide - 0.05, 0.95, 2.1, 0, 0.03, "flrtb");
      s.sheet(build, CORK, 0.1, wide - 0.1, 1, 2.05, 0.034);
      for (let u = 0.16, k = 0; u < wide - 0.45; k++) {
        const [w, h] = [0.24 + roll(20 + k) * 0.1, 0.33 + roll(40 + k) * 0.12];
        for (let up = 1.04 + roll(60 + k) * 0.08; up + h < 2.03; up += h + 0.03 + roll(80 + k) * 0.08) {
          if (roll(100 + k + up * 10) < 0.14) continue;
          s.sheet(build, PRINT, u, u + w, up, up + h, 0.038 + (k % 3) * 0.002, sheet.posters[Math.floor(roll(120 + k * 7 + up * 31) * sheet.posters.length)]);
        }
        u += w + 0.02 + roll(140 + k) * 0.1;
      }
      return;
    }
    case "poster":
      for (let k = 0; k < 1 + Math.floor(roll(7) * 3); k++) {
        s.sheet(build, PRINT, k * 0.46, k * 0.46 + 0.42, 1.15 + roll(k + 8) * 0.06, 1.72 + roll(k + 8) * 0.06, 0.008, sheet.posters[Math.floor(roll(k + 11) * sheet.posters.length)]);
      }
      return;
    case "mural":
      return s.sheet(build, PRINT, 0.1, wide - 0.1, 0.95, 2.5, 0.008, sheet.mural);
    case "frog":
      return s.sheet(build, PRINT, 0.1, wide - 0.1, 0.9, 2.6, 0.008, sheet.frog);
    case "screen":
      s.box(build, DARK, 0.1, wide - 0.1, 1.2, 1.99, 0, deep, "lrtb");
      return s.sheet(build, SHOW, 0.1, wide - 0.1, 1.2, 1.99, deep, pick(sheet.screens, 9));
    case "locker": {
      const w = 0.3;
      const count = Math.floor(wide / w);
      const paint: Surface = ["metal", look.accent];
      s.box(build, DARK, 0, count * w, 0, 0.1, 0, deep - 0.04, "flr", 0.4);
      s.box(build, paint, 0, count * w, 0.1, tall, 0, deep - 0.01, "lrt");
      s.sheet(build, DARK, 0, count * w, 0.1, tall, deep - 0.012);
      for (let k = 0; k < count; k++) {
        s.sheet(build, paint, k * w + 0.006, (k + 1) * w - 0.006, 0.11, tall - 0.01, deep, undefined, roll(k + 30) * 0.3);
        for (const up of [1.52, 1.56, 1.6]) s.sheet(build, DARK, k * w + 0.08, (k + 1) * w - 0.08, up, up + 0.012, deep + 0.003);
        s.box(build, STEEL, (k + 1) * w - 0.07, (k + 1) * w - 0.045, 0.9, 1.02, deep, deep + 0.02, "flr");
      }
      return;
    }
    case "bench":
      for (let k = 0; k < 4; k++) s.box(build, OAK, 0.05, wide - 0.05, 0.41, 0.45, 0.06 + k * 0.1, 0.145 + k * 0.1, "flrtb");
      for (const u of [0.3, wide - 0.36]) {
        s.box(build, DARK, u, u + 0.06, 0, 0.41, 0.09, 0.14, "fklr");
        s.box(build, DARK, u, u + 0.06, 0, 0.41, 0.38, 0.43, "fklr");
      }
      return;
    case "vending":
      for (const k of [0, 1]) {
        const u = 0.03 + k * 1.02;
        s.box(build, ["metal", k ? 0x20518a : 0xb3262e], u, u + 0.98, 0.05, tall, 0.02, deep, "flrt");
        s.sheet(build, SHOW, u + 0.02, u + 0.96, 0.1, tall - 0.04, deep + 0.004, sheet.vending[(k + Math.floor(roll(12) * 2)) % 2]);
      }
      return;
    case "bins":
      // Sorting stations stand everywhere on campus: paper, containers, compost, landfill.
      ([0x2f6fb0, 0xe0a526, 0x3b8a4a, 0x4a4d50] as const).forEach((colour, k) => {
        const u = 0.05 + k * 0.42;
        s.box(build, ["metal", 0xc9cac6], u, u + 0.4, 0, 0.9, 0.02, deep, "flrt", 0.2);
        s.sheet(build, ["plastic", colour], u + 0.03, u + 0.37, 0.62, 0.87, deep + 0.004);
        s.sheet(build, ["plastic", 0x101214], u + 0.09, u + 0.31, 0.68, 0.8, deep + 0.008);
        s.box(build, ["plastic", colour], u, u + 0.4, 0.9, 1.25, 0.02, 0.05, "flrt");
      });
      return;
    case "fountain":
      s.box(build, STEEL, 0.1, 0.6, 0.62, 0.86, 0, deep, "flrtb");
      s.box(build, STEEL, 0.13, 0.57, 0.86, 1.55, 0, 0.1, "flrt");
      s.sheet(build, ["plastic", 0x15191c], 0.2, 0.5, 1.0, 1.32, 0.104);
      return s.sheet(build, SHOW, 0.3, 0.4, 1.42, 1.47, 0.104, sheet.exit);
    case "glass": {
      // A room to study or meet in, behind glass from floor to ceiling. The room itself is painted by the material.
      const [frame, high, random] = [["metal", 0x2f3336] as Surface, 2.45, Math.floor(roll(14) * 255) / 255];
      const door = 0.96;
      const right = roll(15) < 0.5;
      s.box(build, frame, 0, wide, 0, 0.05, 0, deep, "ft");
      s.box(build, frame, 0, wide, high, high + 0.06, 0, deep, "ftb");
      const posts = Array.from({ length: 4 }, (_, k) => (right ? wide - door - 0.06 - (k * (wide - door - 0.06)) / 3 : door + 0.06 + (k * (wide - door - 0.06)) / 3));
      // Green runs across each pane and blue up it: that is how the glass knows where a pane begins and bows.
      const edges = [...posts, right ? wide : 0].sort((a, b) => a - b);
      for (let k = 1; k < edges.length; k++) {
        const [a, b] = [edges[k - 1]!, edges[k]!];
        build.polygon(["glass", 0x9db3b0], [s.at(a, 0.05, 0.03), s.at(b, 0.05, 0.03), s.at(b, high, 0.03), s.at(a, high, 0.03)],
          (p, i) => [i === 1 || i === 2 ? b : a, p[1] - s.y], (p) => (p[1] - s.y > 1 ? 0.1 : 0.35), [0, 1, 1, 0], random);
      }
      for (const u of edges) s.box(build, frame, Math.min(Math.max(u - 0.025, 0), wide - 0.05), Math.min(Math.max(u + 0.025, 0.05), wide), 0.05, high, 0, deep, "flr");
      const at = right ? wide - door - 0.03 : 0.05;
      // The door: rails above and below, a tall handle. Dots at eye height keep people from walking into the glass.
      s.box(build, frame, at, at + door - 0.02, 0.05, 0.14, 0.03, 0.055, "ft");
      s.box(build, frame, at, at + door - 0.02, 2.08, 2.14, 0.03, 0.055, "ftb");
      s.box(build, STEEL, right ? at + 0.08 : at + door - 0.13, right ? at + 0.11 : at + door - 0.1, 0.8, 1.4, 0.06, 0.09, "flr");
      for (let k = 0; k < 16; k++) {
        const u = 0.17 + (k * (wide - 0.3)) / 15;
        s.sheet(build, ["paint", 0xeef0ee], u, u + 0.05, 1.42, 1.47, 0.034);
      }
      return s.sheet(build, PRINT, right ? at - 0.36 : at + door + 0.1, right ? at - 0.14 : at + door + 0.32, 1.56, 1.67, 0.036, pick(sheet.rooms, 16));
    }
    case "clock": {
      const face = (r: number): V3[] => Array.from({ length: 16 }, (_, k) => s.at(0.25 + Math.cos((k * Math.PI) / 8) * r, 2.3 + Math.sin((k * Math.PI) / 8) * r, r > 0.16 ? 0.03 : 0.034));
      build.polygon(["plastic", 0x17191b], face(0.17), (p) => [p[0], p[1]]);
      build.polygon(["paint", 0xf4f3ee], face(0.15), (p) => [p[0], p[1]]);
      // Ten past ten, like every clock in a picture.
      for (const [turn, long, thick] of [[-60, 0.085, 0.009], [60, 0.125, 0.006]] as const) {
        const [c, d] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
        const at = (a: number, b: number) => s.at(0.25 + c * a + d * b, 2.3 + d * a - c * b, 0.038);
        build.polygon(["plastic", 0x17191b], [at(-0.02, thick), at(-0.02, -thick), at(long, -thick), at(long, thick)].reverse(), (p) => [p[0], p[1]]);
      }
      return;
    }
    case "safety":
      // Fire extinguisher in its cabinet, alarm pull and hand sanitizer.
      s.box(build, ["paint", 0xe9e7e0], 0.05, 0.4, 0.9, 1.6, 0, deep, "flrtb");
      s.sheet(build, ["plastic", 0x14181a], 0.09, 0.36, 0.95, 1.55, deep + 0.003);
      s.box(build, ["paint", 0xc02020], 0.16, 0.29, 0.99, 1.38, deep + 0.004, deep + 0.012, "ft");
      s.box(build, ["paint", 0xc02020], 0.52, 0.64, 1.15, 1.29, 0, 0.05, "flrtb");
      s.sheet(build, ["paint", 0xf4f3ee], 0.54, 0.62, 1.2, 1.225, 0.053);
      s.box(build, ["plastic", 0xdfe2e2], 0.74, 0.85, 1.05, 1.32, 0, 0.09, "flrtb");
      return;
    case "radiator":
      s.box(build, ["paint", 0xd8d5cb], 0.05, wide - 0.05, 0.14, tall, 0.03, deep, "flrt");
      for (let k = 0; k < 14; k++) s.sheet(build, ["paint", 0x8f8d86], 0.12 + k * 0.115, 0.16 + k * 0.115, 0.2, tall - 0.06, deep + 0.003);
      return;
    case "ledge":
      // A long shelf at the window with stools: where people wait with a laptop and a coffee.
      s.box(build, ["wood", 0xb98a58], 0, wide, 1.0, 1.045, 0.02, 0.42, "flrtb", 0.05, 0.3);
      for (const u of [0.12, wide - 0.17]) s.box(build, DARK, u, u + 0.05, 0, 1.0, 0.3, 0.35, "fklr");
      for (let k = 0; k < 4; k++) {
        const stool = s.moved(0.35 + k * 0.57, 0, 0.6 + roll(k + 17) * 0.05);
        stool.box(build, ["wood", look.accent], -0.16, 0.16, 0.7, 0.735, -0.16, 0.16, "fklrtb");
        for (const [u, o] of [[-0.14, -0.14], [0.12, -0.14], [-0.14, 0.12], [0.12, 0.12]] as const) stool.box(build, DARK, u, u + 0.02, 0, 0.7, o, o + 0.02, "fklr");
        stool.box(build, DARK, -0.13, 0.13, 0.24, 0.26, 0.12, 0.14, "ft");
      }
      if (roll(18) < 0.7) cup(build, s.moved(0.5 + roll(19), 1.045, 0.24));
      return;
    case "case": {
      s.box(build, OAK, 0, wide, 0, 0.8, 0, deep, "flr");
      s.box(build, ["fabric", 0xd9d2c4], 0.04, wide - 0.04, 0.8, 0.81, 0, deep - 0.02, "t");
      s.sheet(build, ["fabric", 0xcfc6b4], 0.04, wide - 0.04, 0.8, 1.95, 0.01);
      s.box(build, OAK, 0, wide, 1.95, 2.05, 0, deep, "flrtb");
      for (const u of [0, wide / 2 - 0.02, wide - 0.04]) s.box(build, DARK, u, u + 0.04, 0.8, 1.95, deep - 0.04, deep, "fklr");
      for (const [k, shelf] of [0.81, 1.35].entries()) {
        if (k) s.box(build, ["plastic", 0xdfe6e8], 0.06, wide - 0.06, shelf - 0.015, shelf, 0.02, deep - 0.08, "ftb");
        for (let i = 0; i < 6; i++) rock(build, s.moved(0.3 + i * 0.36, shelf, 0.2), 0.07 + roll(i + k * 9) * 0.06, [0x8a6d52, 0x5f6a72, 0xb58a4a, 0x7d5a6e, 0x9fa39a, 0x55684f][Math.floor(roll(i + k * 9 + 50) * 6)]!);
      }
      return;
    }
    case "plant":
      return plant(build, s.moved(wide / 2, 0, 0.27), 1);
    case "stall": {
      const food = pick(sheet.menus, 13);
      s.box(build, ["tile", 0xe6e1d6], 0, wide, 0, 1.0, 0.5, deep, "flr", 0.1);
      s.box(build, ["metal", 0xc3c6c8], -0.04, wide + 0.04, 1.0, 1.05, 0.42, deep + 0.05, "flrtb");
      s.sheet(build, ["tile", 0xf0ede4], 0, wide, 0, 2.3, 0.01);
      s.box(build, DARK, 0, wide, 2.3, 2.42, 0, 0.8, "flrb");
      s.box(build, ["paint", 0x2a2422], 0, wide, 2.42, 3.2, 0, 0.8, "lrt");
      s.sheet(build, SHOW, 0, wide, 2.42, 3.2, 0.8, [food[0], food[1], food[2], food[3]]);
      // Glass guard, till and a warm shelf.
      s.box(build, STEEL, 0.6, 0.95, 1.05, 1.32, 0.5, 0.75, "fklrt");
      s.box(build, ["metal", 0xd8dadb], 1.5, 4.8, 1.05, 1.1, 0.5, 0.85, "flrt");
      for (let k = 0; k < 7; k++) s.box(build, ["plastic", [0xd9843b, 0x7aa04a, 0xe3c25a, 0xa84a32][k % 4]!], 1.6 + k * 0.45, 1.95 + k * 0.45, 1.1, 1.17, 0.54, 0.8, "flrt");
      for (let k = 0; k < 3; k++) s.box(build, ["paint", 0x4a3b30], 0.5 + k * 1.7, 1.9 + k * 1.7, 1.55, 1.6, 0, 0.3, "flrtb");
      return;
    }
    case "shelf": {
      s.box(build, ["wood", 0xc9a273], 0, wide, 0, tall, 0, 0.02, "f");
      for (const u of [0, wide / 2 - 0.015, wide - 0.03]) s.box(build, ["wood", 0xc9a273], u, u + 0.03, 0, tall, 0, 0.3, "flrt");
      books(build, s, wide, tall, 0.02);
      return;
    }
  }
}

/** A paper cup with a lid. */
export function cup(build: Builder, s: Spot): void {
  s.box(build, ["paint", 0xf1ede2], -0.035, 0.035, 0, 0.1, -0.035, 0.035, "fklr");
  s.box(build, ["plastic", 0x2a2422], -0.039, 0.039, 0.1, 0.115, -0.039, 0.039, "fklrt");
}

/** Rows of books, one block per handful, with shelves between. */
export function books(build: Builder, s: Spot, wide: number, tall: number, back: number): void {
  const spines = [0x7a2e2a, 0x2f4a66, 0x39593f, 0xb39152, 0x4a4540, 0x8a8f94, 0x5c3b5e, 0xc9bfa8];
  for (let up = 0.08; up + 0.34 < tall; up += 0.38) {
    s.box(build, ["wood", 0xc9a273], 0, wide, up - 0.02, up, back, back + 0.28, "ft");
    for (let u = 0.05, k = 0; u < wide - 0.1; k++) {
      const w = Math.min(0.045 + chance(s.x + u, s.z, k) * 0.09, wide - 0.05 - u);
      const h = 0.2 + chance(s.x, s.z + u, k + up * 100) * 0.1;
      if (chance(s.x + u, s.z + up, 5) > 0.12) s.box(build, ["fabric", spines[Math.floor(chance(s.x + u * 3, s.z + up * 7, k) * spines.length)]!], u, u + w - 0.006, up, up + h, back + 0.02, back + 0.22, "ft");
      u += w;
    }
  }
}

function rock(build: Builder, s: Spot, r: number, colour: number): void {
  const n = 6;
  const point = (k: number, up: number, f: number): V3 => {
    const a = (k / n) * Math.PI * 2;
    const q = r * f * (0.75 + chance(s.x + (k % n), s.z, 4) * 0.5);
    return s.at(Math.cos(a) * q, up, Math.sin(a) * q);
  };
  for (let k = 0; k < n; k++) {
    build.polygon(["concrete", colour], [point(k, 0, 1), point(k, r * 0.8, 0.8), point(k + 1, r * 0.8, 0.8), point(k + 1, 0, 1)], (p) => [p[0], p[1]]);
    build.polygon(["concrete", colour], [point(k, r * 0.8, 0.8), s.at(0, r * 1.3, 0), point(k + 1, r * 0.8, 0.8)], (p) => [p[0], p[2]]);
  }
}

/** A leafy plant in a tub. */
function plant(build: Builder, s: Spot, size: number): void {
  const n = 8;
  const tub = (k: number, up: number, r: number): V3 => s.at(Math.cos((k / n) * 2 * Math.PI) * r, up, Math.sin((k / n) * 2 * Math.PI) * r);
  const clay: Surface = ["concrete", 0x9c9488];
  for (let k = 0; k < n; k++) build.polygon(clay, [tub(k, 0, 0.2 * size), tub(k, 0.45 * size, 0.26 * size), tub(k + 1, 0.45 * size, 0.26 * size), tub(k + 1, 0, 0.2 * size)], (p) => [p[0] + p[2], p[1]]);
  build.polygon(["fabric", 0x3a2c20], Array.from({ length: n }, (_, k) => tub(-k, 0.42 * size, 0.25 * size)), (p) => [p[0], p[2]]);
  leaves(build, s.moved(0, 0.4 * size), size);
}

/** A few stems with folded leaves, seen from both sides. */
export function leaves(build: Builder, s: Spot, size: number): void {
  for (let k = 0; k < 6; k++) {
    // A stem that leans outwards, with leaves all the way up.
    const roll = (salt: number) => chance(s.x + k, s.z, salt);
    const [turn, high, lean] = [k * 1.05 + roll(1), (0.75 + roll(2) * 0.6) * size, (0.12 + roll(3) * 0.28) * size];
    const stem = (t: number, r = 0, a = 0): V3 => s.at(Math.cos(turn) * (0.07 * size + lean * t * t) + Math.cos(a) * r, high * t, Math.sin(turn) * (0.07 * size + lean * t * t) + Math.sin(a) * r);
    for (const a of [0, 2.1, 4.2]) build.polygon(["wood", 0x6b5a3e], [stem(0, 0.009, a), stem(0.95, 0.005, a), stem(0.95, 0.005, a + 2.1), stem(0, 0.009, a + 2.1)], (p) => [p[0] + p[2], p[1]]);
    for (let i = 0; i < 10; i++) {
      const [out, t] = [i * 2.4 + roll(4) * 6, 0.22 + (i / 9) * 0.76];
      const [long, wide, rise] = [(0.2 + roll(i + 10) * 0.1) * size * (1.15 - t * 0.35), 0.3, 0.75 * t - 0.1 + roll(i + 30) * 0.3];
      const foot = stem(t);
      // `along` the rib from foot to tip, `side` across it. Both halves fold up a little and the tip hangs.
      const at = (along: number, side: number): V3 => {
        const [r, up] = [long * along, long * (along * rise - along * along * 0.55 + Math.abs(side) * 0.4)];
        const [c, d] = [Math.cos(out), Math.sin(out)];
        return [foot[0] + c * r - d * side * long, foot[1] + up, foot[2] + d * r + c * side * long];
      };
      const green: Surface = ["fabric", [0x4f7a3a, 0x3f6b35, 0x628c46, 0x35592f][(i + k) % 4]!];
      for (const side of [-wide, wide]) {
        const half = [at(0, 0), at(0.4, side), at(0.75, side * 0.7), at(1, 0)];
        build.polygon(green, half, (p) => [p[0], p[2]]);
        build.polygon(green, half.toReversed(), (p) => [p[0], p[2]]);
      }
    }
  }
}
