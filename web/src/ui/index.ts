import * as player from "../player";
import { placeById } from "../game";
import type { Module, World } from "../world/world";
import { button, h } from "./dom";
import { factOf } from "./facts";
import { follow, plan, walker } from "./guide";
import { followFloor } from "./heights";
import { Marks } from "./marks";
import { isRacing, raceFrame, resumeWaiting, runner } from "./race";
import { passport } from "./saves";
import { STATION } from "./search";
import { card, inWorld, isOpen, layers, map, open, showWeather, view } from "./shell";
import { applySettings, save, saved, state } from "./state";
import { update as updateTabs } from "./tabs";
import { words } from "./words";

/** Joins the page (boot.ts) to the 3D campus once that runs. */
export async function create(world: World): Promise<Module> {
  const query = new URLSearchParams(location.search);
  // A fixed camera for pictures. The interface stays out of the way unless asked for.
  if (query.has("at") && !query.has("ui")) return {};

  state.world = world;
  applySettings();
  walker.walkTo = player.walkTo;
  walker.stopWalking = player.stopWalking;
  walker.walking = player.walking;
  walker.followFloor = (route, start) => followFloor(route, start, world);
  walker.progress = (x, z) => player.routeProgress(state.route!, x, z);
  runner.onTick = player.onTick;
  runner.limits = player.limits;
  // A route asked for before 3D started at the station, so it still does.
  if (state.to && state.from === "here") state.from = STATION;
  // Planned again, because only now are the heights of bridges and stairs known.
  if (state.to) await plan();

  const marks = new Marks(world);
  if (map.touched || isOpen() || state.following) offerWorld();
  else view("world");
  if (inWorld()) hint();
  resumeWaiting();

  let slow = 0, second = 0, camera = saved.camera, flying = false;
  return {
    objects: marks.objects,
    update(dt) {
      slow += dt;
      second += dt;
      raceFrame(dt);
      const { x, z, heading } = world.player;
      if (slow > 0.12) {
        map.state.me = { x, z, heading };
        if (map.mini) map.follow(x, z);
        map.draw();
        if (state.following) follow(slow);
        slow = 0;
      }
      marks.update(dt, state.route && state.following ? player.routeProgress(state.route, x, z).along : -100);
      // The V key belongs to the player module, so remember what it chose.
      if (world.settings.camera !== camera) {
        camera = world.settings.camera;
        if (saved.camera !== camera) save({ camera });
      }
      // After looking at a route from the air, its directions come back.
      if (flying && !world.flyover && state.to) void open("directions");
      flying = world.flyover !== null;
      if (second < 1) return;
      second = 0;
      const { temperature, feelsLike } = world.weather;
      showWeather(temperature, feelsLike, words(world.weather));
      if (!world.flyover && !world.teleport) stamp(x, z);
    },
  };
}

/** Places reached for the first time. During a race their cards wait until the finish. */
const reached: string[] = [];
function stamp(x: number, z: number): void {
  const place = passport.visit(x, z);
  if (place) reached.push(place.id);
  if (isRacing() || !reached.length) return;
  const id = reached.shift()!;
  updateTabs();
  const found = passport.progress().reduce((sum, p) => sum + p.found, 0);
  void factOf(id).then((fact) => card(id, `Stamped: ${placeById(id)!.name}`, fact?.text ?? `Place ${found} of ${passport.places.length} in your passport.`,
    { label: "Passport", run: () => void open("passport") }, fact?.source));
}

/** Someone who is reading the map or a panel is not pulled away from it. */
function offerWorld(): void {
  const note = h("div", { class: "load", role: "status" }, "The 3D campus is ready", button("Step in", { onclick: () => view("world") }));
  layers.hud.append(note);
  addEventListener("viewchange", () => { note.remove(); if (inWorld()) hint(); }, { once: true });
}

/** How to move, shown on the first visit only. */
function hint(): void {
  if (saved.hinted) return;
  save({ hinted: true });
  if (matchMedia("(pointer: coarse)").matches) card("GO", "Walk around", "Left thumb walks, right thumb looks. Or tap the ground.");
  else card("WASD", "Walk around", "Drag to look, hold Shift to sprint, press / to search.");
}
