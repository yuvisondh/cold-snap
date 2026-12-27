import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { Wardrobe, type Figure } from "./figures";
import { Library } from "./library";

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
