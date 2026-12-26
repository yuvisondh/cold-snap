import { Color } from "three/webgpu";
import { seeded } from "../world/random";
import { chooseColours, LENDS, LIGHT, skinOf, type Figure, type Season } from "./figures";
import { SLOTS, type Library, type Slot } from "./library";

/** The visitor's own body: a student with a backpack, who stays the same person in every season and on every visit. */

const STUDENTS = ["female-adult-01", "female-adult-05", "female-adult-08", "female-adult-12", "male-adult-01", "male-adult-04", "male-adult-09", "male-adult-12", "male-adult-16"];
/** Clear colours for the jacket or shirt, unlike snow, grass and paving. */
const CLEAR = [0xc4392b, 0xd8702a, 0xd9a520, 0x1f62b4, 0x7a3f8c, 0x0f8390];

/** A number that stays the same in this browser. Where nothing may be kept, it lasts for this visit. */
export function visitorSeed(): number {
  const made = 1 + Math.floor(Math.random() * 1e9);
  try {
    const old = Number(localStorage.getItem("cold-snap-visitor"));
    if (old > 0) return old;
    localStorage.setItem("cold-snap-visitor", String(made));
  } catch { /* private browsing */ }
  return made;
}

export function visitorFigure(library: Library, season: Season, seed: number, rain: boolean): Figure {
  const person = STUDENTS[Math.floor(seeded(seed)() * STUDENTS.length)]!;
  const { sex } = library.part("head", person);
  const winter = season === "deep" || season === "cold";
  const jacket = winter ? "parka" : season === "cool" || rain ? "shell" : null;
  const wears = [`pack pack-${sex}`];
  const body = LIGHT[sex].includes(person) ? person : LENDS[sex].at(sex === "f" ? 0 : -1)!; // short sleeves and jeans
  if (!jacket) wears.push(`head ${person}`, `body ${body}`);
  else {
    wears.push(`${rain ? "tucked" : winter ? "toque" : "head"} ${person}`, `jacket ${jacket}-${sex}`, `${rain ? "hooded" : "hood"} ${jacket}-${sex}`);
    wears.push(`legs ${library.parts.find((p) => p.kind === "legs" && p.sex === sex)!.name}`, winter ? `gloves gloves-${sex}` : `hands ${person}`);
    if (winter) wears.push(`boots snow-${sex}`);
  }
  return { sex, person, wears, jacket, bag: true, phone: false, umbrella: false, arms: !jacket && body !== person ? skinOf(library, person) : null, lists: [] };
}

/** The same colours in every season, so that one knows oneself again: a clear jacket or shirt, jeans and a dark backpack. */
export function visitorColours(figure: Figure, seed: number, out: Float32Array, at: number): void {
  chooseColours(figure, seeded(seed), out, at);
  const set = (slot: Slot, hex: number, amount: number) => out.set([...new Color(hex).toArray(), amount], at + SLOTS.indexOf(slot) * 4);
  const clear = CLEAR[Math.floor(seeded(seed + 1)() * CLEAR.length)]!;
  for (const slot of ["jacket", "second", "top"] as const) set(slot, clear, 0.95);
  set("bottom", 0x2b3b5e, figure.jacket ? 0.85 : 0);
  set("bag", 0x26282d, 1);
  set("hat", 0x2b2d33, 1);
  set("hair", 0, 0);
}
