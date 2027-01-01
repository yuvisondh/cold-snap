import type { Weather } from "../contracts";
import { h, icon, redraw, setText, type Icon } from "./dom";
import { speaker } from "./faces";
import { degrees } from "./format";
import { words } from "./words";

/*
 * What is always on screen: the row of controls at the top right, the name at the top left, and the keys along the
 * bottom until somebody has walked. They only draw; what a press does is passed in.
 */

export interface Shown {
  /** The panel that is open. */
  open: string;
  map: boolean;
  /** Null until it is known. */
  weather: Weather | null;
  dark: boolean;
  /** 0 to 1. */
  sound: number;
  full: boolean;
}

const CONTROLS = {
  search: ["Search", "search", "/"], map: ["Map", "map", "M"],
  weather: ["Weather", "cloud", ""], light: ["Night", "night", "N"],
  sound: ["Sound", "loud", ""], full: ["Full screen", "full", "F"], pause: ["Pause", "pause", "P"],
} as const;
type Id = keyof typeof CONTROLS;
const GROUPS: Id[][] = [["search", "map"], ["weather", "light"], ["sound", "full", "pause"]];

/** The picture that says most about the weather. */
const picture = (w: Weather): Icon =>
  w.precipitation === "rain" ? "rain" : w.precipitation === "snow" ? (w.windSpeed > 10 ? "blizzard" : "snow") : w.cloudCover > 0.6 ? "cloud" : "summer";

/** `press` gets the click, whose `detail` is 0 when it came from a key. */
export function controls(press: Record<Id, (e: MouseEvent) => void>) {
  const made = {} as Record<Id, { button: HTMLButtonElement; svg: SVGSVGElement }>;
  const figure = h("span", { class: "degrees", "aria-hidden": "true" });
  const make = (id: Id) => {
    const [label, glyph, key] = CONTROLS[id];
    const svg = icon(glyph);
    // On a phone "Full" has to do.
    const word = h("span", { class: "word", "aria-hidden": "true" }, ...(id === "full" ? ["Full", h("span", {}, " screen")] : [label]));
    const button = h("button", { type: "button", class: id, onclick: press[id] }, svg, id === "weather" && figure, word, h("span", { class: "tip", "aria-hidden": "true" }, h("span", {}, label), key && h("kbd", {}, key)));
    made[id] = { button, svg };
    return button;
  };
  const element = h("div", { class: "row", role: "toolbar", "aria-label": "Controls" }, ...GROUPS.map((ids) => h("div", {}, ...ids.map(make))));
  // The space bar jumps. An icon that kept the focus after a click would be pressed again with every jump.
  element.addEventListener("mousedown", (e) => e.preventDefault());
  const say = (id: Id, name: string) => made[id].button.setAttribute("aria-label", name);
  const is = (id: Id, what: "aria-expanded" | "aria-pressed", on: boolean) => made[id].button.setAttribute(what, String(on));
  const mark = (id: Id, on: boolean) => made[id].button.setAttribute("data-now", String(on));
  return {
    element,
    show({ open, map, weather, dark, sound, full }: Shown): void {
      for (const id of ["search", "weather", "sound"] as const) say(id, CONTROLS[id][0]), is(id, "aria-expanded", open === id);
      is("map", "aria-pressed", map), say("map", "Map");
      is("full", "aria-pressed", full), say("full", "Full screen");
      is("pause", "aria-pressed", open === "pause"), say("pause", "Pause");
      // Gold is for the one thing that is open: a panel, and without one the map.
      const now = open in CONTROLS ? open : map ? "map" : "";
      for (const id in made) mark(id as Id, id === now);
      if (weather) {
        say("weather", `Weather, ${degrees(weather.temperature)}, ${words(weather)}`);
        redraw(made.weather.svg, picture(weather));
        setText(figure, degrees(weather.temperature));
      }
      // The word stays, and a mark says that it is so. "Day" at night could be read both ways.
      say("light", dark ? "Night, change to day" : "Change to night");
      made.light.button.setAttribute("data-on", String(dark));
      if (!sound) say("sound", "Sound, off");
      redraw(made.sound.svg, speaker(sound));
    },
  };
}

const KEYS = [["W A S D", "Walk"], ["Shift", "Run"], ["Space", "Jump"], ["M", "Map"], ["P", "Pause"]] as const;
const THUMBS = [["walk", "Walk"], ["look", "Look"], ["tap", "Go there"]] as const;
/** What moves somebody. Shown until they have walked, and again on pause. `all` opens the drawing with every key. */
export const keys = (touch: boolean, all: () => void): HTMLElement =>
  h("div", { class: "hints", role: "group", "aria-label": "How to move" }, ...(touch
    ? THUMBS.map(([glyph, does]) => h("span", {}, icon(glyph), h("span", {}, does)))
    : KEYS.map(([key, does]) => h("span", {}, h("kbd", { "data-name": "" }, key), h("span", {}, does)))),
  h("button", { type: "button", "aria-label": "All controls", onclick: all }, "All"));

/** The name of the place. It leads back to the first page. */
export const plate = (home: () => void): HTMLElement =>
  h("button", { type: "button", class: "plate", "aria-label": "Cold Snap, start page", onclick: home }, h("b", { class: "loud", "data-name": "" }, "Cold Snap"));
