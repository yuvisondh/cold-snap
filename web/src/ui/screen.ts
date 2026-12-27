import { h, iconButton, replace, room } from "./dom";
import * as faces from "./faces";
import { calgary } from "./format";
import { CampusMap } from "./map/map";
import type { Spot } from "./search";
import { now, saved, state, touch } from "./state";

/*
 * One surface at the top of the screen, like the screen in a car. It shows one thing at a time: what a person
 * opened, or else what the moment calls for (ambient.ts), or else nothing but the campus.
 */
export interface Face {
  /** Names it for styles and checks. */
  name: string;
  body: HTMLElement;
  /** A longer panel, with a heading and a way to close it. */
  title?: string;
  /** Keeps the search field above it. */
  pill?: boolean;
  /** Has room for the small map. */
  map?: boolean;
  focus?: HTMLElement;
  /** Called about once a second while it shows. */
  tick?(now: number): void;
  /** Called when something it shows has changed, such as a new route. */
  refresh?(): void;
  /** Called when it is closed, not when something else takes its place. */
  closed?(): void;
}

export const map = new CampusMap();
map.canvas.tabIndex = 0;
map.canvas.setAttribute("role", "application");
map.canvas.setAttribute("aria-label", "Campus map. Arrow keys move, plus and minus zoom. Use the search to pick a building.");

const pill = faces.pill({
  menu: () => open({ name: "menu", body: faces.menu({ keys: !!state.world && !touch(), map: () => { close(); view("map"); }, passport: () => void sheet("passport"), settings: () => void sheet("settings") }) }),
  campus: () => view("world"),
  race: () => keys.r?.(),
});
let keys: Record<string, () => void> = {};
const slot = h("div", { class: "face" });
const surface = h("section", { id: "surface", "aria-label": "Cold Snap" }, pill.row, slot);
const mapBox = h("div", { class: "map" }, map.canvas);
const polite = h("div", { class: "reader", role: "status" });
const urgent = h("div", { class: "reader", role: "alert" });
/** What lies between the campus and the surface: frost and breath. */
export const under = h("div", {});
const root = h("div", { id: "ui" }, mapBox, under, surface, polite, urgent);

/** What a person opened. It goes before anything the moment brings. */
let held: Face | null = null;
let passing: Face | null = null;
let passingKey = "";
let shown: Face | null | undefined;
let leaving = 0;

/** During a race the keys that open things rest. */
let locked = false;
export const lock = (on: boolean): void => { locked = on; };
export const opened = (): Face | null => held;
export const query = (): string => pill.input.value;

export function open(face: Face): void {
  held = face;
  if (face.name !== "search") pill.input.value = "";
  draw();
  if (face.name === "search") return;
  // Looked for when it is time, because a face may be drawn again until then.
  const first = () => face.focus ?? slot.querySelector<HTMLElement>("h2[tabindex], button, input");
  const focus = () => { if (held === face) first()?.focus({ preventScroll: true }); };
  // A phone only brings up its keyboard at once. Anything else waits until this frame is done, because focus needs the page laid out.
  if (first()?.matches("input")) focus();
  else setTimeout(focus);
}

