import { button, h, icon, iconButton, replace, setText, type Icon } from "./dom";
import { calgary, degrees } from "./format";
import { CampusMap } from "./map/map";
import type { Spot } from "./search";
import { now, saved, state } from "./state";

export type PanelName = "search" | "place" | "directions" | "race" | "result" | "trains" | "passport" | "weather" | "settings";

export interface Panel {
  title: string;
  body: HTMLElement;
  /** Replaces the plain title line, for example with a coloured sign. */
  head?: HTMLElement;
  tone?: "board";
  /** Called about once a second while the panel is open. */
  tick?(now: number): void;
  /** Called when something it shows has changed, such as a new route. */
  refresh?(): void;
}

/** Each panel loads when it is first opened, except those needed at once. */
const makers: Partial<Record<PanelName, () => Panel | Promise<Panel>>> = {};
export function register(name: PanelName, make: () => Panel | Promise<Panel>): void {
  makers[name] = make;
}

export const map = new CampusMap();
const input = h("input", {
  type: "search", id: "where", placeholder: "Where to?", autocomplete: "off", spellcheck: false, enterKeyHint: "go",
  "aria-label": "Where to? Search for a building, a code or a use", "aria-controls": "panel",
});
const clear = iconButton("Clear", "close", { hidden: true, onclick: () => { input.value = ""; input.focus(); input.dispatchEvent(new Event("input")); } });
const searchBar = h("form", { class: "sign search", role: "search", onsubmit: (e: Event) => e.preventDefault() },
  icon("search"), input, h("kbd", { "aria-hidden": "true" }, "/"), clear);

const tab = (name: PanelName, word: string, glyph: Icon, className = "") => {
  const value = h("b", {}, word);
  const element = h("button", { type: "button", class: `tab ${className}`, "aria-expanded": "false", "aria-controls": "panel", onclick: () => (current === name ? close() : void open(name)) },
    icon(glyph), h("span", { class: "word" }, word), value);
  return { element, value };
};
const tabs = {
  race: tab("race", "Race", "flag", "race"),
  trains: tab("trains", "Trains", "train"),
  passport: tab("passport", "Passport", "stamp"),
};
/** Puts live text on a tab, such as the minutes to the next train. Read aloud with the tab's name. */
export function label(name: keyof typeof tabs, text: string, spoken: string): void {
  setText(tabs[name].value, text);
  tabs[name].element.setAttribute("aria-label", spoken);
}

const panel = h("section", { class: "panel", id: "panel", tabIndex: -1, hidden: true, "aria-labelledby": "panel-title" });
const degreesNow = h("span", { class: "digits" }, "…");
const skyNow = h("span", {}, h("small", {}, "Calgary"), h("small", { class: "mute" }, "Loading weather"));
const weatherButton = h("button", { type: "button", class: "now", "aria-controls": "panel", onclick: () => (current === "weather" ? close() : void open("weather")) }, degreesNow, skyNow);

const expand = h("button", { type: "button", class: "expand", title: "Open the map", "aria-label": "Open the map", onclick: () => view("map") });
const toWorld = button("Back to 3D", { class: "go", hidden: true, onclick: () => view("world") }, "world");
const zoom = h("div", { class: "zoom" },
  iconButton("Zoom in", "plus", { onclick: () => map.zoom(1.5) }),
  iconButton("Zoom out", "minus", { onclick: () => map.zoom(1 / 1.5) }),
  iconButton("Show all of campus", "here", { onclick: () => map.home(false) }));

const cards = h("div", { class: "cards" });
const polite = h("div", { class: "reader", role: "status" });
const urgent = h("div", { class: "reader", role: "alert" });
/** Layers that other files fill: the step sign, the race, the loading note. */
export const layers = { hud: h("div"), under: h("div") };

const root = h("div", { id: "ui" },
  layers.under,
  h("div", { class: "map" }, map.canvas, expand, zoom),
  h("div", { class: "column" }, searchBar, h("nav", { class: "tabs", "aria-label": "Race, trains and passport" }, tabs.race.element, tabs.trains.element, tabs.passport.element), panel),
  h("div", { class: "corner" }, weatherButton, h("div", { class: "row" }, toWorld, iconButton("Settings and help", "menu", { onclick: () => (current === "settings" ? close() : void open("settings")) }))),
  h("p", { class: "badge" }, "Unofficial student project"),
  layers.hud, cards, polite, urgent);
