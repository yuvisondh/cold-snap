import * as player from "../player";
import { conditions } from "../world/view";
import type { Module, World } from "../world/world";
import { plan, walker } from "./guide";
import { lightOf, seasonOf } from "./evening";
import { OPENING } from "./greet";
import { followFloor } from "./heights";
import { Marks } from "./marks";
import { live, map, sheet } from "./screen";
import { STATION } from "./search";
import { applySettings, now, outside, save, saved, state } from "./state";

/** Joins the page (boot.ts) to the 3D campus once that runs. */
export async function create(world: World): Promise<Module> {
  const query = new URLSearchParams(location.search);
  // A fixed camera for pictures. The interface stays out of the way unless asked for.
  if (query.has("at") && !query.has("ui")) return {};

  state.world = world;
  applySettings();
  // An hour or a weather in the address, and what somebody chose while the campus was still on its way.
  const { time, weather } = conditions(query);
  if (time !== null) world.time = time;
  if (weather) world.weatherWish = { ...world.weather, ...weather };
  if (state.wish) world.weatherWish = state.wish;
  if (state.time !== null) world.time = state.time;
  walker.walkTo = player.walkTo;
  walker.stopWalking = player.stopWalking;
  walker.walking = player.walking;
  walker.stuck = player.stuck;
  walker.face = player.face;
  walker.followFloor = (route, start) => followFloor(route, start, world);
  walker.progress = (x, z, y) => player.routeProgress(state.route!, x, z, y);
  // A route asked for before 3D started at the station, so it still does.
  if (state.to && state.from === "here") state.from = STATION;
  // Planned again, because only now are the heights of bridges and stairs known.
  if (state.to) await plan();

  const marks = new Marks(world);
  // A fixed camera keeps its own view and light.
  if (!query.has("at")) world.opening = { ...OPENING[world.tier], share: 1 }, world.evening = lightOf("start", world.tier, seasonOf(outside(), now()));

  let arrived = false, slow = 0, camera = saved.camera, flying = false;
  return {
    objects: marks.objects,
    update(dt) {
      if (!arrived && document.body.dataset.ready) arrived = true, live();
      slow += dt;
      const { x, y, z, heading } = world.player;
      if (slow > 0.12) {
        slow = 0;
        map.state.me = { x, z, heading };
        if (map.mini) map.follow(x, z);
        map.draw();
      }
      marks.update(dt, state.route && state.following ? player.routeProgress(state.route, x, z, y).along : 0);
      // The V key belongs to the player module, so remember what it chose.
      if (world.settings.camera !== camera) {
        camera = world.settings.camera;
        if (saved.camera !== camera) save({ camera });
      }
      // After looking at a way from the air, its panel comes back.
      if (flying && !world.flyover && state.to) void sheet("place");
      flying = world.flyover !== null;
    },
  };
}