export function close(): void {
  if (!held) return;
  const { closed } = held;
  held = null;
  pill.input.value = "";
  if (surface.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  draw();
  closed?.();
}

/** Shows what the moment calls for. Nothing happens while the key stays the same. */
export function bring(key: string, make?: () => Face): void {
  if (key === passingKey) return;
  passingKey = key;
  passing = make?.() ?? null;
  if (!held) draw();
}

const SHEETS = {
  place: (spot?: Spot) => import("./sheets/place").then((m) => m.placeSheet(spot ?? state.to!)),
  board: () => import("./sheets/board").then((m) => m.boardSheet()),
  trains: () => import("./sheets/trains").then((m) => m.trainsSheet()),
  passport: () => import("./sheets/passport").then((m) => m.passportSheet()),
  settings: () => import("./sheets/settings").then((m) => m.settingsSheet()),
};
let asked = 0;
/** Opens one of the longer panels, which load when they are first needed. */
export async function sheet(name: keyof typeof SHEETS, spot?: Spot): Promise<void> {
  const id = ++asked;
  const before = held;
  try {
    const face = await SHEETS[name](spot);
    if (id === asked && held === before) open(face);
  } catch (error) {
    console.error(error);
    trouble("That did not load.", "Try again", () => void sheet(name, spot));
  }
}

/** Says what went wrong, with the one thing that helps. */
export const trouble = (text: string, fix: string, run: () => void): void =>
  open({ name: "problem", body: faces.problem({ text, fix, run: () => { close(); run(); } }) });

function draw(): void {
  const face = held ?? passing;
  if (face === shown) return;
  clearTimeout(leaving);
  const still = saved.reducedMotion;
  if (!face) {
    // Leaves as it is, and only then turns back into the search field that keyboards and screen readers can reach.
    root.dataset.away = "true";
    shown = null;
    leaving = window.setTimeout(() => fill(null), still ? 0 : 240);
    return;
  }
  const isNew = root.dataset.away === "true" || shown === undefined;
  shown = face;
  root.dataset.away = "false";
  if (isNew) fill(face);
  else {
    fades = !still;
    reshape(() => fill(face));
  }
  face.tick?.(now());
}

/*
 * Sizes are read when the window or the surface has changed, and then kept. Asking for one between two changes makes
 * the browser lay out the whole page in the middle of a frame.
 */
interface Size { width: number; height: number }
/** Distance of the surface from the top of the window. Null until it is measured. */
let top: number | null = null;
let size: Size = { width: 0, height: 0 };
/** While the surface grows: the size it comes from, and its movement. */
let from: Size | null = null;
let growing: Animation | null = null;
/** Whether what is new inside has yet to fade in. */
let fades = false;

/** Called by the browser once the page is laid out and before it is drawn, so this costs no extra layout. */
function measured([entry]: ResizeObserverEntry[], sizes: ResizeObserver): void {
  const { inlineSize: width, blockSize: height } = entry!.borderBoxSize[0]!;
  size = { width, height };
  top ??= surface.offsetTop;
  inset();
  if (fades) slot.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 60, fill: "backwards" });
  fades = false;
  if (!from || (from.width === width && from.height === height)) return void (from = null);
  // Not looked at while it grows, because the size it will have is known already.
  sizes.unobserve(surface);
  const px = (s: Size) => ({ width: `${s.width}px`, height: `${s.height}px` });
  growing = surface.animate([px(from), px(size)], { duration: 260, easing: "cubic-bezier(.25,.8,.25,1)" });
  growing.onfinish = () => { from = growing = null; measure(); };
}
const sizes = new ResizeObserver(measured);
/** Asks for the size once more, which is answered also when it stays the same. */
const measure = () => { sizes.unobserve(surface); sizes.observe(surface, { box: "border-box" }); };

/** Changes what the surface holds and lets it grow or shrink to the new size. */
export function reshape(change: () => void): void {
  // In the middle of a movement it goes on from where it is. A change that is not measured yet keeps its start.
  const done = growing?.effect?.getComputedTiming().progress ?? 1;
  const start = !from ? size : !growing ? from : { width: from.width + (size.width - from.width) * done, height: from.height + (size.height - from.height) * done };
  growing?.cancel();
  growing = null;
  change();
  from = saved.reducedMotion ? null : start;
  measure();
}

function fill(face: Face | null): void {
  root.dataset.face = face?.name ?? "";
  surface.dataset.sheet = String(!!face?.title);
  pill.row.hidden = face !== null && !face.pill;
  pill.set(face?.name ?? "", inMap() && state.world !== null);
  replace(slot,
    face?.title && h("div", { class: "top" }, h("h2", { tabIndex: -1 }, face.title), iconButton("Close", "close", { onclick: close })),
    face?.body);
  // Short faces close with Escape, a tap beside them or a few steps. A screen reader gets a button.
  if (face && face === held && !face.title) slot.append(h("button", { type: "button", class: "reader", onclick: close }, "Close"));
  if (face?.map) slot.append(mapBox);
  else if (mapBox.parentElement !== root) root.prepend(mapBox);
  mapBox.hidden = !face?.map && !inMap();
  map.mini = !!face?.map;
}

/** Tells whatever is on screen that it has changed. */
export const refresh = (): void => shown?.refresh?.();

const inMap = () => root.dataset.view === "map";
export const inWorld = (): boolean => !inMap();
/** The map, or the campus itself. */
export function view(to: "map" | "world"): void {
  if (to === "world" && !state.world) return;
  root.dataset.view = document.body.dataset.view = to;
  fill(shown ?? null);
  if (to !== "map") return;
  showRoute();
  // One frame later the sizes of the map and the surface are known for certain.
  requestAnimationFrame(() => requestAnimationFrame(showRoute));
}

