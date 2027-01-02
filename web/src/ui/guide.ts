import type { Departure, Point, Route } from "../contracts";
import { cueOf } from "./cues";
import { h, replace, setText } from "./dom";
import * as faces from "./faces";
import { onFoot, walk } from "./format";
import { rideHere, rideWords, type Ride } from "./heights";
import { close, inMap, map, open, refresh, reshape, say, sheet, showRoute, trouble, view, type Face } from "./screen";
import { goalOf, missing, nearTo, roomAt, rooms, STATION, type Spot } from "./search";
import { here, now, save, saved, state, wishes } from "./state";

/** Set by index.ts once 3D runs: things only the player module can do. */
export const walker = {
  walkTo: null as ((points: Point[]) => void) | null,
  stopWalking: () => {},
  walking: () => false,
  /** Whether the last of these walks ended because it got no further. */
  stuck: () => false,
  /** Turns the person and the view to a compass heading, until somebody moves. */
  face: (_heading: number) => {},
  /** Lifts a planned route from the ground to the floors a walker has: decks, stairs, rooms. */
  followFloor: (_route: Route, _start: number): Ride[] => [],
  /** Where the person is along the route. */
  progress: null as ((x: number, z: number, y: number) => { along: number; left: number; secondsLeft: number; step: number; offRoute: boolean; arrived: boolean; next: { metres: number } | null }) | null,
};

const loadNav = async () => {
  const { loadNav: load, loadFronts, openGround } = await import("../nav");
  const nav = await load();
  const { world } = state;
  if (rooms.known !== nav.numbers) {
    Object.assign(rooms, { known: nav.numbers, read: true });
    // Whoever has typed a room already sees now whether we know it.
    refresh();
  }
  if (world) {
    // Rooms come later than the paths. With them a way from inside keeps to its floor and goes round the walls.
    nav.rooms = world.indoor;
    if (!nav.open) {
      const fronts = await loadFronts();
      nav.open ??= openGround(world.buildings, (x, z) => world.terrain.heightAt(x, z), fronts);
    }
  }
  return nav;
};
const ground = () => (state.world ? (x: number, z: number) => state.world!.heightAt(x, z) : undefined);
/** Where a way begins: a chosen place, where the person stands, or the station before 3D has started. */
const origin = (to: string) => {
  if (state.from !== "here" && state.from.id !== to) return state.from.id;
  const me = here();
  return me ? { x: me.x, y: me.y, z: me.z } : STATION.id;
};
/** Seconds from a start to a place, or to a room in it, by the same rules as the way that is shown. Undefined when another question came in between: ask again. */
export async function secondsTo(to: Spot, room: string, from: string | { x: number; y: number; z: number }): Promise<number | null | undefined> {
  const nav = await loadNav(), wish = wishes();
  return (await nav.ready(from, wish, ground())) ? nav.route(from, goalOf(to, room), wish, ground())?.seconds ?? null : undefined;
}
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
  const from = origin(""), wish = wishes(), key = JSON.stringify([from, wish]);
  if (key !== timesFrom) times.clear();
  timesFrom = key;
  const put = (box: HTMLElement) => { const seconds = times.get(box.dataset.to!); if (typeof seconds === "number") setText(box, walk(seconds, nearTo(box.dataset.to!))); };
  const boxes = [...list.querySelectorAll<HTMLElement>("[data-to]")];
  boxes.forEach(put);
  const open = boxes.filter((box) => !times.has(box.dataset.to!));
  if (!open.length) return;
  timer = window.setTimeout(async () => {
    const nav = await loadNav().catch(() => null);
    const next = async () => {
      const box = open.shift();
      if (!nav || !box?.isConnected || timesFrom !== key) return;
      // To the place that ways begin at, it is the way from where the person stands.
      const to = box.dataset.to!, start = from === to ? origin(to) : from;
      if (!(await nav.ready(start, wish, ground())) || timesFrom !== key) return;
      times.set(to, nav.route(start, to, wish, ground())?.seconds ?? null);
      put(box);
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }, pause);
}

/** The middle of the station's bridge deck, in front of its upper doors: the platform below has no way out that routes know. */
const DECK = { x: 423.9, z: -244.5, y: 10 };

