import type { Departure, Route, Weather } from "../contracts";
import type { Challenge, Result } from "../game";
import type { Cue } from "./cues";
import { button, h, icon, iconButton, setText, type Icon } from "./dom";
import { degrees, due, gap, metres, minutes, ordinal, percent, raceTime, walk } from "./format";
import type { Hit, Spot } from "./search";
import { isHot, refuge } from "./words";

/*
 * What the one surface can show. Each face asks for three choices at most, the main one in colour, and says
 * little: faces.test.ts counts both. They only draw; what a button does is passed in.
 */

type Run = () => void;
const main = (label: string, run: Run, glyph?: Icon) => button(label, { class: "main", onclick: run }, glyph);
const side = (label: string, run: Run) => button(label, { class: "side", onclick: run });
const row = (...parts: (HTMLElement | false | null)[]) => h("div", { class: "actions" }, ...parts);
/** Names of places are read at a glance, so they do not count as words. */
const name = (text: string, tag: "b" | "span" | "h2" = "b") => h(tag, { "data-name": "" }, text);
export const shortName = (id: string): string => (id === "STATION" ? "C-Train" : id);
/** The code of a building, or the station's sign as on the map. */
export const code = (id: string): HTMLElement =>
  id === "STATION" ? h("span", { class: "code red", "data-name": "" }, "C", h("span", { class: "reader" }, "-Train")) : h("span", { class: "code", "data-name": "" }, id);
const course = (race: Pick<Challenge, "from" | "to">) =>
  h("span", { class: "course", "data-name": "" }, shortName(race.from.id), icon("arrow"), h("span", { class: "reader" }, "to"), shortName(race.to.id));

/* ---- Finding a place ---- */

export function pill({ menu, campus, race }: { menu: Run; campus: Run; race: Run }) {
  const input = h("input", {
    type: "search", id: "where", placeholder: "Where to?", autocomplete: "off", spellcheck: false, enterKeyHint: "go",
    "aria-label": "Where to? A building, a code or a use", "aria-controls": "surface",
  });
  const more = iconButton("Menu", "menu", { onclick: menu });
  const back = button("Campus", { class: "side", hidden: true, onclick: campus }, "campus");
  const today = button("Race", { class: "side", hidden: true, title: "Today's race", "aria-label": "Today's race", onclick: race }, "flag");
  return {
    row: h("form", { class: "pill", role: "search", onsubmit: (e: Event) => e.preventDefault() }, icon("search"), input, back, today, more),
    input,
    /** While someone types, only the places found matter. On the map there is a way back to the campus. */
    set(face: string, onMap: boolean) {
      more.hidden = face === "search";
      back.hidden = more.hidden || !onMap;
      today.hidden = face !== "arrive" || onMap;
    },
  };
}

/** A departure as one line: which train, where to, how soon. */
const badge = ({ route }: Departure) => h("span", { class: `code${route === "201" ? " red" : ""}`, "data-name": "" }, { "201": "Red", "202": "Blue", "303": "MAX" }[route] ?? route);
const leaving = (d: Departure, now: number): [HTMLElement, HTMLElement, HTMLElement] => [badge(d), name(d.headsign), h("span", { class: "when" }, due(d.at, now))];
export const departure = ({ next, now, open }: { next: Departure; now: number; open: Run }): HTMLElement =>
  h("button", { type: "button", class: "line", onclick: open }, ...leaving(next, now));

const raceLine = (race: Challenge, open: Run) =>
  h("button", { type: "button", class: "line", onclick: open }, icon("flag"), h("span", {}, "Today's race"), course(race));

export const arrive = (keys: boolean): HTMLElement =>
  h("p", { class: "notice" }, keys && h("span", { class: "keys", role: "img", "aria-label": "Walk with W A S D" }, ..."WASD".split("").map((k) => h("kbd", {}, k))), h("span", {}, "Unofficial student project"));

export const openers = ({ race, next, now, openRace, openTrain }: { race: Challenge; next: Departure | null; now: number; openRace: Run; openTrain: Run }): HTMLElement =>
  h("div", { class: "lines" }, raceLine(race, openRace), next && departure({ next, now, open: openTrain }));

/** One name for each place: the one that was typed, when it is known by that and nothing else here is. */
const known = ({ spot, via, room }: Hit, found: Hit[]) =>
  room ? `Room ${room}` : via && !spot.name.includes(via) && found.filter((other) => other.via === via).length === 1 ? via : spot.name;

/** The minutes are left empty for `showTimes` in guide.ts, which works out the real ways. */
export function hits(found: Hit[], pick: (hit: Hit) => void): HTMLElement {
  if (!found.length) return h("p", { class: "quiet none" }, "Nothing found. Try “food” or a code.");
  return h("div", { class: "lines" }, ...found.slice(0, 4).map((hit) =>
    h("button", { type: "button", class: "line", title: hit.spot.name, onclick: () => pick(hit) }, code(hit.spot.id), name(known(hit, found)),
      h("span", { class: "when", "data-to": hit.spot.id }))));
}