export function showRoute(): void {
  if (!inMap()) return;
  const points = state.route?.steps.flatMap((s) => s.points) ?? (state.to ? [state.to] : []);
  if (points.length) map.fit(points, saved.reducedMotion);
  else map.home(true);
}

/** Tells the map which part of the screen is free: under the surface, or beside a long one where there is room. */
function inset(): void {
  const { width, height } = size;
  const beside = room.width > 900 && height > room.height * 0.4;
  map.inset = { left: beside ? (room.width + width) / 2 : 0, right: 0, top: beside ? 0 : Math.min((top ?? 0) + height, room.height * 0.6), bottom: 0 };
}

/** Read aloud by screen readers. */
export function say(text: string, urgently = false): void {
  const box = urgently ? urgent : polite;
  // The same text twice in a row is only read again when the box was emptied.
  box.textContent = "";
  setTimeout(() => { box.textContent = text; }, 50);
}

/** Light by day and dark by night, like the campus behind it. */
export function theme(): void {
  const date = calgary(now());
  const hour = date.getUTCHours();
  // Rough hours of darkness in Calgary: long in winter, short in summer.
  const summer = 1 - Math.abs(date.getUTCMonth() - 5.5) / 5.5;
  const dark = hour < 8 - summer * 3 || hour >= 17 + summer * 5;
  const night = saved.theme === "auto" ? dark : saved.theme === "night";
  if (map.night !== night || !root.dataset.theme) {
    root.dataset.theme = night ? "night" : "day";
    map.night = night;
    map.draw();
  }
  root.dataset.still = String(saved.reducedMotion);
}

/** True while the campus is on its way: a slow light runs along the search field. */
export const loading = (on: boolean): void => { root.dataset.loading = String(on); };

export interface Doors { search: () => Face; enter: () => void; pick: (spot: Spot) => void; keys: Record<string, () => void>; escape: () => void }

export function start({ search, enter, pick, keys: shortcuts, escape }: Doors): void {
  keys = shortcuts;
  root.dataset.view = "map";
  theme();
  document.body.append(root);
  map.onPick = (spot) => (spot ? pick(spot) : close());

  const find = () => { if (held?.name === "search") held.refresh?.(); else open(search()); };
  // Passing through with Tab opens nothing. A tap, the / key, an arrow or typing does.
  pill.input.addEventListener("click", find);
  pill.input.addEventListener("input", find);
  pill.row.addEventListener("submit", enter);

  // The ring around what has focus helps those who move it with keys, and nobody else.
  const ring = (on: boolean) => { root.dataset.ring = String(on); };
  addEventListener("pointerdown", () => ring(false), true);
  addEventListener("keydown", (e) => {
    if (e.key === "Tab" || (surface.contains(e.target as Node) && /^(Arrow|Enter|Escape)/.test(e.key))) ring(true);
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") { e.preventDefault(); return held ? close() : escape(); }
    const target = e.target as HTMLElement;
    if (/^Arrow(Up|Down)$/.test(e.key) && surface.contains(target) && !target.matches("select, [type=range], [type=radio]")) {
      if (target === pill.input) find();
      const stops = [...surface.querySelectorAll<HTMLElement>("input, button:not(.reader), a, summary, select")].filter((s) => s.offsetParent);
      stops[stops.indexOf(target) + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
      return e.preventDefault();
    }
    // Sound can always be switched off.
    if ((locked && e.key.toLowerCase() !== "n") || target.matches?.("input, textarea, select")) return;
    if (e.key === "/") { e.preventDefault(); open(search()); pill.input.focus(); }
    else if (keys[e.key.toLowerCase()]) { e.preventDefault(); keys[e.key.toLowerCase()]!(); }
  });

  // A tap beside an open panel only closes it. A drag still looks around.
  let down: { x: number; y: number; at: number } | null = null;
  const canvas = document.getElementById("view")!;
  canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, at: e.timeStamp }; }, true);
  canvas.addEventListener("pointerup", (e) => {
    if (!held || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || e.timeStamp - down.at > 400) return;
    close();
    e.stopImmediatePropagation();
    canvas.dispatchEvent(new PointerEvent("pointercancel", e));
  }, true);
  measure();
  addEventListener("resize", () => { top = null; measure(); });
  setInterval(() => { shown?.tick?.(now()); theme(); }, 1000);
}
