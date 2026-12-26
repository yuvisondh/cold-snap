import { Color, DataTexture, RedIntegerFormat, UnsignedIntType } from "three/webgpu";
import { SLOTS, type Library, type Part, type Sex, type Slot } from "./library";

/** Who wears what: puts heads, clothes and gear together into whole people, and picks their colours. */

export type Season = "deep" | "cold" | "cool" | "warm";

/** How people dress for a wind chill in degrees Celsius. */
export function seasonFor(feelsLike: number): Season {
  return feelsLike < -16 ? "deep" : feelsLike < 1 ? "cold" : feelsLike < 14 ? "cool" : "warm";
}

export interface Figure {
  sex: Sex;
  /** Whose head it is. */
  person: string;
  /** Kind and name of every part, such as "jacket parka-f". */
  wears: string[];
  jacket: string | null;
  bag: boolean;
  phone: boolean;
  /** Start and length of the corner lists: near skin, near cloth, mid skin, mid cloth, far. */
  lists: [number, number][];
}

type Random = () => number;
const pick = <T>(random: Random, list: readonly T[]): T => list[Math.floor(random() * list.length)]!;

/** Chances per season. */
const RULES: Record<Season, { jackets: [string, number][]; bare: number; hood: number; hat: number; neck: number; gloves: number; snowBoots: number }> = {
  deep: { jackets: [["parka", 0.5], ["puffer", 0.32], ["coat", 0.18]], bare: 0, hood: 0.34, hat: 0.95, neck: 0.75, gloves: 0.95, snowBoots: 0.5 },
  cold: { jackets: [["puffer", 0.36], ["parka", 0.32], ["shell", 0.16], ["coat", 0.16]], bare: 0, hood: 0.07, hat: 0.55, neck: 0.4, gloves: 0.6, snowBoots: 0.28 },
  cool: { jackets: [["shell", 0.6], ["coat", 0.2], ["puffer", 0.2]], bare: 0.45, hood: 0, hat: 0.08, neck: 0.12, gloves: 0.04, snowBoots: 0 },
  warm: { jackets: [["shell", 1]], bare: 0.97, hood: 0, hat: 0, neck: 0, gloves: 0, snowBoots: 0 },
};

function weighted(random: Random, list: [string, number][]): string {
  let left = random() * list.reduce((s, [, w]) => s + w, 0);
  for (const [name, w] of list) if ((left -= w) <= 0) return name;
  return list[0]![0];
}

/** Chooses `count` people. Heads come up in turn, so everybody is seen before anybody returns in other clothes. */
export function chooseFigures(library: Library, season: Season, count: number, random: Random): Figure[] {
  const heads = library.parts.filter((p) => p.kind === "head").sort(() => random() - 0.5);
  const women = heads.filter((h) => h.sex === "f"), men = heads.filter((h) => h.sex === "m");
  const rules = RULES[season];
  const seen = new Set<string>();
  const out: Figure[] = [];
  for (let i = 0, tries = 0; out.length < count && tries < count * 40; tries++) {
    const list = out.length % 2 ? women : men;
    const head = list[Math.floor(i / 2) % list.length]!;
    const { sex, name: person } = head;
    const wears: string[] = [];
    const bare = random() < rules.bare;
    const jacket = bare ? null : weighted(random, rules.jackets);
    const bag = random() < 0.48;
    if (bare) wears.push(`head ${person}`, `body ${person}`);
    else {
      const canHat = library.has("toque", person);
      const hooded = canHat && (jacket === "parka" || jacket === "puffer") && random() < rules.hood;
      const hat = !hooded && canHat && random() < rules.hat;
      // Under a raised hood goes the head made for a hat, whose hair is pressed flat, without the hat.
      wears.push(`${hooded ? "tucked" : hat ? pick(random, ["toque", "toque", "pompom"]) : "head"} ${person}`);
      wears.push(`jacket ${jacket}-${sex}`);
      if (hooded) wears.push(`hooded ${jacket}-${sex}`);
      else if (jacket !== "coat") wears.push(`hood ${jacket}-${sex}`);
      if (random() < rules.neck) wears.push(random() < 0.55 || jacket === "coat" ? `scarf scarf-${sex}` : `gaiter gaiter-${sex}`);
      const legs = library.parts.filter((p) => p.kind === "legs" && p.sex === sex);
      wears.push(`legs ${pick(random, legs).name}`);
      wears.push(random() < rules.gloves ? `gloves gloves-${sex}` : `hands ${person}`);
      if (random() < rules.snowBoots) wears.push(`boots snow-${sex}`);
      else if (season !== "cool" && random() < 0.35) wears.push(`boots leather-${sex}`);
    }
    if (bag) wears.push(`pack pack-${sex}`);
    const phone = !wears.some((w) => w.startsWith("gloves")) && random() < 0.35;
    if (phone) wears.push(`phone phone-${sex}`);
    const key = wears.join();
    if (seen.has(key)) continue;
    seen.add(key);
    i = out.length + 1;
    out.push({ sex, person, wears, jacket, bag, phone, lists: [] });
  }
  return out;
}

