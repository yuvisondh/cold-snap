import type { Departure, Point, Route } from "../contracts";
import { placeById, raceBetween, startOf, type Challenge } from "../game";
import { cueOf } from "./cues";
import { h, replace, setText } from "./dom";
import * as faces from "./faces";
import { onFoot, walk } from "./format";
import { rideHere, type Ride } from "./heights";
import { close, inWorld, map, open, refresh, reshape, say, sheet, showRoute, trouble, view, type Face } from "./screen";
import { nearestSpot, STATION, type Spot } from "./search";
import { here, now, save, saved, startPoint, state, wishes } from "./state";

/** Set by index.ts once 3D runs: things only the player module can do. */
export const walker = {
  walkTo: null as ((points: Point[]) => void) | null,
  stopWalking: () => {},
  walking: () => false,
  /** Lifts a planned route from the ground to the floors a walker has: decks, stairs, rooms. */
  followFloor: (_route: Route, _start: number): Ride[] => [],
  /** Where the person is along the route. */
  progress: null as ((x: number, z: number) => { along: number; left: number; secondsLeft: number; step: number; offRoute: boolean; arrived: boolean; next: { metres: number } | null }) | null,
};

const loadNav = () => import("../nav").then((m) => m.loadNav());
const ground = () => (state.world ? (x: number, z: number) => state.world!.heightAt(x, z) : undefined);
/** Where a way begins: a chosen place, where the person stands, or the station before 3D has started. */
const origin = (to: string) => (state.from !== "here" && state.from.id !== to ? state.from.id : here() ? { x: here()!.x, z: here()!.z } : STATION.id);
let asked = 0;

/** Seconds to each place from one origin with one set of options. Null where no way is known. */
const times = new Map<string, number | null>();
let timesFrom = "";
let timer = 0;

/**
 * Fills the minutes into a list of places once the typing pauses: the same way that the place's own card shows, so the
 * two never differ. One way is worked out per frame, and until then there is no number.
 */
