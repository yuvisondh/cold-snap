import type { Departure, Route } from "../contracts";
import type { Cue, Soon } from "./cues";
import { h, icon, iconButton, redraw, type Icon } from "./dom";
import { due, metres, minutes, percent, walk } from "./format";
import { press } from "./look/parts";
import { kindOf, shot } from "./pictures";
import { goalOf, letters, missing, nearTo, roomAt, rooms, type Hit, type Spot } from "./search";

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
const known = ({ spot, via }: Hit, found: Hit[]) =>
  via && !spot.name.includes(via) && found.filter((other) => other.via === via).length === 1 ? via : spot.name;

/** Pictures with a code, a name and the minutes, which are left empty for `showTimes` in guide.ts: it works out the real ways. */
export function hits(found: Hit[], pick: (hit: Hit) => void): HTMLElement {
  if (!found.length) return h("p", { class: "quiet none" }, "Nothing found. Try “food” or a code.");
  const list = h("div", { class: "places" }, ...found.slice(0, 6).map((hit) => {
    const { spot, room } = hit, at = roomAt(spot, room);
    return h("button", { type: "button", class: "card", title: spot.name, "data-kind": kindOf(spot), onclick: () => pick(hit) },
      shot(spot.id), !at && code(spot.id), h("b", { class: "title", "data-name": "" }, ...(at ? [goalOf(spot, room), h("small", {}, [spot.name, floorOf(spot, room)].filter(Boolean).join(", "))] : [known(hit, found)])),
      h("span", { class: "fact", "data-to": goalOf(spot, room) }));
  }));
  const { spot, room } = found[0]!;
  if (!room) return list;
  return h("div", {}, missing(spot, room) && unmapped(room, "quiet none"), list, rooms.known.size > 0 && h("p", { class: "quiet none" }, "Still in development. Some rooms are missing."));
}

/** The same for somebody who listens. */
export function heard(found: Hit[]): string {
  if (!found.length) return "Nothing found";
  const { spot, room } = found[0]!;
  return `${missing(spot, room) ? unknown(room!) : `${found.length} found.`} First: ${roomAt(spot, room) ? goalOf(spot, room) : spot.name}`;
}

/** The walk as a thin line: how much of it is outside, inside and on stairs. */
export const strip = (route: Route): HTMLElement =>
  h("div", { class: "strip", role: "img", "aria-label": `${percent(route.indoorShare)} of the walk is inside` },
    ...route.steps.map((s) => h("i", { class: s.kind, style: `--share:${Math.max(1, s.seconds)}` })));

/** What to know about a way before setting off: what a step-free way cannot promise, with what is most likely to stop somebody first, and what staying warm costs. */
const doubts = ({ steps, curbs, doorstep, ramp, unchecked }: Route, longer: number): string[] =>
  [ramp && "Only a steep ramp avoids stairs.", doorstep && "Step at the door.", unchecked && "Door not checked.", !ramp && steps.some((s) => s.steep) && "Steep part.", curbs && "Curbs not checked.", longer > 0 && `${longer} min longer to stay warm.`].filter((said) => !!said) as string[];