/** The walk as a thin line: how much of it is outside, inside and on stairs. */
export const strip = (route: Route): HTMLElement =>
  h("div", { class: "strip", role: "img", "aria-label": `${percent(route.indoorShare)} of the walk is inside` },
    ...route.steps.map((s) => h("i", { class: s.kind, style: `--share:${Math.max(1, s.seconds)}` })));

/** What to know about a way before setting off: what staying warm costs, and what a step-free way cannot promise. */
export const caveats = ({ steps, curbs }: Route, longer = 0): string =>
  [longer > 0 && `${longer} min longer to stay warm.`, steps.some((s) => s.steep) && "Steep part.", curbs && "Curbs not checked."].filter(Boolean).join(" ");
export const caveat = (route: Route, longer = 0): HTMLElement | false => caveats(route, longer) !== "" && h("p", { class: "quiet" }, caveats(route, longer));
/** A way as it is read out to somebody who does not see it. */
export const told = (name: string, route: Route, longer = 0): string => `${name}. ${minutes(route.seconds)}, ${metres(route.metres)}. ${caveats(route, longer)}`.trim();

const heading = (title: string, value: string) => h("div", { class: "heading" }, name(title, "h2"), h("span", { class: "figure" }, value));

export const place = ({ spot, room, seconds, route, longer, trains, now, go, race, more }: {
  spot: Spot; room: string | null; seconds: number | null; route: Route | null; longer?: number; trains?: Departure[]; now?: number; go: Run | null; race: Run | null; more: Run;
}): HTMLElement =>
  h("div", { class: "stack" }, heading(room ? `${spot.id} ${room}` : spot.name, seconds === null ? "" : walk(seconds)), room && h("p", { class: "quiet", "data-name": "" }, spot.name), route && strip(route), route && caveat(route, longer),
    trains && h("div", { class: "lines" }, ...trains.map((d) => h("p", { class: "line" }, ...leaving(d, now!)))),
    row(go && main("Go", go), race && side("Race", race), go ? side("More", more) : main("More", more)));

export const problem = ({ text, fix, run }: { text: string; fix: string; run: Run }): HTMLElement =>
  h("div", { class: "stack" }, h("p", { role: "alert" }, text), row(main(fix, run)));

export const menu = ({ map, passport, settings, keys }: { map: Run; passport: Run; settings: Run; keys: boolean }): HTMLElement =>
  h("div", { class: "stack" }, h("div", { class: "actions" }, side("Map", map), side("Passport", passport), side("Settings", settings)), arrive(keys));

export const plain = (text: string): HTMLElement => h("p", { class: "line new" }, text);

/** Shown for a moment: a place entered for the first time. */
export const stamp = (spot: Spot, open: Run): HTMLElement =>
  h("button", { type: "button", class: "line new", onclick: open }, code(spot.id), name(spot.name), icon("done"));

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

/** Between turns: which way, and how long. */
export const way = ({ seconds, open }: { seconds: number; open: Run }): HTMLElement =>
  h("button", { type: "button", class: "cue way", onclick: open }, steer("arrow"), h("span", { class: "figure" }, walk(seconds)));

export const pause = ({ seconds, spot, hints, walking, walk: walkOn, more, end }: {
  seconds: number; spot: Spot; hints?: HTMLElement | false; walking: boolean; walk: Run | null; more: Run; end: Run;
}): HTMLElement =>
  h("div", { class: "stack" }, h("div", { class: "cue" }, steer("arrow"), h("span", { class: "says" }, name(spot.name)), h("span", { class: "figure" }, walk(seconds))), hints,
    row(walkOn && main(walking ? "Stop" : "Walk me", walkOn), side("Steps", more), side("End", end)));

/** Before 3D runs, people tap through the way themselves. */
export const byHand = ({ cue: at, first, last, back, next, end }: { cue: Cue; first: boolean; last: boolean; back: Run; next: Run; end: Run }): HTMLElement =>
  h("div", { class: "stack" }, cue(at), row(!first && side("Back", back), !last && main("Next", next), last ? main("Done", end) : side("End", end)));

/** Off the way: the arrow leads back to it, and the small map shows both. */
export const lost = (far: number): HTMLElement =>
  h("div", { class: "cue" }, steer("arrow"), h("span", { class: "says" }, h("b", {}, "Back this way")), h("span", { class: "figure" }, metres(far)));

export const arrived = (spot: Spot, room: string | null): HTMLElement =>
  h("div", { class: "line new" }, code(spot.id), name(room ? `${spot.name}, ${room}` : spot.name), icon("done"));

/* ---- Racing ---- */

