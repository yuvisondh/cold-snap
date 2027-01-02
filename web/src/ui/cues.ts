import type { Route } from "../contracts";
import type { Icon } from "./dom";

/** One instruction as a picture and a word or two. */
export interface Cue { glyph: Icon; words: string; name: string | null; metres: number }

/** What comes next, for the line under the metres. */
export interface Soon { words: string; name: string | null }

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

/** Where a bridge or a tunnel leads that ends at a flight of stairs. nav names only what comes right behind it. */
const behind = ({ steps }: Route, index: number): string =>
  /^(Cross the indoor bridge|Take the tunnel)$/.test(steps[index]!.text) ? steps.slice(index + 1).find(({ text }) => !/^Take the (stairs|elevator)/.test(text))?.text ?? "" : "";

/** The start of a step. `metres` is how far away that is. */
export function cueOf(route: Route, index: number, metres = 0): Cue {
  const { text, kind } = route.steps[index]!;
  const plain = text.replace(/^Leave .+? and (.)/, (_, first: string) => first.toUpperCase());
  const name = INTO.exec(plain)?.[1] ?? INTO.exec(behind(route, index))?.[1] ?? null;
  // Coming out of a building is a change worth saying; which way to walk is drawn on the ground.
  if (kind === "outdoor" && route.steps[index - 1]?.kind === "indoor") return { glyph: "leave", words: "Outside", name, metres };
  const rule = RULES.find(([says]) => says.test(plain));
  if (!rule) return { glyph: "arrow", words: "Ahead", name, metres };
  return { glyph: rule[1], words: rule[2].replace("$1", rule[0].exec(plain)![1] ?? ""), name, metres };
}

/** Letters that "then ..." has room for in one line: 258 px on the card of a laptop, a little more on a phone. */
const FITS = 31;
/** What comes after this stretch: "left", "enter Administration", "bridge to Social Sciences". Where a name is too long, what one does. Null where nothing new comes, or a bridge that nobody can name. */
export function soon(route: Route, index: number): Soon | null {
  const { glyph, words, name } = cueOf(route, index), ahead = words === "Ahead";
  if (ahead && (!name || /^Keep going/.test(route.steps[index]!.text))) return null;
  // "Then floor 8" would not say how one gets there.
  const ride = /^Take the elevator (?:(?:up|down) (to (?:the basement|floor \w+))|((?:up|down) \d+ floors?))/.exec(route.steps[index]!.text);
  const does = ahead ? "" : ride ? `elevator ${ride[1] ?? ride[2]}` : words.toLowerCase();
  const crossing = glyph === "bridge" || glyph === "tunnel";
  if (!name) return crossing ? null : { words: does, name };
  const before = crossing ? `${does} to` : does;
  if (`${before} ${name}`.trim().length <= FITS) return { words: before, name };
  if (crossing) return name.length <= FITS ? { words: "", name } : null;
  return { words: ahead ? "the next building" : "go inside", name: null };
}
