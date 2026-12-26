import * as player from "../player";
import { drawn, drawnBeat, watchShaders } from "../world/drawn";
import type { Module, World } from "../world/world";
import { tellStamp } from "./ambient";
import { plan, walker } from "./guide";
import { followFloor } from "./heights";
import { Marks } from "./marks";
import { raceFrame, resumeWaiting, runner } from "./race";
import { passport } from "./saves";
import { inWorld, loading, map, opened, refresh, sheet, view } from "./screen";
import { spotById, STATION } from "./search";
import { applySettings, save, saved, state } from "./state";

/** After this many seconds the campus is shown even if something is still missing. */
const PATIENCE = 15;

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
  watchShaders(world.renderer);
  /** Changes from the map to the campus once that can be seen whole. */
  const arrive = () => {
    loading(false);
    // Someone who is reading the map or a panel is not pulled away. "Campus" is in the search field for them.
    if (!inWorld()) view(map.touched || opened() || state.following ? "map" : "world");
    resumeWaiting();
  };

  let waited = 0, slow = 0, second = 0, camera = saved.camera, flying = false;
  return {
    objects: marks.objects,
    update(dt) {
      drawnBeat(dt);
      if (waited < PATIENCE && (drawn() || (waited += dt) >= PATIENCE)) waited = PATIENCE, arrive();
      slow += dt;
      second += dt;
      raceFrame(dt);
      const { x, z, heading } = world.player;
      if (slow > 0.12) {
        slow = 0;
        map.state.me = { x, z, heading };
        if (map.mini) map.follow(x, z);
        map.draw();
      }
      marks.update(dt, state.route && state.following ? player.routeProgress(state.route, x, z).along : 0);
      // The V key belongs to the player module, so remember what it chose.
      if (world.settings.camera !== camera) {
        camera = world.settings.camera;
        if (saved.camera !== camera) save({ camera });
      }
      // After looking at a way from the air, its panel comes back.
      if (flying && !world.flyover && state.to) void sheet("place");
      flying = world.flyover !== null;
      if (second < 1) return;
      second = 0;
      const place = world.flyover || world.teleport ? null : passport.visit(x, z);
      if (!place) return;
      tellStamp(spotById(place.id)!);
      refresh();
    },
  };
}