export const caveats = (route: Route, longer = 0): string => doubts(route, longer).join(" ");
const listed = (said: string[]): HTMLElement | false => said.length > 0 && h("p", { class: "quiet doubts" }, ...said.flatMap((one) => [h("span", {}, one), " "]));
export const caveat = (route: Route, longer = 0): HTMLElement | false => listed(doubts(route, longer));
/** A floor by the name it has in its building. */
const storey = (floor: string): string => (floor.startsWith("B") ? "basement" : `floor ${floor}`);
const floorOf = (spot: Spot, room: string | null): string => { const floor = roomAt(spot, room)?.floor; return floor ? storey(floor) : ""; };
const where = (floor?: string): string => (!floor ? "at the building" : floor.startsWith("B") ? "in the basement" : `on ${storey(floor)}`);
/** What to know about a way that does not end at the door of a room. `full` is for the sheet and for whoever listens. */
export function ending(spot: Spot, room: string | null, full = false): string {
  const at = roomAt(spot, room);
  if (!room || (at && at.door !== false)) return "";
  return `${at && full ? "This door is not on the map yet. " : ""}The way ends ${where(at?.floor)}.`;
}
/** A way as it is read out to somebody who does not see it. */
export const told = (spot: Spot, room: string | null, route: Route, longer = 0, sought: string | null = null): string =>
  [`${[spot.name, room, floorOf(spot, room)].filter(Boolean).join(", ")}.`, sought && unknown(sought), `${minutes(route.seconds)}, ${metres(route.metres)}.`, ending(spot, room, true), caveats(route, longer)].filter(Boolean).join(" ");

/** For a room that we do not know. Whether there is one, nobody can tell. */
const UNMAPPED = "is not mapped.";
const unknown = (room: string): string => `Room ${room} ${UNMAPPED}`;
export const unmapped = (room: string, look = "quiet"): HTMLElement => h("p", { class: look }, name(`Room ${room}`, "span"), ` ${UNMAPPED}`);

/** The building of a room, and its floor or where the way ends instead. */
export function lies(spot: Spot, room: string, full = false): HTMLElement {
  const end = ending(spot, room, full);
  return h("p", { class: "quiet" }, name(spot.name, "span"), end ? h("br") : `, ${floorOf(spot, room)}`, end);
}
const wordsIn = (text: string): number => text.match(/\p{L}+/gu)?.length ?? 0;
/** What a card has words for: 12, three of them in the minutes and on its buttons. A steep ramp is always said, and the sheet and the voice say it all. */
const few = (route: Route, longer: number, lying = "", most = 9): string[] => {
  const said = doubts(route, longer);
  return said.filter((_, i) => (route.ramp && !i) || wordsIn([lying, ...said.slice(0, i + 1)].join(" ")) <= most);
};
/** The same on the way, where the turn that comes next and the buttons under it leave five words. */
export const hint = (route: Route, longer = 0): HTMLElement | false => listed(few(route, longer, "", 5));

/** A place as its picture, with the name and the minutes on it. */
const heading = (spot: Spot, title: string, value: string) => {
  const words = h("h2", { class: "title panel", "data-name": "" }, title);
  return h("div", { class: "heading shot", "data-kind": kindOf(spot) }, shot(spot.id), words, h("span", { class: "figure loud" }, value));
};

/** What shows while the way out of a room is looked for. */
export const finding = (): HTMLElement => h("p", { class: "quiet" }, "Finding the way.");

export const place = ({ spot, room, missing: sought, seconds, route, longer, trains, now, go, more }: {
  spot: Spot; room: string | null; missing?: string | null; seconds: number | null; route: Route | null; longer?: number; trains?: Departure[]; now?: number; go: Run | null; more: Run;
}): HTMLElement => {
  const hints = route && listed(few(route, longer ?? 0, sought ? UNMAPPED : ending(spot, room) || floorOf(spot, room))), at = roomAt(spot, room);
  return h("div", { class: "stack" }, heading(spot, at ? goalOf(spot, room) : spot.name, seconds === null ? "" : walk(seconds, nearTo(goalOf(spot, room)))), at && lies(spot, room!), sought && unmapped(sought), seconds === null && finding(), route && strip(route), hints,
    trains && h("div", { class: "lines" }, ...trains.map((d) => h("p", { class: "line" }, ...leaving(d, now!)))),
    row(go && main("Go", go), go ? side("More", more) : main("More", more)));
};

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

/** An arrow that ambient.ts turns to where the way goes. */
const steer = () => {
  const arrow = icon("arrow");
  arrow.classList.add("steer");
  return arrow;
};

/** Shows that more comes when it is pressed. */
const opens = () => {
  const sign = icon("opens");
  sign.classList.add("opens");
  return sign;
};