map.canvas.tabIndex = 0;
map.canvas.setAttribute("role", "application");
map.canvas.setAttribute("aria-label", "Campus map. Arrow keys move, plus and minus zoom. Use the search to pick a building.");

let current: PanelName | null = null;
let live: Panel | null = null;
let opener: Element | null = null;
export const isOpen = (name?: PanelName): boolean => (name ? current === name : current !== null);

export async function open(name: PanelName): Promise<void> {
  const make = makers[name];
  if (!make) return;
  if (!current) opener = document.activeElement;
  current = name;
  root.dataset.panel = name;
  for (const [key, { element }] of Object.entries(tabs)) element.setAttribute("aria-expanded", String(key === name));
  let next: Panel;
  try {
    next = await make();
  } catch (error) {
    console.error(error);
    next = { title: "That did not load", body: h("div", {}, h("p", {}, "Check your connection, then try again."), button("Try again", { class: "go", onclick: () => void open(name) })) };
  }
  // Something else was opened while this one loaded.
  if (current !== name) return;
  live = next;
  const title = next.head?.querySelector("h2") ?? h("h2", {}, next.title);
  title.id = "panel-title";
  title.tabIndex = -1;
  next.body.classList.add("body");
  if (next.tone) panel.dataset.tone = next.tone;
  else delete panel.dataset.tone;
  replace(panel, next.head ? null : h("div", { class: "top-line" }, title, iconButton("Close", "close", { onclick: () => close() })), next.body);
  if (next.head) next.body.prepend(next.head);
  panel.hidden = false;
  next.tick?.(now());
  // While searching, the keyboard stays in the search field.
  if (name !== "search") title.focus({ preventScroll: true });
  inset();
}

export function close(): void {
  if (!current) return;
  current = null;
  live = null;
  root.dataset.panel = "";
  panel.hidden = true;
  for (const { element } of Object.values(tabs)) element.setAttribute("aria-expanded", "false");
  // Going back to the search field would open the search again.
  const back = opener === input || !opener?.isConnected ? (inWorld() ? null : map.canvas) : (opener as HTMLElement);
  if (document.activeElement === input) input.blur();
  else if (panel.contains(document.activeElement) || document.activeElement === document.body) back?.focus({ preventScroll: true });
  inset();
}

/** Tells the open panel that what it shows has changed. */
export const refresh = (): void => live?.refresh?.();

/** The big map, or 3D with the map in the corner. */
export function view(to: "map" | "world"): void {
  if (to === "world" && !state.world) return;
  root.dataset.view = to;
  map.mini = to === "world";
  map.canvas.tabIndex = to === "world" ? -1 : 0;
  toWorld.hidden = to === "world" || !state.world;
  document.body.dataset.view = to;
  dispatchEvent(new Event("viewchange"));
  if (to === "map") requestAnimationFrame(() => { inset(); showRoute(); map.canvas.focus({ preventScroll: true }); });
}
export const inWorld = (): boolean => root.dataset.view === "world";

export function showRoute(): void {
  if (map.mini) return;
  const points = state.route?.steps.flatMap((s) => s.points) ?? (state.to ? [state.to] : []);
  if (points.length) map.fit(points, saved.reducedMotion);
  else map.home(true);
}

/** Read aloud by screen readers. */
export function say(text: string, now = false): void {
  const box = now ? urgent : polite;
  // The same text twice in a row is only read again when the box was emptied.
  box.textContent = "";
  setTimeout(() => { box.textContent = text; }, 50);
}

/** A short card at the top that leaves on its own. */
export function card(code: string, title: string, text: string, action?: { label: string; run: () => void }, source?: string): void {
  const element = h("div", { class: "card" }, h("span", { class: "code" }, code), h("div", {}, h("h3", {}, title), h("p", { class: "small mute" }, text, source && h("a", { href: source, target: "_blank", rel: "noreferrer" }, " Source"))),
    action ? button(action.label, { class: "plain", onclick: () => { element.remove(); action.run(); } }) : iconButton("Close", "close", { onclick: () => element.remove() }));
  waiting.push(() => {
    cards.append(element);
    say(`${title}. ${text}`);
    // Stays while someone reads or reaches for it.
    const leave = () => (element.matches(":hover, :focus-within") ? setTimeout(leave, 2000) : element.remove());
    setTimeout(leave, 7000);
  });
  nextCard();
}
/** Cards wait their turn: one at a time on a phone, two where there is room. */
const waiting: (() => void)[] = [];
function nextCard(): void {
  if (waiting.length && cards.children.length < (innerWidth < 768 ? 1 : 2)) waiting.shift()!();
}
new MutationObserver(nextCard).observe(cards, { childList: true });