const WIDE = 2048;

/** Corner lists of all people in one texture, so one draw can show many different people. */
export class Wardrobe {
  readonly corners: DataTexture;
  private readonly data: Uint32Array;
  private used = 0;

  constructor(private readonly library: Library, readonly figures: Figure[], laptop: boolean) {
    const rows = laptop ? 1100 : 560;
    this.data = new Uint32Array(WIDE * rows);
    this.corners = new DataTexture(this.data, WIDE, rows, RedIntegerFormat, UnsignedIntType);
    this.compose(1);
    this.compose(2);
  }

  static readonly wide = WIDE;

  /** Adds the lists for one level to every person. Level 0 needs the library's close-up triangles. */
  compose(level: 0 | 1 | 2): void {
    for (const figure of this.figures) {
      const parts = figure.wears.map((w) => {
        const [kind, name] = w.split(" ") as [string, string];
        return this.library.part(kind === "tucked" ? "toque" : kind, name);
      });
      const [skin, cloth] = this.triangles(parts, level, figure.wears.some((w) => w.startsWith("tucked")));
      if (level === 2) figure.lists[4] = this.put([...skin, ...cloth]);
      else {
        figure.lists[level * 2] = this.put(skin);
        figure.lists[level * 2 + 1] = this.put(cloth);
      }
    }
    this.corners.needsUpdate = true;
  }

  /** The points of a figure's far shape, three for each triangle. */
  outline(figure: Figure): Uint32Array {
    const [start, length] = figure.lists[4]!;
    return this.data.slice(start, start + length);
  }

  private put(list: number[]): [number, number] {
    if (this.used + list.length > this.data.length) throw new Error("The people do not fit their texture");
    this.data.set(list, this.used);
    this.used += list.length;
    return [this.used - list.length, list.length];
  }

  /** Leaves out what clothes hide, so trousers never poke through a coat or shoes through a boot. */
  private triangles(parts: Part[], level: number, hatless: boolean): [number[], number[]] {
    const { library } = this;
    const hem = parts.find((p) => p.kind === "jacket")?.hem ?? Infinity;
    const boots = parts.find((p) => p.kind === "boots");
    let shaft = 0;
    if (boots?.style === "snow") library.triangles(boots, 1, (a) => (shaft = Math.max(shaft, library.height(a) - 0.045)));
    const skin: number[] = [], cloth: number[] = [];
    for (const part of parts) {
      const legs = part.kind === "legs";
      library.triangles(part, level, (a, b, c) => {
        const slot = library.slot(a);
        if (hatless && slot === "hat") return;
        if (legs) {
          const y = (library.height(a) + library.height(b) + library.height(c)) / 3;
          if (y > hem + 0.05 || y < shaft || (boots && slot === "shoes")) return;
        }
        (slot === "skin" || slot === "hair" ? skin : cloth).push(a, b, c);
      });
    }
    return [skin, cloth];
  }
}

