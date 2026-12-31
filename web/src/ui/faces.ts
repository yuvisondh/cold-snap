import type { Departure, Route } from "../contracts";
import type { Cue } from "./cues";
import { h, icon, iconButton, redraw, type Icon } from "./dom";
import { due, metres, minutes, percent, walk } from "./format";
import { press } from "./look/parts";
import { kindOf, picture } from "./pictures";
import { letters, type Hit, type Spot } from "./search";

/*
 * What the one surface can show. Each face asks for three choices at most, the main one in colour, and says
 * little: faces.test.ts counts both. They only draw; what a button does is passed in.
 */

type Run = () => void;
const main = (label: string, run: Run) => press(label, { onclick: run });
const side = (label: string, run: Run) => press(label, { second: true, onclick: run });
const row = (...parts: (HTMLElement | false | null)[]) => h("div", { class: "actions" }, ...parts);
/** Names of places are read at a glance, so they do not count as words. */
const name = (text: string, tag: "b" | "span" | "h2" = "b") => h(tag, { "data-name": "" }, text);
/** The code of a building, or the station's sign as on the map. */
export const code = (id: string): HTMLElement =>
  id === "STATION" ? h("span", { class: "code red", "data-name": "" }, "C", h("span", { class: "reader" }, "-Train")) : h("span", { class: "code", "data-name": "" }, id);

/* ---- Finding a place ---- */

/** The one field to type in. On the map it is always there, in the campus it comes with the search. */
export function field() {
  const input = h("input", {
    type: "search", id: "where", placeholder: "Where to?", autocomplete: "off", spellcheck: false, enterKeyHint: "go",
    "aria-label": "Where to? A building, a code or a use", "aria-controls": "surface",
  });
  return { row: h("form", { class: "pill", role: "search", onsubmit: (e: Event) => e.preventDefault() }, icon("search"), input), input };
}

/** A departure as one line: which train, where to, how soon. */
const badge = ({ route }: Departure) => h("span", { class: `code${route === "201" ? " red" : ""}`, "data-name": "" }, { "201": "Red", "202": "Blue", "303": "MAX" }[route] ?? route);
const leaving = (d: Departure, now: number): [HTMLElement, HTMLElement, HTMLElement] => [badge(d), name(d.headsign), h("span", { class: "when" }, due(d.at, now))];
export const departure = ({ next, now, open }: { next: Departure; now: number; open: Run }): HTMLElement =>
  h("button", { type: "button", class: "line", onclick: open }, ...leaving(next, now));

/** One name for each place: the one that was typed, when it is known by that and nothing else here is. */
const known = ({ spot, via, room }: Hit, found: Hit[]) =>
  room ? `Room ${room}` : via && !spot.name.includes(via) && found.filter((other) => other.via === via).length === 1 ? via : spot.name;

/** Pictures with a code, a name and the minutes, which are left empty for `showTimes` in guide.ts: it works out the real ways. */
export function hits(found: Hit[], pick: (hit: Hit) => void): HTMLElement {
  if (!found.length) return h("p", { class: "quiet none" }, "Nothing found. Try “food” or a code.");
  return h("div", { class: "places" }, ...found.slice(0, 4).map((hit) => {
    const { spot } = hit;
    return h("button", { type: "button", class: "card", title: spot.name, "data-kind": kindOf(spot), onclick: () => pick(hit) },
      h("img", { src: picture(spot.id), alt: "", decoding: "async" }), code(spot.id), h("b", { class: "title", "data-name": "" }, known(hit, found)), h("span", { class: "fact", "data-to": spot.id }));
  }));
}

/** The walk as a thin line: how much of it is outside, inside and on stairs. */
export const strip = (route: Route): HTMLElement =>
  h("div", { class: "strip", role: "img", "aria-label": `${percent(route.indoorShare)} of the walk is inside` },
    ...route.steps.map((s) => h("i", { class: s.kind, style: `--share:${Math.max(1, s.seconds)}` })));