/** The elevators on the route that is shown. */
let rides: Ride[] = [];
/** Where somebody looks who stands before the door of the room that it leads to. */
let doorway: number | null = null;

/** Nobody is led to a room that is not known: the way goes to its building, and the card says so. */
const aim = (spot: Spot, room: string | null) => Object.assign(state, missing(spot, room) ? { room: null, missing: room } : { room, missing: null });

/** A place somebody picked: its name, how long it takes, and Go. */
export async function choose(spot: Spot, room: string | null = null): Promise<void> {
  endGuide();
  state.to = spot;
  aim(spot, room);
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
    const seconds = route?.seconds ?? null;
    reshape(() => replace(body, problem ? faces.problem(problem) : faces.place({
      spot, room, missing: state.missing, route: route?.steps.length ? route : null, longer: state.longer, seconds, trains, now: now(), go: seconds === null || seconds < nearTo(goalOf(spot, room)) ? null : startGuide,
      more: () => void sheet("place", spot),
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
    // The card may have been opened before the rooms were here.
    if (state.room) aim(to, state.room);
    const goal = goalOf(to, state.room);
    let from: ReturnType<typeof origin>, start: "open" | "closed" | null;
    // A list that asks in between ends this search, and then it begins again from where the person is by now.
    do {
      from = origin(goal);
      start = await nav.ready(from, wish, ground());
      if (id !== asked) return;
    } while (!start);
    const route = nav.route(from, goal, wish, ground());
    // Whoever turned the switch knows why the way is longer. Whom the weather sends inside does not.
    const fastest = route && wish.preferIndoor && saved.options.indoors === null ? nav.route(from, goal, { ...wish, preferIndoor: false }, ground()) : null;
    state.longer = route && fastest ? onFoot(route.seconds) - onFoot(fastest.seconds) : 0;
    if (route && world) rides = walker.followFloor(route, typeof from === "object" ? from.y : state.from === STATION ? DECK.y : route.steps[0]!.points[0]!.y);
    state.route = route;
    const end = route?.steps.at(-1)?.points.at(-1), at = roomAt(to, state.room);
    state.atDoor = !!end && route!.steps.at(-1)!.kind === "outdoor" && !at && nav.entrances(goal).some((d) => !d.guess && Math.hypot(d.x - end.x, d.z - end.z) < 1);
    const doors = end && at && at.door !== false ? nav.entrances(goal) : [];
    // The buttons of a lift have the names of floors. That of a room is known, and a lift that stops at its height goes there.
    const last = rides.at(-1);
    if (end && at?.floor && last && Math.abs(last.to - end.y) < 0.5) {
      const step = route!.steps[last.step]!;
      last.floor = at.floor;
      step.text = step.text.replace(rideWords(last.from, last.to), rideWords(last.from, last.to, last.floor));
    }
    const far = ({ x, z }: { x: number; z: number }) => Math.hypot(x - end!.x, z - end!.z);
    doorway = doors.length ? (doors.reduce((a, b) => (far(b) < far(a) ? b : a)).facing + 180) % 360 : null;
    if (!route) {
      state.problem = saved.options.stepFree
        ? { text: "No way without stairs is known.", fix: "Allow stairs", run: () => { save({ options: { ...saved.options, stepFree: false } }); void plan(); } }
        : { text: start === "closed" ? "The way out of this room is not on the map yet." : "No path from here is known.", fix: "From station", run: () => { state.from = STATION; void plan(); } };
    }
  } catch (error) {
    if (id !== asked) return;
    console.error(error);
    state.problem = { text: "The way did not load.", fix: "Try again", run: () => void plan() };
  }
  publish();
  refresh();
  showRoute();
  if (state.route) say(faces.told(to, state.room, state.route, state.longer, state.missing));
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
  Object.assign(state, { to: null, route: null, problem: null, room: null, missing: null, reached: null });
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
  if (inMap()) map.fit(route.steps[state.step]!.points, saved.reducedMotion);
}

/** A place that was only looked at is not kept. */
export function letGo(): void {
  if (!state.following && !state.world?.flyover) clearRoute();
}

/** Flies along the way, or around a building. */
export function flyTo(spot: Spot): void {
  if (!state.world) return;
  state.world.flyover = { ...spot, use: spot.use === "transit" ? "services" : spot.use, shapes: spot.shapes ?? [] };
  close();
  view("world");
  say("Flying. Press any key to stop.");
}

/** Puts the person at the end of the route at once. */
export function jump(): void {
  const { world, route, to } = state;
  const end = route?.steps.at(-1)?.points.at(-1);
  if (!world || !end || !to) return;
  world.teleport = { x: end.x, y: end.y, z: end.z, heading: doorway ?? bearing(end, to) };
  const said = roomAt(to, state.room) ? faces.there(to, state.room) : `You are at ${to.name}`;
  clearRoute();
  view("world");
  say(said);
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
    const at = from === STATION ? DECK : points[0]!;
    const ahead = from === STATION ? points.find((p) => Math.hypot(p.x - DECK.x, p.z - DECK.z) > 6) : points[1];
    world.teleport = { ...at, heading: bearing(at, ahead ?? at) };
  }
  if (world) state.from = "here";
  state.following = true;
  close();
  view(world ? "world" : "map");
  if (!world) map.fit(route.steps[0]!.points, saved.reducedMotion);
  say(route.steps[0]!.text);
}

function endGuide(): void {
  if (walker.walking()) walker.stopWalking();
  state.following = led = false;
  strayed = anew.metres = 0;
  least = Infinity;
}

export function walkForMe(): void {
  if (walker.walking()) return walker.stopWalking();
  const { route, step, world } = state, { x, y, z } = world!.player;
  const [now, ...later] = route!.steps.slice(step).map((s) => s.points);
  const at = walker.progress?.(x, z, y);
  // Somebody in the middle of a step goes on from there and not from its start.
  let i = at?.step === step ? now!.length - 1 : 0;
  for (let left = at?.next?.metres ?? at?.left ?? 0; i > 0; i--) {
    left -= Math.hypot(now![i]!.x - now![i - 1]!.x, now![i]!.z - now![i - 1]!.z);
    if (left <= 0) break;
  }
  walker.walkTo?.([...(i ? [{ x, y, z }] : []), ...now!.slice(i), ...later.flat()]);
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
/** Whether the person was walking by themselves when somebody last looked. */
let led = false;
/** Seconds that were left where they last got stuck. */
let least = Infinity;
/** Ways planned while somebody is on one, because they strayed or the weather turned: how many, and for how many more metres the hints of the last one show. */
export const anew = { ways: 0, metres: 0 };
/** Nobody saw this way before setting off, so what it cannot promise shows on the way. */
export const newHints = (): HTMLElement | false => anew.metres > 0 && !!state.route && faces.hint(state.route, state.longer);
/** Another way to the same place, from where the person is. */
function replan(walking = walker.walking()): void {
  say("Finding a new way from here");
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
  const { to, route, following, world } = state;
  if (!route || !following || !world || !walker.progress || world.teleport) return null;
  const { x, y, z, speed } = world.player;
  const at = walker.progress(x, z, y);
  const end = route.steps.at(-1)?.points.at(-1);
  const before = led;
  led = walker.walking();
  // Somebody is at a room only before its door, and on its floor: a lift may stand right under it. Whoever is led, there or to a building, is led all the way.
  if (!led && (end && roomAt(to!, state.room) ? Math.hypot(end.x - x, end.z - z) < 2 && Math.abs(end.y - y) < 2 : at.arrived)) {
    if (before && doorway !== null) walker.face(doorway);
    return "arrived";
  }
  if (before && !led && walker.stuck()) {
    // Another way from here, and if that brings them no nearer either, they are told.
    const nearer = at.secondsLeft < least - 5;
    least = Math.min(least, at.secondsLeft);
    if (nearer) replan(true);
    else trouble("Something is in the way. Walk round it yourself.", "Try again", walkForMe);
    return null;
  }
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
    // No further than the next turn, door or lift, and a hair less for rounding: behind it the way may come back.
    ahead: back ?? (ride && at.step >= ride.step ? route.steps[ride.step]!.points[0]! : pointAt(route, at.along + Math.min(8, Math.max(1, left)) - 0.01)),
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