export function showTimes(list: HTMLElement, pause = 200): void {
  clearTimeout(timer);
  // Someone who has moved or changed the settings has other ways to go, and so has everybody once it turns cold or snow lies.
  const key = JSON.stringify([origin(""), wishes()]);
  if (key !== timesFrom) times.clear();
  timesFrom = key;
  const put = (box: HTMLElement) => { const seconds = times.get(box.dataset.to!); if (typeof seconds === "number") setText(box, walk(seconds)); };
  const boxes = [...list.querySelectorAll<HTMLElement>("[data-to]")];
  boxes.forEach(put);
  const open = boxes.filter((box) => !times.has(box.dataset.to!));
  if (!open.length) return;
  timer = window.setTimeout(async () => {
    const nav = await loadNav().catch(() => null);
    const next = () => {
      const box = open.shift();
      if (!nav || !box?.isConnected || timesFrom !== key) return;
      const to = box.dataset.to!;
      times.set(to, nav.route(origin(to), to, wishes(), ground())?.seconds ?? null);
      put(box);
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }, pause);
}

/** The way a visitor's own settings give, with the elevators on it, for a race. The cold has no say in it. Null without 3D or a way. */
export async function wayWithRides(from: string, to: string): Promise<{ points: Point[]; rides: Ride[] } | null> {
  const route = (await loadNav()).route(from, to, { preferIndoor: saved.options.indoors === true, stepFree: saved.options.stepFree }, ground());
  if (!route?.steps.length || !state.world) return null;
  const place = placeById(from);
  const lifts = walker.followFloor(route, (place && startOf(place).y) ?? route.steps[0]!.points[0]!.y);
  return { points: route.steps.flatMap((step) => step.points), rides: lifts };
}

/** The elevators on the route that is shown. */
let rides: Ride[] = [];

/** A race to a place from the building the person is closest to. */
export function courseTo(spot: Spot): Challenge | null {
  const { x, z } = startPoint();
  const from = nearestSpot(x, z, 120) ?? STATION;
  return raceBetween(from.id, spot.id) ?? raceBetween(STATION.id, spot.id);
}

/** A place somebody picked: its name, how long it takes, and Go. */
export async function choose(spot: Spot, room: string | null = null): Promise<void> {
  endGuide();
  state.to = spot;
  state.room = room;
  if (state.from === spot) state.from = "here";
  map.state.selected = spot;
  history.replaceState(null, "", `#${spot.id}`);
  open(placeFace(spot));
  await plan();
}

function placeFace(spot: Spot): Face {
  const body = h("div", {});
  let trains: Departure[] | undefined;
  const draw = () => {
    // Drawing again would drop the keyboard's place, so it goes back to the same button.
    const at = [...body.querySelectorAll("button")].indexOf(document.activeElement as HTMLButtonElement);
    const { route, room, problem } = state;
    const race = spot === STATION ? null : courseTo(spot);
    const seconds = route?.seconds ?? null;
    reshape(() => replace(body, problem ? faces.problem(problem) : faces.place({
      spot, room, route: route?.steps.length ? route : null, longer: state.longer, seconds, trains, now: now(), go: seconds !== null && seconds < 20 ? null : startGuide,
      race: race && (() => void import("./race").then((m) => m.startRace(race, "practice"))), more: () => void sheet("place", spot),
    })));
    if (at >= 0) (body.querySelectorAll("button")[at] ?? body.querySelector("button"))?.focus({ preventScroll: true });
  };
  if (spot === STATION) void import("./ambient").then((m) => { trains = m.nextTrains(); draw(); });
  draw();
  return { name: "place", body, refresh: draw, closed: letGo };
}

/** What the way that shows was looked for by. */
let sought = wishes();
export async function plan(): Promise<void> {
  const { to } = state;
  if (!to) return;
  const id = ++asked;
  const wish = wishes();
  sought = wish;
  Object.assign(state, { route: null, problem: null, step: 0 });
  refresh();
  try {
    const nav = await loadNav();
    const { world } = state;
    const from = origin(to.id);
    const route = nav.route(from, to.id, wish, ground());
    // Whoever turned the switch knows why the way is longer. Whom the weather sends inside does not.
    const fastest = route && wish.preferIndoor && saved.options.indoors === null ? nav.route(from, to.id, { ...wish, preferIndoor: false }) : null;
    if (id !== asked) return;
    state.longer = route && fastest ? onFoot(route.seconds) - onFoot(fastest.seconds) : 0;
    if (route && world) {
      const place = state.from === "here" ? undefined : placeById(state.from.id);
      rides = walker.followFloor(route, state.from === "here" ? world.player.y : (place && startOf(place).y) ?? route.steps[0]!.points[0]!.y);
    }
    state.route = route;
    if (!route) {
      state.problem = saved.options.stepFree
        ? { text: "No way without stairs is known.", fix: "Allow stairs", run: () => { save({ options: { ...saved.options, stepFree: false } }); void plan(); } }
        : { text: "No path from here is known.", fix: "From station", run: () => { state.from = STATION; void plan(); } };
    }
  } catch (error) {
    if (id !== asked) return;
    console.error(error);
    state.problem = { text: "The way did not load.", fix: "Try again", run: () => void plan() };
  }
  publish();
  refresh();
  showRoute();
  if (state.route) say(faces.told(to.name, state.route, state.longer));
  else say(state.problem?.text ?? "");
}

function publish(): void {
  map.state.route = state.route;
  map.state.step = state.step;
  map.draw();
  if (state.world) state.world.route = state.route;
}

export function clearRoute(): void {
  endGuide();
  asked++;
  Object.assign(state, { to: null, route: null, problem: null, room: null });
  map.state.selected = null;
  history.replaceState(null, "", location.pathname + location.search);
  publish();
  close();
}

export function setStep(step: number): void {
  const { route } = state;
  if (!route || step === state.step) return;
  state.step = Math.max(0, Math.min(step, route.steps.length - 1));
  map.state.step = state.step;
  map.draw();
  refresh();
  if (!inWorld()) map.fit(route.steps[state.step]!.points, saved.reducedMotion);
}

/** A place that was only looked at is not kept. */
export function letGo(): void {
  if (!state.following && !state.world?.flyover) clearRoute();
}

/** Flies along the way, or around a building. */
export function flyTo(what: Route | Spot): void {
  if (!state.world) return;
  state.world.flyover = "steps" in what ? what : { ...what, use: what.use === "transit" ? "services" : what.use, shapes: what.shapes ?? [] };
  close();
  view("world");
  say("Flying. Press any key to stop.");
}

/** Puts the person at the end of the route at once. */
export function jump(): void {
  const { world, route, to } = state;
  const end = route?.steps.at(-1)?.points.at(-1);
  if (!world || !end || !to) return;
  world.teleport = { x: end.x, y: end.y, z: end.z, heading: bearing(end, to) };
  clearRoute();
  view("world");
  say(`You are at ${to.name}`);
}

/** Compass degrees from one point to another. */
export const bearing = (from: { x: number; z: number }, to: { x: number; z: number }): number =>
  ((Math.atan2(to.x - from.x, from.z - to.z) * 180) / Math.PI + 360) % 360;

/** How far an arrow on screen has to turn to point at something in the world. */
export function turnTo(target: { x: number; z: number }): number {
  const { camera, player } = state.world!;
  const e = camera.matrixWorld.elements;
  return bearing(player, target) - (Math.atan2(-e[8]!, e[10]!) * 180) / Math.PI;
}

/* ---- Being guided ---- */

export function startGuide(): void {
  const { route, world, from } = state;
  if (!route) return;
  if (world && from !== "here") {
    const points = route.steps.flatMap((s) => s.points);
    // The way out of the station begins in its doors, so people start on the open deck in front of them.
    const place = placeById(from.id);
    const deck = place && startOf(place).y !== undefined ? startOf(place) : null;
    const ahead = deck ? points.find((p) => Math.hypot(p.x - deck.x, p.z - deck.z) > 6) : points[1];
    const at = { ...points[0]!, ...deck };
    world.teleport = { ...at, heading: bearing(at, ahead ?? at) };
  }
  if (world) state.from = "here";
  state.following = true;
  close();
  if (world) view("world");
  else map.fit(route.steps[0]!.points, saved.reducedMotion);
  say(route.steps[0]!.text);
}

function endGuide(): void {
  if (walker.walking()) walker.stopWalking();
  state.following = false;
  strayed = anew.metres = 0;
}

export function walkForMe(): void {
  if (walker.walking()) walker.stopWalking();
  else walker.walkTo?.(state.route!.steps.slice(state.step).flatMap((s) => s.points));
}

/** What someone on the way needs to know now. */
export interface Where {
  /** An elevator close by that the way takes, and metres to its doors. */
  ride: Ride | null;
  reach: number;
  lost: boolean;
  /** The step whose turn, door or stair is close, and metres to it. */
  cue: number | null;
  /** The step after this one, and metres to whichever of the two counts. */
  next: number | null;
  metres: number;
  secondsLeft: number;
  /** The way ahead, or back to the way, for an arrow. */
  ahead: Point;
}

let strayed = 0;
/** Ways planned while somebody is on one, because they strayed or the weather turned: how many, and for how many more metres the hints of the last one show. */
export const anew = { ways: 0, metres: 0 };
/** Nobody saw this way before setting off, so what it cannot promise shows on the way. */
export const newHints = (): HTMLElement | false => anew.metres > 0 && !!state.route && faces.caveat(state.route, state.longer);
/** Another way to the same place, from where the person is. */
function replan(): void {
  say("Finding a new way from here");
  const walking = walker.walking();
  if (walking) walker.stopWalking();
  void plan().then(() => {
    const { problem } = state;
    if (!problem) {
      if (state.following) Object.assign(anew, { ways: anew.ways + 1, metres: 30 });
      if (state.following && state.route && walking) walkForMe();
      return;
    }
    state.following = false;
    trouble(problem.text, problem.fix, problem.run);
  });
}
/** Looks again when the weather has turned since the way was found, by itself or by somebody's hand. */
export function turnWithWeather(): void {
  const { preferIndoor, snow } = wishes();
  if (!state.route) return;
  // Snow alone changes the minutes, but hardly ever the way. Nobody is turned round for that.
  if (state.following) { if (preferIndoor !== sought.preferIndoor) replan(); }
  else if (preferIndoor !== sought.preferIndoor || snow !== sought.snow) void plan();
}
/** Looks where the person is on the way. Called a few times a second while 3D runs. */
export function follow(seconds: number): Where | "arrived" | null {
  const { route, following, world } = state;
  if (!route || !following || !world || !walker.progress || world.teleport) return null;
  const { x, z, speed } = world.player;
  const at = walker.progress(x, z);
  if (at.arrived) return "arrived";
  anew.metres = Math.max(anew.metres - speed * seconds, 0);
  strayed = at.offRoute ? strayed + seconds : 0;
  if (strayed > 6) {
    strayed = 0;
    replan();
    return null;
  }
  // The way on often doubles back at an elevator, so being near it looks like being past it. Only the floor tells.
  const ride = rideHere(rides, world.player) ?? null;
  const reach = ride ? Math.hypot(ride.x - x, ride.z - z) : Infinity;
  setStep(ride && (at.step > ride.step || reach < 4) ? ride.step : at.step);
  const left = at.next?.metres ?? at.left;
  // Early enough for the pace, and a few steps longer than the turn itself.
  const soon = at.next && left < Math.max(9, speed * 4);
  const just = at.step > 0 && route.steps[at.step]!.metres - left < 3;
  const lost = strayed > 1.2;
  const away = (p: Point) => Math.hypot(p.x - x, p.z - z);
  const back = lost ? route.steps.flatMap((s) => s.points).reduce((a, b) => (away(b) < away(a) ? b : a)) : null;
  return {
    ride, reach, lost, secondsLeft: at.secondsLeft,
    cue: soon ? at.step + 1 : just ? at.step : null, next: at.next ? at.step + 1 : null, metres: back ? away(back) : just && !soon ? 0 : left,
    ahead: back ?? pointAt(route, at.along + 8),
  };
}

function pointAt(route: Route, along: number): Point {
  const points = route.steps.flatMap((s) => s.points);
  for (let i = 1; i < points.length; i++) {
    along -= Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
    if (along <= 0) return points[i]!;
  }
  return points.at(-1)!;
}

export const cueAt = (index: number, far = 0) => cueOf(state.route!, index, far);
