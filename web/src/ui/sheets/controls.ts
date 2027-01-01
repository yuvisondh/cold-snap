import { h, iconButton } from "../dom";
import { key, over } from "../look/parts";
import { close, type Face } from "../screen";
import { touch } from "../state";

/*
 * One drawing of everything that can be pressed. What each key does stands in player/controls.ts (moving) and in KEYS in
 * screen.ts (the page). controls.test.ts reads both and fails when the drawing leaves one out or shows one too many.
 */

type Cap = NonNullable<Parameters<typeof key>[1]>;
/** The rows of a keyboard as far as they are used, each moved in by as many keys as on a real one. */
const ROWS: [keys: string[], indent: number][] = [[[..."QWERTYUIOP"], 0.5], [[..."ASDFGHJKL"], 0.75], [["Shift", ..."ZXCVBNM", ",", ".", "/"], 0], [["Space"], 2.75]];
/** Four colours for moving. The keys without one open or change something, and say what. */
export const USED: Record<string, [cap: Cap | null, does?: string]> = {
  W: ["gold"], A: ["gold"], S: ["gold"], D: ["gold"], Q: ["ice"], E: ["ice"], Shift: ["arch"], Space: ["spruce"],
  T: [null, "Trains"], P: [null, "Pause"], F: [null, "Full"], C: [null, "Slow"], V: [null, "Camera"], N: [null, "Night"], M: [null, "Map"], "/": [null, "Search"],
};
const MOVES: [does: string, how: string, cap: Cap | "mist"][] = [["Walk", "W A S D ↑ ↓", "gold"], ["Look", "Drag, Q E ← →", "ice"], ["Run", "Shift", "arch"], ["Jump", "Space", "spruce"], ["Go there", "Double-click", "mist"]];
/** The same in words, for a screen reader and where the drawing has no room. */
export const WORDS: [key: string, does: string][] = [
  ["W A S D", "Walk, or use the arrows up and down"], ["Shift", "Run"], ["Space", "Jump"], ["C", "Walk slowly, or jog again"], ["Drag, Q, E", "Look around, or use the arrows left and right"],
  ["Double-click", "Walk to that spot"], ["V", "Change camera"], ["/", "Search"], ["M", "Map"], ["T", "Trains"], ["N", "Night or day"], ["F", "Full screen"], ["P", "Pause"], ["Esc", "Close"],
];
export const THUMBS: [touch: string, does: string][] = [["Left thumb", "Walk"], ["Right thumb", "Look around"], ["Two fingers", "Closer or farther"], ["Tap the ground", "Walk to that spot"], ["Run and Jump", "The two buttons at the right"]];
const list = (rows: [string, string][]) => h("dl", { class: "shortcuts" }, ...rows.flatMap(([what, does]) => [h("dt", {}, what), h("dd", {}, does)]));

const cap = (name: string): HTMLElement => {
  const [colour, does] = USED[name] ?? [];
  const made = key(name, colour ?? undefined);
  if (name.length > 1) made.classList.add(name.toLowerCase());
  if (does) made.classList.add("also"), made.append(h("small", {}, does));
  return made;
};

const board = (): HTMLElement => h("div", {},
  h("div", { class: "keyboard", "aria-hidden": "true" },
    ...ROWS.map(([keys, indent]) => h("div", { style: `--in:${indent}` }, ...keys.map(cap))),
    h("div", { class: "moves" }, ...MOVES.map(([does, how, colour]) => h("p", { style: `--cap:var(--${colour})` }, h("b", { class: "loud" }, does), h("span", {}, how))))),
  h("div", { class: "worded" }, list(WORDS)));

/** On a phone each control is drawn where it really is, over the campus. */
const thumbs = (): HTMLElement => h("div", { class: "hands" },
  h("div", { class: "heading" }, h("h2", { class: "title", tabIndex: -1 }, "Controls"), iconButton("Close", "close", { onclick: close })),
  h("div", { class: "drag", "aria-hidden": "true" }, over("Drag to look"), h("p", {}, "Tap the ground to walk there")),
  ...["Walk", "Run", "Jump"].map((does) => h("div", { class: `spot ${does.toLowerCase()} loud`, "aria-hidden": "true" }, does)),
  h("div", { class: "reader" }, list(THUMBS)));

/** `back` is what comes again when it closes. */
export const controlsFace = (back?: () => Face): Face => (touch()
  ? { name: "controls", full: true, halts: true, body: thumbs(), back }
  : { name: "controls", title: "Controls", side: "middle", halts: true, body: board(), back });
