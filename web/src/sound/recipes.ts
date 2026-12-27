import { seeded } from "../world/random";
import * as air from "./air";
import * as body from "./body";
import { levelled, type Random } from "./dsp";
import * as life from "./life";
import * as machines from "./machines";
import type { Cuts } from "./recorded";
import { GROUNDS, snow, step, type Ground } from "./steps";

interface Recipe {
  loop?: true;
  /** How many different ones to make, 1 if not given. */
  variants?: number;
  make: (random: Random, value: number, run: boolean, cuts: Cuts | undefined, which: number) => Float32Array;
  /** Some of it comes from recorded.bin. */
  recorded?: true;
}

/** Every sound by name. A snow step is asked for as "snow@-12", and a running step ends in "+". */
export const RECIPES: Record<string, Recipe> = {
  wind: { loop: true, make: air.wind }, eaves: { loop: true, make: air.eaves }, leaves: { loop: true, make: air.leaves },
  boughs: { loop: true, make: air.boughs }, litter: { loop: true, make: air.litter }, traffic: { loop: true, make: air.traffic },
  tyres: { loop: true, make: (r) => air.tyres(false, r) }, wettyres: { loop: true, make: (r) => air.tyres(true, r) },
  rain: { loop: true, make: air.rain }, canopy: { loop: true, make: air.canopy }, hood: { loop: true, make: air.hood },
  flakes: { loop: true, make: air.flakes }, vent: { loop: true, make: air.vent }, voices: { loop: true, recorded: true, make: (r, _, _run, cuts) => life.voices(r, cuts) },
  rail: { loop: true, make: machines.rail }, drive: { loop: true, make: machines.drive }, fans: { loop: true, make: machines.fans },
  engine: { loop: true, make: machines.engine },
  drip: { variants: 8, make: air.drip },
  feebee: { variants: 4, make: life.feebee }, dee: { variants: 5, make: life.dee }, sparrow: { variants: 6, make: life.sparrow },
  robin: { variants: 5, make: life.robin }, magpie: { variants: 6, make: life.magpie }, crow: { variants: 4, make: life.crow }, geese: { variants: 3, make: life.geese },
  gong: { make: machines.gong }, chime: { make: machines.chime }, dooropen: { variants: 4, recorded: true, make: (r, _, _run, cuts) => machines.trainDoor(false, r, cuts) },
  doorshut: { variants: 4, recorded: true, make: (r, _, _run, cuts) => machines.trainDoor(true, r, cuts) }, glide: { variants: 3, make: (r) => machines.houseDoor(false, r) },
  glideshut: { variants: 3, make: (r) => machines.houseDoor(true, r) }, air: { variants: 3, make: machines.air },
  breathin: { variants: 6, recorded: true, make: (r, _, _run, cuts, i) => body.breath(false, false, r, cuts?.in[i]) },
  breathout: { variants: 6, recorded: true, make: (r, _, _run, cuts, i) => body.breath(true, false, r, cuts?.out[i]) },
  shiver: { variants: 6, recorded: true, make: (r, _, _run, cuts, i) => body.breath(true, true, r, cuts?.out[i]) },
  heart: { make: body.heart }, tick: { make: body.tick }, finish: { make: body.finish }, echo: { variants: 2, make: body.echo },
  snow: { variants: 7, make: (r, value, run) => snow(value, run, r) },
  ...Object.fromEntries(GROUNDS.map((g: Ground): [string, Recipe] => [g, { variants: 6, make: (r, _, run) => step(g, run, r) }])),
};

/** Makes all variants of a sound, each at the same loudness. The same name always gives the same samples. */
export function cook(name: string, cuts?: Cuts): Float32Array[] {
  const run = name.endsWith("+");
  const [kind, value] = name.replace("+", "").split("@") as [string, string?];
  const { loop = false, variants = 1, make } = RECIPES[kind]!;
  const random = seeded([...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) | 0, 7));
  return Array.from({ length: variants }, (_, i) => levelled(make(random, Number(value ?? 0), run, cuts, i), loop));
}

export const loops = (name: string): boolean => RECIPES[name]?.loop === true;
/** Whether a sound is better with the recordings, so that it is worth waiting for them. */
export const recorded = (name: string): boolean => RECIPES[name]?.recorded === true;
