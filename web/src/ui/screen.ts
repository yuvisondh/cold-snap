import { h, iconButton, replace, room } from "./dom";
import * as faces from "./faces";
import { CampusMap } from "./map/map";
import { lightOf, seasonOf } from "./evening";
import { greeting, progress, still } from "./greet";
import { controls, keys as hints, plate } from "./row";
import type { World } from "../world/world";
import type { Spot } from "./search";
import { isDark, turnLight } from "./sky";
import { now, outside, save, saved, state, touch } from "./state";
import { Presses } from "./presses";
import { polite, say, urgent } from "./voice";

export { say };

/*
 * A row of controls that is always there (row.ts), and one surface beside it, like the screen in a car. The surface shows
 * one thing at a time: what a person opened, or else what the moment calls for (ambient.ts), or else nothing.
 */
export interface Face {
  /** Names it for styles and checks. No two kinds share a name: a card on the way is kept up to date by it. */
  name: string;
  body: HTMLElement;
  /** A longer panel, with a heading and a way to close it. */
  title?: string;
  /** Keeps the search field above it. */
  pill?: boolean;
  /** Has room for the small map. */
  map?: boolean;
  /** Where it opens: under the row of controls or in the middle. Otherwise at the left, under the name. */
  side?: "right" | "middle";
  /** A page of its own: it fills the window, scrolls by itself and brings its own ground. The row, the name and the keys step back. */
  full?: true;
  /** The campus stands still while it is open. */
  halts?: boolean;
  focus?: HTMLElement;
  /** Called about once a second while it shows. */
  tick?(now: number): void;
  /** Called when something it shows has changed, such as a new route. */
  refresh?(): void;
  /** What was there before it, and comes back when it is closed. */
  back?(): Face;
  /** Called when it is closed, not when something else takes its place. */
  closed?(): void;
}

export const map = new CampusMap();
map.canvas.tabIndex = 0;
map.canvas.setAttribute("role", "application");
map.canvas.setAttribute("aria-label", "Campus map. Arrow keys move, plus and minus zoom. Use the search to pick a building.");

const pill = faces.field();
const slot = h("div", { class: "face" });
const surface = h("section", { id: "surface", "aria-label": "Cold Snap" }, pill.row, slot);
const mapBox = h("div", { class: "map" }, map.canvas);

/** Opens a panel under its icon, or closes it again. Somebody who pressed with a key goes on with the keyboard. */
const turn = (name: string, show: (byKey: boolean) => void) => (e: MouseEvent) => (held?.name === name ? close() : show(e.detail === 0));
const row = controls({
  search: turn("search", () => find()),
  map: () => turnMap(),
  weather: turn("weather", (byKey) => void sheet("weather", undefined, byKey)),
  light: () => light(),
  sound: turn("sound", (byKey) => open({ name: "sound", side: "right", body: faces.loudness({ level: saved.sound, change: (sound) => { save({ sound }); update(); } }).body }, byKey)),
  full: () => full(),
  pause: () => pause(),
});
const greet = greeting({ explore: () => explore(), ranked: () => ranked() });
const name = plate(() => home()), keys = hints(touch(), () => void sheet("controls"));
const root = h("div", { id: "ui" }, greet.element, mapBox, greet.name, greet.choices, row.element, surface, name, keys, polite, urgent);

/** The row shows what is so now. */
export const update = (): void => {
  row.show({ open: held?.name === "paused" ? "pause" : held?.name ?? "", map: inMap(), weather: outside(), dark: isDark(now()), sound: saved.sound, full: !!document.fullscreenElement });
  const season = seasonOf(outside(), now()), { world } = state;
  greet.show(still(season, room.height > room.width));
  if (world?.evening) world.evening = lightOf("start", world.tier, season);
};
const light = () => { if (inStart()) return; turnLight(); say(isDark(now()) ? "Night" : "Day"); update(); };
const full = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => say("Full screen is not allowed here"));
/** What the map lies on, and what comes back when it goes. */
let under: "start" | "world" = "start";
function turnMap(): void {
  close();
  view(inMap() ? under : "map");
}
/** The daily round, which needs no campus. */
const ranked = () => void import("./ranked").then((m) => { save({ played: true }); m.openRanked(); }).catch((error) => { console.error(error); trouble("That did not load.", "Try again", ranked); });
/** Puts today's round on its card. Nobody is asked about who never played here, and without an answer the card stays as it is. */
const asks = () => { if (saved.played) void import("../ranked/play").then((m) => m.server.today()).then(({ round }) => greet.round(progress(round))).catch(() => {}); };
/** The first page again, from wherever somebody is. */
function home(): void {
  close();
  view("start");
  asks();
  say("Start page");
}
/** Into the campus: at once, or as soon as it is there. Without 3D the map is the campus. */
let wanted = false;
export function explore(): void {
  wanted = root.dataset.loading === "true";
  greet.waits(wanted);
  if (wanted) say("The campus is still loading");
  else view(root.dataset.live ? "world" : "map");
}
/** 3D did not start, or stopped. The first page keeps its prepared picture, and the map takes the place of the campus. */
export function lost(): void {
  loading(false);
  delete root.dataset.live;
  if (wanted || !inStart()) wanted = false, greet.waits(false), view("map");
}
/** The campus is drawn and shows the opening view itself. */
export function live(): void {
  loading(false);
  root.dataset.live = "true";
  if (wanted) explore();
}