/** What to know about a way before setting off: what staying warm costs, and what a step-free way cannot promise. */
export const caveats = ({ steps, curbs }: Route, longer = 0): string =>
  [longer > 0 && `${longer} min longer to stay warm.`, steps.some((s) => s.steep) && "Steep part.", curbs && "Curbs not checked."].filter(Boolean).join(" ");
export const caveat = (route: Route, longer = 0): HTMLElement | false => caveats(route, longer) !== "" && h("p", { class: "quiet" }, caveats(route, longer));
/** Where the rooms are is not known yet. */
const DOOR = "The way ends at the building.";
/** A way as it is read out to somebody who does not see it. */
export const told = (name: string, room: string | null, route: Route, longer = 0): string =>
  [room ? `${name}, ${room}.` : `${name}.`, `${minutes(route.seconds)}, ${metres(route.metres)}.`, room && DOOR, caveats(route, longer)].filter(Boolean).join(" ");

/** A place as its picture, with the name and the minutes on it. */
const heading = (spot: Spot, title: string, value: string) => {
  const words = h("h2", { class: "title panel", "data-name": "" }, title);
  return h("div", { class: "heading shot", "data-kind": kindOf(spot) }, h("img", { src: picture(spot.id), alt: "", decoding: "async" }), words, h("span", { class: "figure loud" }, value));
};

export const place = ({ spot, room, seconds, route, longer, trains, now, go, more }: {
  spot: Spot; room: string | null; seconds: number | null; route: Route | null; longer?: number; trains?: Departure[]; now?: number; go: Run | null; more: Run;
}): HTMLElement =>
  h("div", { class: "stack" }, heading(spot, room ? `${spot.id} ${room}` : spot.name, seconds === null ? "" : walk(seconds)), room && h("p", { class: "quiet" }, h("span", { "data-name": "" }, spot.name), h("br"), DOOR), route && strip(route), route && caveat(route, longer),
    trains && h("div", { class: "lines" }, ...trains.map((d) => h("p", { class: "line" }, ...leaving(d, now!)))),
    row(go && main("Go", go), go ? side("More", more) : main("More", more)));

export const problem = ({ text, fix, run }: { text: string; fix: string; run: Run }): HTMLElement =>
  h("div", { class: "stack" }, h("p", { role: "alert" }, text), row(main(fix, run)));

/** One quiet offer on a machine that cannot keep up. */
export const slow = ({ fast, no }: { fast: Run; no: Run }): HTMLElement =>
  h("div", { class: "slow" }, h("p", {}, "Running slowly? Switch to Fast."), side("Switch", fast), iconButton("Not now", "close", { onclick: no }));

/* ---- What the row of controls opens ---- */

const KINDS: [string, string, Icon][] = [["now", "Now", "now"], ["summer", "Summer", "summer"], ["rain", "Rain", "rain"], ["snow", "Snow", "snow"], ["cold", "Cold", "cold"], ["blizzard", "Blizzard", "blizzard"], ["chinook", "Chinook", "chinook"]];
/** The weather as seven pictures. Radio buttons, so the arrow keys go from one to the next. */
export const kinds = ({ chosen, pick }: { chosen: string; pick: (id: string) => void }): HTMLElement =>
  h("fieldset", { class: "kinds" }, h("legend", { class: "reader" }, "Weather"), ...KINDS.map(([id, label, glyph]) =>
    h("label", {}, h("input", { type: "radio", name: "kind", value: id, checked: id === chosen, onchange: () => pick(id) }), icon(glyph), h("span", {}, label))));

