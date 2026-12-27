import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { chooseFigures, OPEN_SHOES, Wardrobe, type Figure } from "./figures";
import { Library } from "./library";
import { LIFT } from "./renderer";

const read = (name: string) => readFileSync(new URL(`../../public/people/${name}`, import.meta.url));
/** The real people without their pictures, which need a browser. */
const library = new (Library as unknown as new (...of: unknown[]) => Library)(JSON.parse(read("people.json").toString()), new Uint8Array(gunzipSync(read("low.bin.gz"))), {}, {});

type Spot = [number, number];
/** Cuts through both legs at this height: the widest gap between two triangles that should meet, and the thinnest leg. In a closed leg the cuts join up to a ring. */
function legsAt(corners: ArrayLike<number>, height: number): { gap: number; thin: number } {
  let gap = 0, thin = Infinity;
  for (const side of [-1, 1]) {
    const ends: Spot[] = [];
    for (let i = 0; i < corners.length; i += 3) {
      if (["jacket", "shoes"].includes(library.slot(corners[i]!))) continue;
      const p = [0, 1, 2].map((k) => library.read(corners[i + k]!).at);
      if ((p[0]![0] + p[1]![0] + p[2]![0]) * side < 0) continue;
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
        const [from, to] = p[a]![1] < p[b]![1] ? [p[a]!, p[b]!] : [p[b]!, p[a]!];
        const t = (height - from[1]) / (to[1] - from[1]);
        if (t >= 0 && t < 1) ends.push([from[0] + (to[0] - from[0]) * t, from[2] + (to[2] - from[2]) * t]);
      }
    }
    // Two ends belong to each triangle, one after the other: its own other end does not count.
    ends.forEach((a, i) => (gap = Math.max(gap, Math.min(...ends.map((b, k) => (k >> 1 === i >> 1 ? Infinity : Math.hypot(a[0] - b[0], a[1] - b[1])))))));
    for (const k of [0, 1] as const) thin = Math.min(thin, Math.max(...ends.map((e) => e[k])) - Math.min(...ends.map((e) => e[k])));
  }
  return { gap, thin };
}

describe("legs between boots and coat", () => {
  const legs = library.parts.filter((p) => p.kind === "legs");
  it.each([["the shapes phones use close by", 1], ["the shapes of people far away", 2]] as const)("have no holes: %s", (_, level) => {
    const holes: string[] = [];
    for (const { name, sex } of legs) for (const style of ["parka", "coat", "puffer", "shell"]) for (const boots of ["snow", "leather"]) {
      const jacket = library.part("jacket", `${style}-${sex}`);
      const figure: Figure = { sex, person: name, jacket: "parka", wears: [`jacket ${style}-${sex}`, `legs ${name}`, `boots ${boots}-${sex}`], bag: false, phone: false, umbrella: false, arms: null, lists: [] };
      const wardrobe = new Wardrobe(library, [figure], false);
      const data = wardrobe.corners.image.data as unknown as Uint32Array;
      const corners = [2 * level, 2 * level + 1].flatMap((list) => { const [start, length] = figure.lists[list] ?? [0, 0]; return [...data.subarray(start, start + length)]; });
      for (let y = 0.3; y < Math.min(jacket.hem! - 0.02, 0.72); y += 0.04) {
        const { gap, thin } = legsAt(corners, y);
        if (gap > 0.0001 || !(thin > 0.05)) holes.push(`${style} ${boots} ${name} at ${y.toFixed(2)}: a gap of ${(gap * 1000).toFixed(1)} mm, ${(thin * 100).toFixed(1)} cm thick`);
      }
    }
    expect(holes.join("\n")).toBe("");
  }, 60_000);
});

type Point = [number, number, number];
/** How far ahead of this spot, seen from the front, the outermost of these triangles lies: 0 when nothing covers it. */
function cover([x, y, z]: Point, wall: Point[][]): number {
  let most = 0;
  for (const [a, b, c] of wall as [Point, Point, Point][]) {
    const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(det) < 1e-9) continue;
    const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det, v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const ahead = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]) - z;
    if (ahead < 0.08) most = Math.max(most, ahead);
  }
  return most;
}

describe("what lies on a jacket", () => {
  const shapes = (kind: string, name: string, level: number) => {
    const out: Point[][] = [];
    library.triangles(library.part(kind, name), level, (...corners) => out.push(corners.map((c) => library.read(c).at)));
    return out;
  };
  it.each([["some metres away", 1], ["far away", 2]] as const)("shows whole: scarves and the straps of packs %s", (_, level) => {
    const sunk: string[] = [];
    for (const { name, sex } of library.parts.filter((p) => p.kind === "jacket")) {
      const wall = shapes("jacket", name, level);
      for (const kind of ["scarf", "pack"]) {
        // The hanging end of a scarf, below its turns, and the straps in front of the chest.
        const front = shapes(kind, `${kind}-${sex}`, level).filter((t) => t.every(([, y, z]) => z > 0 && y < 1.4));
        const deep = front.map((t) => cover([0, 1, 2].map((k) => (t[0]![k]! + t[1]![k]! + t[2]![k]!) / 3) as Point, wall));
        const hidden = deep.filter((d) => d > LIFT[level]!).length / deep.length;
        if (hidden > 0.1) sunk.push(`${kind} on ${name}: ${Math.round(hidden * 100)} % hidden, up to ${Math.round(Math.max(...deep) * 1000)} mm deep`);
      }
    }
    expect(sunk.join("\n")).toBe("");
  });
});

describe("a headscarf", () => {
  const wearer = "female-adult-06";

  it("goes into the collar of a coat, with nothing else around the neck", () => {
    const dressed = (["cool", "cold", "deep"] as const).flatMap((season) => chooseFigures(library, season, 64, 3)).filter((f) => f.person === wearer && f.jacket);
    expect(dressed.length).toBeGreaterThan(2);
    for (const { wears } of dressed) {
      expect(wears).toContain(`wrapped ${wearer}`);
      expect(wears.filter((w) => /^(scarf|gaiter)/.test(w))).toEqual([]);
    }
  });

  it.each([1, 2])("under a coat has no ends over the shoulders, level %i", (level) => {
    /** Half its width from the top of the collar down. */
    const width = (kind: string) => {
      let wide = 0;
      library.triangles(library.part(kind, wearer), level, (...corners) => {
        for (const [x, y] of corners.map((c) => library.read(c).at)) if (y < 1.46) wide = Math.max(wide, Math.abs(x));
      });
      return wide;
    };
    expect(width("head")).toBeGreaterThan(0.18);
    expect(width("wrapped")).toBeLessThan(0.12);
  });
});

describe("shoes in the snow", () => {
  it("cover the whole foot", () => {
    const open = ["cold", "deep"].flatMap((season) => chooseFigures(library, season as "cold" | "deep", 64, 3)).filter((f) => f.wears.some((w) => OPEN_SHOES.includes(w.replace("legs ", ""))) && !f.wears.some((w) => w.startsWith("boots")));
    expect(open.map((f) => f.wears.join(", "))).toEqual([]);
  });
});