export const pauseFace = (): Face => ({ name: "paused", side: "middle", halts: true, body: faces.paused({ on: close, start: inStart() ? null : home, settings: () => void sheet("settings") }) });
function pause(): void {
  if (held?.name !== "paused") return open(pauseFace());
  close();
}
/** Somebody has walked: the words under the icons and the keys along the bottom have done their work. */
export const moved = (): void => { root.dataset.moved = "true"; };

/** What a person opened. It goes before anything the moment brings. */
let held: Face | null = null;
let passing: Face | null = null;
let passingKey = "";
let shown: Face | null | undefined;
let leaving = 0;
/** The icon, or the way in on the first page, that had the keyboard when a panel opened. */
let opener: HTMLElement | null = null;

export const opened = (): Face | null => held;
export const query = (): string => pill.input.value;

/** `focus` is false for what somebody opened with a finger or the mouse and may leave open while they walk on. */
export function open(face: Face, focus = true): void {
  if (row.element.contains(document.activeElement) || greet.choices.contains(document.activeElement)) opener = document.activeElement as HTMLElement;
  held = face;
  if (face.name !== "search") pill.input.value = "";
  draw();
  if (face.name === "search" || !focus) return;
  // Looked for when it is time, because a face may be drawn again until then.
  const first = () => face.focus ?? slot.querySelector<HTMLElement>("h2[tabindex], button, input");
  const move = () => { if (held === face) first()?.focus({ preventScroll: true }); };
  // A phone only brings up its keyboard at once. Anything else waits until this frame is done, because focus needs the page laid out.
  if (first()?.matches("input")) move();
  else setTimeout(move);
}