/** How loud it is, and silence in one press. */
export function loudness({ level, change }: { level: number; change: (level: number) => void }) {
  let last = level || 0.6;
  const glyph = icon("loud");
  const horn = h("button", { type: "button", class: "round", "aria-label": "Sound off", onclick: () => to(Number(range.value) ? 0 : last) }, glyph);
  const range = h("input", { type: "range", min: "0", max: "1", step: "0.05", "aria-label": "Loudness", oninput: () => to(Number(range.value)) });
  const number = h("output", {});
  const show = (now: number) => {
    if (now) last = now;
    range.value = String(now);
    range.style.setProperty("--share", percent(now));
    range.setAttribute("aria-valuetext", percent(now));
    number.textContent = String(Math.round(now * 100));
    horn.setAttribute("aria-pressed", String(now === 0));
    redraw(glyph, speaker(now));
  };
  const to = (now: number) => { show(now); change(now); };
  const body = h("div", { class: "volume" }, horn, range, number);
  show(level);
  return { body };
}
export const speaker = (level: number): Icon => (level > 0.5 ? "loud" : level > 0 ? "soft" : "mute");

export const paused = ({ on, start, settings }: { on: Run; start: Run | null; settings: Run }): HTMLElement =>
  h("div", { class: "stack" }, h("h2", { class: "title" }, "Paused"), main("Continue", on), start && side("Start page", start), side("Settings", settings));

/* ---- On the way ---- */

const steer = (glyph: Icon) => {
  const arrow = icon(glyph);
  arrow.classList.add("steer");
  return arrow;
};

/** The next turn, door or stair. A tap on it asks what else there is to do. */
export const cue = ({ glyph, words, name: at, metres: far }: Cue, open?: Run): HTMLElement =>
  h(open ? "button" : "div", { class: "cue", ...(open && { type: "button", onclick: open }) },
    steer(glyph), h("span", { class: "says" }, h("b", {}, words), at && name(at, "span")), h("span", { class: "figure" }, far < 3 ? "" : metres(far)));

/** Between turns: which way, how far, and what comes then. */
export const way = ({ metres: far, then, open }: { metres: number; then: string | null; open?: Run }): HTMLElement =>
  h(open ? "button" : "div", { class: "cue way", ...(open && { type: "button", onclick: open }) },
    steer("arrow"), h("span", { class: "says" }, h("b", { class: "figure" }, metres(far)), then && h("span", {}, `then ${then}`)));

/** On the way: what comes next, and under it where it leads, how long that takes and a way to stop. */
export const trip = ({ spot, room, seconds, end }: { spot: Spot; room: string | null; seconds: number; end: Run }, ...above: (HTMLElement | false)[]): HTMLElement =>
  h("div", { class: "trip" }, ...above, h("div", { class: "to" }, h("b", { "data-name": "" }, room ? `${letters(spot.name)} ${room}` : letters(spot.name), h("span", { class: "reader" }, `, ${spot.name}`)), h("span", { class: "time" }, walk(seconds)), iconButton("End", "close", { onclick: end })));

/** What someone who stands still on the way can do. */
export const choices = ({ walking, walk: walkOn, more }: { walking: boolean; walk: Run | null; more: Run }): HTMLElement =>
  row(walkOn && main(walking ? "Stop" : "Walk me", walkOn), side("Steps", more));

/** Before 3D runs, people tap through the way themselves. */
export const byHand = ({ cue: at, first, last, back, next, end }: { cue: Cue; first: boolean; last: boolean; back: Run; next: Run; end: Run }): HTMLElement =>
  h("div", { class: "stack" }, cue(at), row(!first && side("Back", back), !last && main("Next", next), last ? main("Done", end) : side("End", end)));

/** Off the way: the arrow leads back to it, and the small map shows both. */
export const lost = (far: number): HTMLElement =>
  h("div", { class: "cue" }, steer("arrow"), h("span", { class: "says" }, h("b", {}, "Back this way")), h("span", { class: "figure" }, metres(far)));

export const arrived = (spot: Spot, room: string | null): HTMLElement =>
  h("div", { class: "line new" }, code(spot.id), name(room ? `${spot.name}, ${room}` : spot.name), icon("done"));