/** Tells the map which part of the screen is free. */
function inset(): void {
  const wide = matchMedia("(min-width: 48em)").matches;
  const box = panel.getBoundingClientRect();
  map.inset = wide
    ? { left: 1.25 * 16 + searchBar.getBoundingClientRect().width, right: 0, top: 0, bottom: 0 }
    : { left: 0, right: panel.hidden ? 0 : 56, top: 60, bottom: panel.hidden ? 90 : innerHeight - box.top };
  map.hidden = wide || panel.hidden ? 0 : map.inset.bottom;
  // The player module's thumb controls make room for a panel on a phone.
  document.body.dataset.covered = String(!wide && !panel.hidden);
  if (current !== "search") showRoute();
}
/** A panel grows when its content arrives, such as a route, and then covers more of the map. */
let tall = 0;
new ResizeObserver(() => {
  const { height } = panel.getBoundingClientRect();
  if (height && Math.abs(height - tall) > 40) inset();
  tall = height;
}).observe(panel);

export function theme(): void {
  const hour = calgary(now()).getUTCHours();
  const month = calgary(now()).getUTCMonth();
  // Rough hours of darkness in Calgary: long in winter, short in summer.
  const summer = 1 - Math.abs(month - 5.5) / 5.5;
  const dark = hour < 8 - summer * 3 || hour >= 17 + summer * 5;
  const night = saved.theme === "auto" ? dark : saved.theme === "night";
  if (map.night !== night || !root.dataset.theme) {
    root.dataset.theme = night ? "night" : "day";
    map.night = night;
    map.draw();
  }
  root.dataset.still = String(saved.reducedMotion);
}

export function showWeather(temperature: number, feelsLike: number, words: string): void {
  setText(degreesNow, degrees(temperature));
  setText(skyNow.firstElementChild!, words);
  setText(skyNow.lastElementChild!, `Feels like ${degrees(feelsLike)}`);
  weatherButton.setAttribute("aria-label", `Weather and time. ${degrees(temperature)}, feels like ${degrees(feelsLike)}, ${words}`);
}

export const query = (): string => input.value;
export function onQuery(run: () => void): void {
  input.addEventListener("input", () => { clear.hidden = !input.value; if (current === "search") run(); else void open("search"); });
}
export function clearQuery(): void {
  input.value = "";
  clear.hidden = true;
}

export function start(pick: (spot: Spot) => void, enter: () => void): void {
  root.dataset.panel = "";
  root.dataset.view = "map";
  theme();
  document.body.append(root);
  map.onPick = pick;
  map.home();
  // Passing through with Tab opens nothing. A click, the / key, an arrow or typing does.
  const look = () => { if (current !== "search") void open("search"); };
  input.addEventListener("click", look);
  input.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") look(); });
  searchBar.addEventListener("submit", enter);
  weatherButton.setAttribute("aria-label", "Weather and time");
  label("race", "Race", "Race");

  addEventListener("keydown", (e) => {
    const typing = (e.target as Element).matches?.("input, textarea, select");
    if (e.key === "Escape" && current) { e.preventDefault(); close(); }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || root.dataset.racing === "true") return;
    const keys: Record<string, () => void> = {
      "/": () => { input.focus(); look(); }, m: () => view(inWorld() ? "map" : "world"), p: () => void open("passport"), r: () => void open("race"), t: () => void open("trains"),
    };
    const run = keys[e.key.toLowerCase()];
    if (run) { e.preventDefault(); run(); }
  });
  const seen = () => root.style.setProperty("--seen", `${visualViewport?.height ?? innerHeight}px`);
  visualViewport?.addEventListener("resize", seen);
  seen();
  addEventListener("resize", inset);
  setInterval(() => { live?.tick?.(now()); theme(); }, 1000);
}

/** Hides everything but the race. */
export function racing(on: boolean): void {
  root.dataset.racing = String(on);
  if (on) close();
}
