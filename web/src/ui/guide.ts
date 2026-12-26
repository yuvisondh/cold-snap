import type { Point, Route } from "../contracts";
import { placeById, startOf } from "../game";
import { rideHere, type Ride } from "./heights";
import { button, h, iconButton, setText } from "./dom";
import { metres, minutes } from "./format";
import { STATION, type Spot } from "./search";
import { card, close, inWorld, layers, map, open, refresh, say, showRoute, view } from "./shell";
import { here, saved, startPoint, state } from "./state";

/** Set by index.ts once 3D runs: things only the player module can do. */
export const walker = {
  walkTo: null as ((points: Point[]) => void) | null,
  stopWalking: () => {},
  walking: () => false,
  /** Lifts a planned route from the ground to the floors a walker has: decks, stairs, rooms. */
  followFloor: (_route: Route, _start: number): Ride[] => [],
  /** Where the person is along the route. `left` is metres to the end. */
  progress: null as ((x: number, z: number) => { step: number; left: number; offRoute: boolean; arrived: boolean }) | null,
};

const loadNav = () => import("../nav").then((m) => m.loadNav());
let asked = 0;

/** The shortest walk between two places, for the race card. */
export const wayBetween = (from: string, to: string) => loadNav().then((nav) => nav.route(from, to, { preferIndoor: false, stepFree: false }));

/** The way a visitor's own settings give, with the lifts on it, for a race. Null without 3D or a way. */
export async function wayWithRides(from: string, to: string): Promise<{ points: Point[]; rides: Ride[] } | null> {
  const { world } = state;
  const route = (await loadNav()).route(from, to, { ...saved.options }, world ? (x, z) => world.heightAt(x, z) : undefined);
  if (!route?.steps.length || !world) return null;
  const place = placeById(from);
  const lifts = walker.followFloor(route, (place && startOf(place).y) ?? route.steps[0]!.points[0]!.y);
  return { points: route.steps.flatMap((step) => step.points), rides: lifts };
}

/** The lifts on the route that is shown. */
let rides: Ride[] = [];

/** Finds the way to a place and shows it. */
export async function goTo(spot: Spot, room: string | null = null): Promise<void> {
  endGuide();
  state.to = spot;
  state.room = room;
  if (state.from === spot) state.from = "here";
  map.state.selected = spot;
  history.replaceState(null, "", `#${spot.id}`);
  const opened = open("directions");
  await Promise.all([opened, plan()]);
}

