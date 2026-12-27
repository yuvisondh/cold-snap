import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { chooseFigures, type Figure, type Season } from "./figures";
import { SLOTS, type Library, type Part, type Slot } from "./library";
import { visitorColours, visitorFigure, visitorSeed } from "./visitor";

const { parts } = JSON.parse(readFileSync(new URL("../../public/people/people.json", import.meta.url), "utf8")) as { parts: Part[] };
const part = (kind: string, name: string) => parts.find((p) => p.kind === kind && p.name === name);
const library = { parts, part, has: (kind: string, name: string) => !!part(kind, name) } as unknown as Library;
const some = (list: { wears: string[] }[], kind: string) => list.filter((f) => f.wears.some((w) => w.startsWith(`${kind} `))).length / list.length;

/** Ten crowds in one list, because 64 people are too few to judge a share by. */
const crowds = (season: Season, rain = false) => Array.from({ length: 10 }, (_, i) => chooseFigures(library, season, 64, i + 1, rain)).flat();

/** Models whose own clothes are a jacket, a vest, a suit, a hoodie or thick wool. */
const WARM = ["business-female-01", "female-adult-05", "female-adult-11", "female-adult-12", "male-adult-04", "male-adult-05", "male-adult-07", "male-adult-12"];
/** Models with a T-shirt, a tank top, short sleeves or bare knees. */
const BARE = ["female-adult-01", "female-adult-03", "female-adult-08", "female-adult-15", "male-adult-01", "male-adult-09", "male-adult-16"];

describe("clothes for the weather", () => {
  it.each([
    // Season, then from and to: winter coats, any outer layer at all, hats and raised hoods, bare arms or knees.
    ["warm", [0, 0], [0, 0.1], [0, 0], [0.6, 1]],
    ["cool", [0.1, 0.4], [0.8, 1], [0, 0.15], [0, 0]],
    ["cold", [0.6, 1], [1, 1], [0.4, 0.8], [0, 0]],
    ["deep", [1, 1], [1, 1], [0.8, 1], [0, 0]], // most of the others have a scarf or cap of their own
  ] as const)("%s: as many coats, hats and bare arms as the season asks for", (season, coats, outer, hats, bare) => {
    const all = crowds(season);
    const share = (test: (f: Figure) => boolean) => all.filter(test).length / all.length;
    const own = (f: Figure) => f.wears.find((w) => w.startsWith("body "))?.slice(5) ?? "";
    const within = (what: string, value: number, [from, to]: readonly [number, number]) => {
      expect(value, what).toBeGreaterThanOrEqual(from);
      expect(value, what).toBeLessThanOrEqual(to);
    };
    within("coats", share((f) => ["parka", "puffer", "coat"].includes(f.jacket ?? "")), coats);
    within("outer layers", share((f) => !!f.jacket || WARM.includes(own(f))), outer);
    // This man models a knitted cap.
    within("hats", share((f) => f.person === "delivery-male-01" || f.wears.some((w) => /^(toque|pompom|hooded) /.test(w))), hats);
    within("bare", share((f) => BARE.includes(own(f))), bare);
  });

  it("are light in summer: no hats, winter coats, scarves or gloves", () => {
    const warm = crowds("warm");
    for (const kind of ["toque", "pompom", "scarf", "gaiter", "gloves", "boots", "hooded", "umbrella"]) expect(some(warm, kind), kind).toBe(0);
    for (const f of warm) expect(f.jacket === null || f.jacket === "shell").toBe(true);
    expect(some(warm, "jacket")).toBeLessThan(0.06);
  });

  it.each(["cool", "warm"] as const)("in the rain of a %s day people put up hoods and umbrellas, and change nothing else", (season) => {
    const dry = crowds(season), wet = crowds(season, true);
    expect(some(wet, "umbrella")).toBeGreaterThan(0.25);
    expect(some(wet, "umbrella")).toBeLessThan(0.6);
    if (season === "cool") expect(some(wet, "hooded")).toBeGreaterThan(0.15);
    expect(some(dry, "umbrella") + (season === "cool" ? some(dry, "hooded") : 0)).toBe(0);
    const plain = (wears: string[]) => wears.filter((w) => !/^(umbrella|phone)/.test(w)).map((w) => w.replace(/^tucked/, "head").replace(/^hooded/, "hood"));
    wet.forEach((f, i) => {
      expect(plain(f.wears)).toEqual(plain(dry[i]!.wears));
      expect(f.umbrella && f.wears.some((w) => w.startsWith("hooded"))).toBe(false);
      for (const w of f.wears) {
        const [kind, name] = w.split(" ") as [string, string];
        expect(library.has(kind === "tucked" ? "toque" : kind, name), w).toBe(true);
      }
    });
  });

  it("long robes and dresses are there, but rare", () => {
    for (const person of ["male-adult-15", "female-adult-06"]) for (const count of [32, 64])
      expect(chooseFigures(library, "warm", count, 1).filter((f) => f.person === person && !f.jacket).length, person).toBe(1);
  });

  it("no pack goes over the loose ends of a headscarf, which would come through its straps", () => {
    for (const season of ["cool", "warm"] as const) for (let seed = 1; seed < 40; seed++) for (const f of [...chooseFigures(library, season, 64, seed), visitorFigure(library, season, seed, false)])
      if (f.wears.some((w) => w.startsWith("head ") && library.has("wrapped", w.slice(5)))) expect(f.bag, f.wears.join()).toBe(false);
  });
});