export function close(): void {
  if (!held) return;
  const { closed, back, full, name } = held;
  if (back) return open(back());
  held = null;
  if (name === "ranked") asks();
  pill.input.value = "";
  // The keyboard goes back to where it came from. What had stepped back is only now returning, so it is asked again until it takes it.
  const start = surface.contains(document.activeElement) && (full || greet.choices.contains(opener)) ? opener : null;
  if (surface.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(), opener?.focus({ preventScroll: true });
  opener = null;
  draw();
  const ask = (left: number) => {
    if (!start || held || document.activeElement !== document.body) return;
    start.focus({ preventScroll: true });
    if (left) requestAnimationFrame(() => ask(left - 1));
  };
  ask(60);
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
  trains: () => import("./sheets/trains").then((m) => m.trainsSheet()),
  settings: () => import("./sheets/settings").then((m) => m.settingsSheet()),
  weather: () => import("./sheets/weather").then((m) => m.weatherFace()),
  controls: () => import("./sheets/controls").then((m) => m.controlsFace()),
  classes: () => import("./classes/sheet").then((m) => m.classesSheet()),
};
let asked = 0;
/** Opens one of the longer panels, which load when they are first needed. */
export async function sheet(name: keyof typeof SHEETS, spot?: Spot, focus = true): Promise<void> {
  const id = ++asked;
  const before = held;
  try {
    const face = await SHEETS[name](spot);
    if (id === asked && held === before) open(face, focus);
  } catch (error) {
    console.error(error);
    trouble("That did not load.", "Try again", () => void sheet(name, spot, focus));
  }
}

/** Says what went wrong, with the one thing that helps. */
export const trouble = (text: string, fix: string, run: () => void): void =>
  open({ name: "problem", body: faces.problem({ text, fix, run: () => { close(); run(); } }) });

function draw(): void {
  const face = held ?? passing;
  if (state.world) state.world.paused = !!held?.halts;
  update();
  if (face === shown) return;
  clearTimeout(leaving);
  const still = saved.reducedMotion;
  if (!face) {
    // Leaves as it is, and only then lets go of what it held.
    root.dataset.away = "true";
    shown = null;
    leaving = window.setTimeout(() => fill(null), still ? 0 : 240);
    return;
  }
  const was = root.dataset.away === "false" ? shown : null;
  root.dataset.away = "false";
  shown = face;
  fades = !still;
  // On the same side only what it holds is new, elsewhere the whole panel comes anew.
  comes = !still && !(was && was.side === face.side && was.full === face.full);
  reshape(() => fill(face));
  face.tick?.(now());
}

/*
 * Places are read when the browser has laid out the page, because asking for one between two changes makes it lay out
 * everything in the middle of a frame.
 */
/** Where the surface is. Null until something shows. */
let place: DOMRect | null = null;
/** Whether the panel itself has yet to come up. */
let comes = false;
/** Whether what is new inside has yet to fade in. */
let fades = false;

/** Called by the browser once the page is laid out and before it is drawn, so this costs no extra layout. */
function measured(): void {
  place = surface.getBoundingClientRect();
  inset();
  // A page that fills the window only fades: moving it would show what is behind its edge.
  if (comes) surface.animate([{ opacity: 0, transform: shown?.full ? "none" : "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "ease-out" });
  if (fades) for (const part of [pill.row, slot]) part.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 60, fill: "backwards" });
  fades = comes = false;
}
const sizes = new ResizeObserver(measured);
/** Asks for the size once more, which is answered also when it stays the same. */
const measure = () => { sizes.unobserve(surface); sizes.observe(surface, { box: "border-box" }); };

/** Changes what the surface holds, and reads its new size once that is known. */
export function reshape(change: () => void): void {
  change();
  measure();
}

function fill(face: Face | null): void {
  root.dataset.face = face?.name ?? "";
  root.dataset.full = String(!!face?.full);
  surface.dataset.sheet = String(!!face?.title);
  surface.dataset.side = face?.full ? "full" : face?.side ?? "left";
  pill.row.hidden = !face?.pill;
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

export const inMap = (): boolean => root.dataset.view === "map";
export const inWorld = (): boolean => root.dataset.view === "world";
export const inStart = (): boolean => root.dataset.view === "start";

const FLIGHT = 1600;
/** Down from the opening view to the person, or a cut where they stand elsewhere. */
function fly(world: World): void {
  const { opening, player } = world, start = performance.now(), far = Math.hypot(player.x - opening!.at[0]!, player.z - opening!.at[1]!) > 60;
  const step = () => {
    const t = Math.min(1, (performance.now() - start) / FLIGHT);
    if (world.evening) return;
    if ((opening!.share = saved.reducedMotion || far ? 0 : 1 - t * t * (3 - 2 * t)) > 0) requestAnimationFrame(step);
  };
  step();
}
/** How many more pictures it takes until the edges are smooth in a light that is complete, and how long all that may take on a slow machine. */
const SMOOTH = 4, PATIENCE = 900;
let changes = 0;
/**
 * Between the first page and the campus the light and the view change at once, below the last picture that was seen. When the
 * new light is complete, that picture fades. So nothing jumps, and it costs no more than one cut.
 */
function change(world: World): void {
  const mine = ++changes, asked = performance.now();
  // The campus draws first in every frame, and only until that frame ends can its picture be copied.
  requestAnimationFrame(() => {
    if (mine !== changes) return;
    const on = inWorld();
    greet.cover(on ? document.getElementById("view") as HTMLCanvasElement : null);
    world.covered = true;
    world.evening = lightOf(on ? "world" : "start", world.tier, seasonOf(outside(), now()));
    if (on) fly(world);
    else world.opening!.share = 1;
    let left = SMOOTH;
    const wait = () => {
      if (mine !== changes) return;
      if ((world.settling || left-- > 0) && performance.now() - asked < PATIENCE) requestAnimationFrame(wait);
      else world.covered = false, greet.uncover();
    };
    requestAnimationFrame(wait);
  });
}
/** The first page, the map, or the campus itself. */
export function view(to: "start" | "map" | "world"): void {
  if (to === "world" && !state.world) return;
  if (to !== "map") under = to;
  root.dataset.view = document.body.dataset.view = to;
  // The words under the icons teach again wherever somebody starts.
  if (to === "start") delete root.dataset.moved;
  // The map may lie on either of the two, so what counts is what the campus shows.
  if (state.world?.opening && to !== "map" && (to === "start") !== !!state.world.evening) change(state.world);
  fill(shown ?? null);
  update();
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

/** Tells the map which part of the screen is free: under the row and the surface, or beside a card where there is room. */
function inset(): void {
  const mine = shown && !shown.side ? place : null;
  const beside = !!mine && room.width > 900 && mine.height > 100;
  const top = Math.max(row.element.offsetHeight + 28, mine && !beside ? mine.bottom : 0);
  map.inset = { left: beside ? mine.right : 0, right: 0, top: Math.min(top, room.height * 0.6), bottom: 0 };
}

const calm = (): void => { root.dataset.still = String(saved.reducedMotion); };

/** True while the campus is on its way: a slow light runs along the search field. */
export const loading = (on: boolean): void => { root.dataset.loading = String(on); };

export interface Doors { search: () => Face; enter: () => void; pick: (spot: Spot) => void }
let finder: () => Face;
/** Search, with the keyboard in the field at once. */
function find(): void {
  if (held?.name === "search") held.refresh?.();
  else open(finder());
  if (document.activeElement !== pill.input) pill.input.focus({ preventScroll: true });
}
const KEYS: Record<string, () => void> = { "/": find, m: turnMap, t: () => void sheet("trains"), n: light, f: full, p: pause };

/** `first` is the page, or the map for somebody who comes with a place in the address. */
export function start({ search, enter, pick }: Doors, first: "start" | "map" = "start"): void {
  finder = search;
  asks();
  root.dataset.view = document.body.dataset.view = first;
  calm();
  document.body.append(root);
  map.onPick = (spot) => (spot ? pick(spot) : close());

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
    if (e.key === "Escape") { e.preventDefault(); return close(); }
    const target = e.target as HTMLElement;
    if (/^Arrow(Up|Down)$/.test(e.key) && surface.contains(target) && !target.matches("select, [type=range], [type=radio]")) {
      if (target === pill.input) find();
      const stops = [...surface.querySelectorAll<HTMLElement>("input, button:not(.reader), a, summary, select")].filter((s) => s.offsetParent);
      const down = e.key === "ArrowDown", at = stops.indexOf(target), tiles = target.closest(".places");
      // Among pictures up and down go by a row, and past the first row back to the field.
      const by = tiles ? getComputedStyle(tiles).gridTemplateColumns.split(" ").length : 1;
      (stops[at + (down ? by : -by)] ?? (tiles && !down ? stops[0] : null))?.focus();
      return e.preventDefault();
    }
    if (/^Arrow(Left|Right)$/.test(e.key) && target.closest?.(".places")) {
      const next = e.key === "ArrowRight" ? target.nextElementSibling : target.previousElementSibling;
      (next as HTMLElement | null)?.focus();
      return e.preventDefault();
    }
    if (target.matches?.("input, textarea, select")) return;
    const act = KEYS[e.key.toLowerCase()];
    if (act) { e.preventDefault(); act(); }
  });

  // A tap beside an open panel only closes it. A drag still looks around.
  let down: { x: number; y: number; at: number } | null = null;
  const canvas = document.getElementById("view")!, presses = new Presses();
  addEventListener("pointerdown", (e) => presses.press(e.target === canvas && inWorld() && !held, e.timeStamp), true);
  canvas.addEventListener("dblclick", (e) => { if (!presses.walks(true)) e.stopImmediatePropagation(); }, true);
  canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, at: e.timeStamp }; }, true);
  canvas.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || e.timeStamp - down.at > 400) return;
    if (held) close();
    else if (e.pointerType !== "touch" || presses.walks(false)) return;
    e.stopImmediatePropagation();
    canvas.dispatchEvent(new PointerEvent("pointercancel", e));
  }, true);
  row.element.querySelector<HTMLElement>(".full")!.hidden = !document.fullscreenEnabled;
  document.addEventListener("fullscreenchange", update);
  measure();
  update();
  addEventListener("resize", measure);
  setInterval(() => { shown?.tick?.(now()); calm(); update(); }, 1000);
}