// --- Colours. Amount says how much of the new colour replaces the picture's own. ---

const linear = (hex: number): [number, number, number] => new Color(hex).toArray() as [number, number, number];
const COATS = [
  0x26272b, 0x26272b, 0x2e2f34, 0x243049, 0x243049, 0x2b3b5e, 0x44474c, 0x474d3f, 0x565743, 0x5b2027, 0x2c4a3c, 0x7d8085, 0xa08a6c, 0x6b4a35, 0x8c2f2c, 0x1f5f6b, 0xb9853a, 0xb7b2a6,
].map(linear);
const WOOL = [0x26272a, 0x36383d, 0x606266, 0x9a7b55, 0x3a2f2a, 0x1f2a3c, 0x6d6257].map(linear);
const KNITS = [0x28282c, 0x28282c, 0x3a3d42, 0x7c7d80, 0x6e1f26, 0x1f2c47, 0x8f8676, 0x2f5140, 0xb8862f, 0xa8432f, 0x5b4a6b, 0x2d6a74].map(linear);
const TOPS = [0xd8d5cd, 0x202226, 0x5a5d61, 0x2b3a57, 0x74323a, 0x3f5a48, 0x9a8f7c, 0x86a0b5, 0xb56a4a, 0xc7b26a, 0x6f5a7a, 0x2f6d78].map(linear);
const TROUSERS = [0x26272b, 0x26272b, 0x2a3447, 0x3c4a63, 0x4a4a48, 0x6a5d4a, 0x353a30].map(linear);
const BAGS = [0x232427, 0x232427, 0x303236, 0x2a3348, 0x3f4a3c, 0x5a2a2c, 0x5c5f63, 0x8a6f4e].map(linear);
const GLOVES = [0x202124, 0x202124, 0x2b2c30, 0x4a3a30, 0x5b5f66, 0x7a2a2a].map(linear);
const BOOTS = [0x1a1816, 0x2b211b, 0x4d3626, 0x6e5138, 0x3a3b3d].map(linear);
const HAIR = [0x120e0c, 0x1d1511, 0x2f2018, 0x4a3122, 0x5d3a26].map(linear);

/** Red, green, blue and amount for each slot, in the order of SLOTS. `cold` people wear darker, plainer things. */
export function chooseColours(figure: Figure, random: Random, out: Float32Array, at: number): void {
  const set = (slot: Slot, rgb: [number, number, number], amount: number) => {
    const shade = 0.88 + random() * 0.24;
    out.set([rgb[0] * shade, rgb[1] * shade, rgb[2] * shade, amount], at + SLOTS.indexOf(slot) * 4);
  };
  const none: [number, number, number] = [0, 0, 0];
  set("skin", none, 0);
  set("own", none, 0);
  const jacket = pick(random, figure.jacket === "coat" ? WOOL : COATS);
  const knit = pick(random, KNITS);
  set("jacket", jacket, 1);
  set("second", random() < 0.5 ? pick(random, COATS) : jacket, 1);
  set("hat", knit, 1);
  set("scarf", random() < 0.4 ? knit : pick(random, KNITS), 1);
  set("glove", pick(random, GLOVES), 1);
  set("bag", pick(random, BAGS), 1);
  set("top", pick(random, TOPS), random() < 0.65 ? 0.85 : 0);
  set("bottom", pick(random, TROUSERS), random() < 0.6 ? 0.75 : 0);
  set("shoes", pick(random, BOOTS), figure.wears.some((w) => w.startsWith("boots")) ? 1 : random() < 0.4 ? 0.6 : 0);
  set("hair", pick(random, HAIR), random() < 0.45 ? 0.7 : 0);
}
