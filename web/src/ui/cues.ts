import type { Route } from "../contracts";
import type { Icon } from "./dom";
import { letters } from "./search";

/** One instruction as a picture and a word or two. */
export interface Cue { glyph: Icon; words: string; name: string | null; metres: number }

/** What nav's sentences mean at a glance. The first that fits counts. */
const RULES: [RegExp, Icon, string][] = [
  [/^Turn left/, "left", "Left"],
  [/^Turn right/, "right", "Right"],
  [/^Turn around/, "back", "Turn back"],
  [/^Take the stairs (up|down)/, "stairs", "Stairs $1"],
  [/^Take the stairs/, "stairs", "Stairs"],
  [/^Take the elevator up to floor (\w+)/, "arrow", "Floor $1"],
  [/^Take the elevator down to floor (\w+)/, "down", "Floor $1"],
  [/^Take the elevator down to the basement/, "down", "Basement"],
  [/^Take the elevator up (\d+)/, "arrow", "Up $1"],
  [/^Take the elevator down (\d+)/, "down", "Down $1"],
  [/^Take the elevator/, "enter", "Elevator"],
  [/^Take the tunnel/, "tunnel", "Tunnel"],
  [/^Cross the /, "bridge", "Bridge"],
  [/^(?:Go into|Enter) /, "enter", "Enter"],
  [/^(?:Go through|Keep going|Continue)/, "arrow", "Ahead"],
  [/^Walk /, "arrow", "Ahead"],
];
/** The building a sentence leads into or through. */
const INTO = /^(?:Go into|Enter|Go through|Continue into|Keep going through|Take the tunnel to|Cross the indoor bridge to) (.+?)(?: and go through it.*| to .*|, \w+ a steep ramp)?$/;

/** The start of a step. `metres` is how far away that is. */
export function cueOf(route: Route, index: number, metres = 0): Cue {
  const { text, kind } = route.steps[index]!;
  const plain = text.replace(/^Leave .+? and (.)/, (_, first: string) => first.toUpperCase());
  const name = INTO.exec(plain)?.[1] ?? null;
  // Coming out of a building is a change worth saying; which way to walk is drawn on the ground.
  if (kind === "outdoor" && route.steps[index - 1]?.kind === "indoor") return { glyph: "leave", words: "Outside", name, metres };
  const rule = RULES.find(([says]) => says.test(plain));
  if (!rule) return { glyph: "arrow", words: "Ahead", name, metres };
  return { glyph: rule[1], words: rule[2].replace("$1", rule[0].exec(plain)![1] ?? ""), name, metres };
}

/** What comes after this stretch, in a few words: "enter ICT", "tunnel to ENA", "left". */
export const soon = ({ glyph, words, name }: Cue): string =>
  `${words.toLowerCase()}${!name || glyph === "arrow" ? "" : ` ${glyph === "enter" ? "" : "to "}${letters(name)}`}`;