describe("the visitor's own figure", () => {
  const seasons = ["deep", "cold", "cool", "warm"] as const;

  it("is one student with a backpack, dressed for the season and the rain", () => {
    for (let seed = 1; seed < 40; seed++) for (const season of seasons) for (const rain of [false, true]) {
      const f = visitorFigure(library, season, seed, rain);
      expect(f.person).toBe(visitorFigure(library, "warm", seed, false).person);
      expect([f.bag, f.phone, f.umbrella]).toEqual([true, false, false]);
      expect(f.jacket).toBe(season === "warm" && !rain ? null : season === "warm" || season === "cool" ? "shell" : "parka");
      expect(f.wears.some((w) => w.startsWith("hooded")), `${season} ${rain}`).toBe(rain);
      expect(f.wears.some((w) => w.startsWith("toque"))).toBe(f.jacket === "parka" && !rain);
      for (const w of f.wears) {
        const [kind, name] = w.split(" ") as [string, string];
        expect(library.has(kind === "tucked" ? "toque" : kind, name), w).toBe(true);
      }
    }
    expect(new Set(Array.from({ length: 60 }, (_, i) => visitorFigure(library, "warm", i + 1, false).person)).size).toBeGreaterThan(4);
  });

  it("wears the same clear colour in every season", () => {
    const colour = (season: Season, seed: number, slot: Slot) => {
      const out = new Float32Array(SLOTS.length * 4);
      visitorColours(visitorFigure(library, season, seed, false), seed, out, 0);
      return [...out.subarray(SLOTS.indexOf(slot) * 4, SLOTS.indexOf(slot) * 4 + 3)];
    };
    for (let seed = 1; seed < 20; seed++) for (const season of seasons) {
      const [r, g, b] = colour(season, seed, season === "warm" ? "top" : "jacket") as [number, number, number];
      expect([r, g, b]).toEqual(colour("cold", seed, "jacket"));
      // Unlike snow and paving, which are grey, and unlike grass, which is greenest.
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeGreaterThan(0.15);
      expect(g).toBeLessThan(Math.max(r, b));
    }
  });

  it("stays the same person over reloads, and works where nothing can be kept", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
    const first = visitorSeed();
    expect(first).toBeGreaterThan(0);
    expect(visitorSeed()).toBe(first);
    expect(data.size).toBe(1);
    data.set([...data.keys()][0]!, "nonsense");
    expect(visitorSeed()).toBeGreaterThan(0);
    vi.stubGlobal("localStorage", { getItem() { throw new Error("denied"); }, setItem() { throw new Error("full"); } });
    expect(visitorSeed()).toBeGreaterThan(0);
    vi.stubGlobal("localStorage", undefined);
    expect(visitorSeed()).toBeGreaterThan(0);
    vi.unstubAllGlobals();
  });
});