/** The next turn, door or stair. A tap on it asks what else there is to do. In the campus an arrow leads to stairs and lifts: their picture does not say where they are. */
export const cue = ({ glyph, words, to, name: at, metres: far }: Cue, open?: Run, led = !!open): HTMLElement =>
  h(open ? "button" : "div", { class: "cue", ...(open && { type: "button", onclick: open }) },
    led && /^(stairs|lift)/.test(glyph) && steer(), icon(glyph), h("span", { class: "says" }, h("b", {}, words), to && h("span", {}, to), at && name(at, "span")), h("span", { class: "figure" }, far < 3 ? "" : metres(far)), open && opens());

/** Between turns: which way, how far, and what comes then. */
export const way = ({ metres: far, then, open }: { metres: number; then: Soon | null; open?: Run }): HTMLElement =>
  h(open ? "button" : "div", { class: "cue way", ...(open && { type: "button", onclick: open }) },
    steer(), h("span", { class: "says" }, h("b", { class: "figure" }, metres(far)), then && h("span", {}, ["then", then.words].join(" ").trim(), then.name && " ", then.name && name(then.name, "span"))), open && opens());

/** On the way: what comes next, and under it where it leads, how long that takes and a way to stop. */
export const trip = ({ spot, room, seconds, end }: { spot: Spot; room: string | null; seconds: number; end: Run }, ...above: (HTMLElement | false)[]): HTMLElement =>
  h("div", { class: "trip" }, ...above, h("div", { class: "to" }, h("b", { "data-name": "" }, room ? `${letters(spot.name)} ${room}` : letters(spot.name), h("span", { class: "reader" }, `, ${spot.name}`)), h("span", { class: "time" }, walk(seconds, nearTo(goalOf(spot, room)))), iconButton("End", "close", { onclick: end })));

/** What someone who stands still on the way can do. */
export const choices = ({ walking, walk: walkOn, more }: { walking: boolean; walk: Run | null; more: Run }): HTMLElement =>
  row(walkOn && main(walking ? "Stop" : "Walk me", walkOn), side("Steps", more));

/** Before 3D runs, people tap through the way themselves. */
export const byHand = ({ cue: at, first, last, back, next, end }: { cue: Cue; first: boolean; last: boolean; back: Run; next: Run; end: Run }): HTMLElement =>
  h("div", { class: "stack" }, cue(at), row(!first && side("Back", back), !last && main("Next", next), last ? main("Done", end) : side("End", end)));

/** Off the way: the arrow leads back to it, and the small map shows both. */
export const lost = (far: number): HTMLElement =>
  h("div", { class: "cue" }, steer(), h("span", { class: "says" }, h("b", {}, "Back this way")), h("span", { class: "figure" }, metres(far)));

/** `close` is for what stays until somebody walks on: that they are at the building, but that the map does not have the room. */
export const arrived = (spot: Spot, room: string | null, close: Run, atDoor = false): HTMLElement =>
  roomAt(spot, room) ? h("div", { class: "line new" }, h("span", {}, there(spot, room)), icon("done"))
    : room ? h("div", { class: "slow" }, h("p", {}, atDoor ? "You are at the door of " : "You are at ", name(spot.name), ". ", h("br"), unknown(room)), iconButton("Close", "close", { onclick: close }))
    : h("div", { class: "line new" }, code(spot.id), name(spot.name), icon("done"));
/** That somebody is there, in one sentence. */
export function there(spot: Spot, room: string | null, atDoor = false): string {
  const at = roomAt(spot, room);
  if (!at) return room ? `You are at ${atDoor ? "the door of " : ""}${spot.name}. ${unknown(room)}` : `You have arrived at ${spot.name}`;
  return at.door !== false ? `You are at ${spot.id} ${room}.` : `You are ${where(at.floor)}. Look for ${spot.id} ${room}.`;
}