/** `weather` is what the ranked run is raced in. It shows with a hint until someone has raced. */
export const today = ({ race, ranked, weather, start, practise, board }: {
  race: Challenge; ranked: boolean; weather: Weather | null; start: Run; practise: Run; board: Run;
}): HTMLElement =>
  h("div", { class: "stack" },
    h("div", { class: "heading" }, h("h2", {}, course(race)), h("span", { class: "figure" }, weather && ranked ? `${degrees(weather.feelsLike)}, ${metres(race.metres)}` : metres(race.metres))),
    h("p", { class: "quiet", "data-name": "" }, `${race.from.name} to ${race.to.name}`),
    weather && ranked && h("p", {}, `${refuge(weather)}. One ranked run daily.`),
    row(ranked && main("Race", start), ranked ? side("Practise", practise) : main("Practise", practise), side("Ranks", board)));

export function count(race: Pick<Challenge, "from" | "to">) {
  const number = h("span", { class: "number" }, "3");
  return { body: h("div", { class: "count" }, number, course(race)), set: (text: string) => setText(number, text) };
}

/** Time, and how much the weather has left of someone: green while fresh, then blue with cold or orange with heat. The arrow shows the way to the goal, or up or down when an elevator leads there. */
export function clock(stop: Run) {
  const time = h("b", {}, "0:00.0");
  const ahead = icon("arrow");
  const floors = h("b", { class: "floors" });
  const gapNow = h("span", { class: "gap" });
  const bar = h("i", {});
  const heat = h("div", { class: "heat", role: "meter", "aria-valuemin": 0, "aria-valuemax": 100 }, bar);
  return {
    body: h("div", { class: "clock" }, h("button", { type: "button", title: "Stop the race", "aria-label": "Stop the race", onclick: stop }, h("span", { class: "steer" }, ahead, floors), time, gapNow), heat),
    set(ms: number, turned: number, ride: number | null) {
      setText(time, raceTime(ms));
      ahead.style.rotate = `${ride === null ? turned : ride < 0 ? 180 : 0}deg`;
      setText(floors, ride === null ? "" : String(Math.abs(ride)));
    },
    begin(weather: Weather) {
      heat.dataset.hot = String(isHot(weather));
      heat.setAttribute("aria-label", isHot(weather) ? "Coolness left" : "Warmth left");
      this.warmth(1);
      this.gap(null);
    },
    warmth(share: number) {
      bar.style.setProperty("--warmth", String(share));
      const tens = Math.round(share * 10) * 10;
      heat.setAttribute("aria-valuenow", String(tens));
      heat.setAttribute("aria-valuetext", `${tens}%`);
      heat.dataset.low = String(share < 0.35);
    },
    gap(ms: number | null) {
      setText(gapNow, ms === null ? "" : gap(ms));
      gapNow.dataset.ahead = String((ms ?? 0) <= 0);
    },
  };
}

export const stop = ({ stop: end, stay }: { stop: Run; stay: Run }): HTMLElement => row(main("Keep going", stay), side("Stop", end));

export const finish = ({ time, before, blocks, inside, rank, send, share, again, board }: {
  time: number; before: number | null; blocks: Result["blocks"]; inside: number; rank: number | null; send: Run | null; share: Run; again: Run; board: Run;
}): HTMLElement =>
  h("div", { class: "stack finish" },
    h("div", { class: "heading" }, h("h2", {}, raceTime(time)),
      rank ? h("button", { type: "button", class: "rank", onclick: board }, `${ordinal(rank)} today`)
      : before !== null && h("span", { class: "figure" }, gap(time - before))),
    h("div", { class: "strip", role: "img", "aria-label": `${percent(inside)} of the time was inside` }, ...blocks.map((b) => h("i", { class: b === "🟧" ? "indoor" : "outdoor" }))),
    row(send ? main("Post time", send) : main("Share", share), send && side("Share", share), side("Again", again)));

export function nickname({ value, max, wrong: before = null, send }: { value: string; max: number; wrong?: string | null; send: (name: string) => Promise<string | null> }) {
  const wrong = h("p", { class: "quiet", role: "alert", id: "name-problem" }, before);
  const input = h("input", { class: "field", id: "nickname", maxLength: max, value, autocomplete: "nickname", placeholder: "Nickname", "aria-label": "Nickname on the leaderboard", "aria-describedby": "name-problem" });
  const submit = h("button", { type: "submit", class: "main" }, "Send");
  const body = h("form", { class: "stack", onsubmit: async (e: Event) => {
    e.preventDefault();
    submit.disabled = true;
    const why = await send(input.value);
    submit.disabled = false;
    setText(wrong, why ?? "");
    input.setAttribute("aria-invalid", String(why !== null));
  } }, h("div", { class: "actions" }, input, submit), wrong);
  return { body, input };
}

/** Where a browser has no way of sharing. */
export const keep = ({ copy, save }: { copy: Run; save: Run }): HTMLElement => row(main("Copy text", copy), side("Save picture", save));