export async function plan(): Promise<void> {
  const { to } = state;
  if (!to) return;
  const id = ++asked;
  Object.assign(state, { route: null, problem: null, step: 0 });
  refresh();
  const from = state.from !== "here" ? state.from.id : here() ? startPoint() : STATION.id;
  try {
    const nav = await loadNav();
    const { world } = state;
    const route = nav.route(from, to.id, { ...saved.options }, world ? (x, z) => world.heightAt(x, z) : undefined);
    if (id !== asked) return;
    if (route && world) {
      const [start] = route.steps[0]!.points;
      const place = state.from === "here" ? undefined : placeById(state.from.id);
      rides = walker.followFloor(route, state.from === "here" ? world.player.y : (place && startOf(place).y) ?? start!.y);
    }
    state.route = route;
    if (!route) {
      state.problem = saved.options.stepFree
        ? "No step-free route is known for this trip. Turn off “No stairs”, or start from another building."
        : "No path is on the map for this trip. Start from another building.";
    }
  } catch (error) {
    if (id !== asked) return;
    console.error(error);
    state.problem = "Directions did not load. Check your connection, then try again.";
  }
  publish();
  refresh();
  showRoute();
  if (state.route) say(`${minutes(state.route.seconds)}, ${metres(state.route.metres)} to ${to.name}. ${state.route.steps.length} steps.`);
  else say(state.problem ?? "");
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

function setStep(step: number): void {
  const { route } = state;
  if (!route) return;
  state.step = Math.max(0, Math.min(step, route.steps.length - 1));
  map.state.step = state.step;
  map.draw();
  drawSign();
  refresh();
}

/** Shows one step of the route on the map. */
export function showStep(index: number): void {
  const step = state.route?.steps[index];
  if (!step) return;
  setStep(index);
  if (!inWorld()) map.fit(step.points, saved.reducedMotion);
}

export function preview(): void {
  if (!state.world || !state.route) return;
  close();
  view("world");
  state.world.flyover = state.route;
  say("Flying along the route. Press any key to stop.");
}

export function lookAt(spot: Spot): void {
  if (!state.world) return;
  close();
  view("world");
  state.world.flyover = { ...spot, use: spot.use === "transit" ? "services" : spot.use, shapes: spot.shapes ?? [] };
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

/* ---- The step sign while walking ---- */

const text = h("b", {});
const after = h("p", {});
const back = button("Back", { onclick: () => setStep(state.step - 1) });
const next = button("Next step", { onclick: () => (state.step >= (state.route?.steps.length ?? 1) - 1 ? arrive() : setStep(state.step + 1)) });
const auto = button("Walk for me", { onclick: () => {
  if (walker.walking()) walker.stopWalking();
  else walker.walkTo?.(state.route!.steps.slice(state.step).flatMap((s) => s.points));
  setTimeout(drawSign, 100);
} });
const sign = h("section", { class: "sign plate", hidden: true, "aria-label": "Current step" },
  text, iconButton("Stop directions", "close", { onclick: () => clearRoute() }), after,
  h("div", { class: "row" }, back, next, auto, button("All steps", { onclick: () => void open("directions") })));
layers.hud.append(sign);
let spoken = -1;

export function startGuide(): void {
  const { route, world, from } = state;
  if (!route) return;
  if (world && from !== "here") {
    const [start, then] = route.steps.flatMap((s) => s.points);
    // The way out of the station begins in its doors, so people start on the open deck in front of them.
    const place = placeById(from.id);
    const deck = place && startOf(place).y !== undefined ? startOf(place) : null;
    const ahead = deck ? route.steps.flatMap((s) => s.points).find((p) => Math.hypot(p.x - deck.x, p.z - deck.z) > 6) : then;
    const at = { x: start!.x, y: start!.y, z: start!.z, ...deck };
    world.teleport = { ...at, heading: bearing(at, ahead ?? at) };
  }
  if (world) state.from = "here";
  state.following = true;
  spoken = -1;
  close();
  if (world) view("world");
  setStep(0);
}

function endGuide(): void {
  if (walker.walking()) walker.stopWalking();
  state.following = false;
  sign.hidden = true;
}

const WHERE = { outdoor: "outside", indoor: "inside", stairs: "of stairs" };

function drawSign(left?: number, ride?: Ride): void {
  const step = state.route?.steps[state.step];
  sign.hidden = !state.following || !step;
  if (!step || !state.following) return;
  const upcoming = state.route!.steps[state.step + 1];
  const then = upcoming ? upcoming.text.charAt(0).toLowerCase() + upcoming.text.slice(1) : `you are at ${state.to?.name}`;
  sign.dataset.kind = step.kind;
  setText(text, step.text);
  if (ride) setText(after, left! > 1.5 ? `${metres(left!)} ahead. Stand at the doors and wait` : "Wait here, the doors open by themselves");
  else setText(after, `${metres(left ?? step.metres)} ${WHERE[step.kind]}, then ${then}${step.unsure ? ". Not checked on site" : ""}`);
  // Before 3D runs, people tap through the steps themselves.
  const manual = !state.world;
  back.hidden = !manual || state.step === 0;
  next.hidden = !manual;
  setText(next.lastElementChild!, upcoming ? "Next step" : "I am here");
  auto.hidden = manual || !walker.walkTo;
  setText(auto.lastElementChild!, walker.walking() ? "Stop walking" : "Walk for me");
  if (spoken === state.step) return;
  spoken = state.step;
  say(`${step.text}, ${metres(step.metres)}`);
  if (manual) map.fit(step.points, saved.reducedMotion);
}

function arrive(): void {
  const { to, room } = state;
  clearRoute();
  if (to) card(to.use === "transit" ? "C" : to.id, "You have arrived", room ? `${to.name}. Look for room ${room}.` : to.name);
}

let strayed = 0;
/** Called a few times a second while 3D runs. */
export function follow(seconds: number): void {
  const { route, following, world } = state;
  if (!route || !following || !world || !walker.progress || world.teleport) return;
  const { x, z } = world.player;
  const at = walker.progress(x, z);
  if (at.arrived) return arrive();
  strayed = at.offRoute ? strayed + seconds : 0;
  if (strayed > 4) {
    strayed = 0;
    spoken = -1;
    say("Finding a new way from here");
    void plan().then(() => { state.following = state.route !== null; drawSign(); });
    return;
  }
  // The way on often doubles back at a lift, so being near it looks like being past it. Only the floor tells.
  const ride = rideHere(rides, world.player);
  const reach = ride ? Math.hypot(ride.x - x, ride.z - z) : Infinity;
  if (ride && (at.step > ride.step || reach < 4)) {
    if (state.step !== ride.step) setStep(ride.step);
    return drawSign(reach, ride);
  }
  if (at.step !== state.step) setStep(at.step);
  const later = route.steps.slice(state.step + 1).reduce((sum, s) => sum + s.metres, 0);
  drawSign(Math.max(1, at.left - later));
}
