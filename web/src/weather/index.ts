import { Group, Vector2 } from "three/webgpu";
import { shared } from "../world/shared";
import { CAMPUS, shownLight, type Module, type World } from "../world/world";
import { Air } from "./air";
import { foliage, typicalWeather } from "./climate";
import { Cover, eaves } from "./cover";
import { Fall } from "./fall";
import { Drift, Splashes } from "./ground";
import { Leaves } from "./leaves";
import { liveWeather, type Report } from "./live";
import { Mist, mistCells } from "./mist";
import { approach, evolve, gust, snowCover } from "./state";
import { Steam } from "./steam";
import { mistiness, steaminess } from "./vapour";

const HOUR = 3600_000;
/** Further than this from the real date, the real weather no longer fits and a typical one is shown. */
const ANOTHER_DAY = 48 * HOUR;

/**
 * Calgary's weather, real or wished for, and everything that falls or blows.
 * Writes world.weather, world.weatherReport and the weather values in shared.ts.
 */
export async function create(world: World): Promise<Module> {
  const query = new URLSearchParams(location.search);
  const picture = query.has("at");
  // world.time holds a picture's own date only from the first frame, too late for the weather it starts in.
  const start = (picture && Date.parse(query.get("time") ?? "")) || world.time;
  const laptop = world.tier === "laptop";
  const cover = new Cover(world.terrain, world.buildings, CAMPUS, laptop ? 1 : 2);
  const air = new Air(world, cover);
  // At most 60,000 on a laptop and 12,000 on a phone. Drift needs cold and splashes need rain or thaw,
  // so never more than four of these five are drawn at once.
  const fall = new Fall(air, laptop ? 44_000 : 9000);
  const drift = new Drift(air, laptop ? 12_000 : 2000);
  const splashes = new Splashes(air, world, eaves(world.buildings, cover), laptop ? 3600 : 900);
  const fallen = new Leaves(air, laptop ? 2600 : 500);
  // Empty until the first cold day: steam loads, and mist is worked out, only when there is some.
  const vapour = new Group();
  const steam = new Steam(air, !laptop, (x, z) => world.terrain.heightAt(x, z), (mesh) => vapour.add(mesh));
  // Only mist reads these two again, and phones have none.
  if (!laptop) cover.ground = cover.push = new Float32Array(0);
  const mist = laptop ? new Mist(() => mistCells(cover, (x, z) => world.ground.kindAt(x, z), CAMPUS)) : null;

  /** The real or typical weather, moving on between two reports. */
  let real = typicalWeather(start);
  let gustiness = 1.4;
  let elsewhere = picture;
  let lastTime = start;
  let wished = false;
  /** Seconds left in which changes happen quickly, after a wish or a jump in time. */
  let hurry = 0;
  let sinceReport = 0;
  world.weather = { ...real };

  const take = (report: Report) => {
    if (report === world.weatherReport) return;
    if (!world.weatherReport) hurry = 5;
    world.weatherReport = report;
    if (elsewhere) return;
    real = { ...report.weather };
    gustiness = report.gustiness ?? 1.4;
  };
  const ask = () => void liveWeather().then(take);
  if (!picture) {
    // Wait a moment for the real weather, so the campus does not change just after it appears.
    await Promise.race([liveWeather().then(take), new Promise((done) => setTimeout(done, 1500))]);
    world.weather = { ...real };
  }

  const wind = new Vector2();
  return {
    objects: [fall.mesh, drift.mesh, splashes.mesh, fallen.mesh, vapour],
    update(frame) {
      // Pictures move by equal steps, so the same address gives the same picture.
      const dt = picture ? 1 / 60 : frame;
      const jump = Math.abs(world.time - lastTime) > 5 * 60_000;
      const hours = jump ? 0 : Math.max(world.time - lastTime, 0) / HOUR;
      lastTime = world.time;
      const away = picture || Math.abs(world.time - Date.now()) > ANOTHER_DAY;
      if (away) real = typicalWeather(world.time);
      else Object.assign(real, evolve(real, real, hours));
      if (away !== elsewhere) {
        elsewhere = away;
        if (!away && world.weatherReport) real = { ...world.weatherReport.weather };
      }
      sinceReport += dt;
      if (sinceReport > 60 && !picture) sinceReport = 0, ask();

      const wish = world.weatherWish;
      if (jump || !!wish !== wished) hurry = 5;
      wished = !!wish;
      hurry = Math.max(hurry - dt, 0);
      const share = picture ? 1 : 1 - Math.exp(-dt * (wish || hurry > 0 ? 1.3 : 0.05));
      world.weather = approach(world.weather, wish ?? real, share);

      const now = world.weather;
      const swell = gust(air.clock.value, wish ? 1.45 : gustiness);
      const heading = ((now.windFrom + 180) * Math.PI) / 180 + swell.turn;
      const speed = now.windSpeed * swell.factor;
      wind.set(Math.sin(heading) * speed, -Math.cos(heading) * speed);
      shared.wind.value.copy(wind);
      shared.snowDepth.value = now.snowDepth;
      shared.snowCover.value = snowCover(now.snowDepth, now.temperature);
      shared.wetness.value = now.wetness;
      const { leaves, autumn } = foliage(world.time);
      shared.leaves.value = leaves;
      shared.autumn.value = autumn;

      air.lying.value = shared.snowCover.value * now.snowDepth;
      air.calm.value = world.settings.reducedMotion ? 1 : 0;
      steam.update(dt, wind, steaminess(now.temperature));
      // Only the real, present weather comes with a measured humidity.
      const humidity = wish || away ? undefined : world.weatherReport?.humidity;
      // Behind the first page it is a fair evening: snow and wet ground stay, but nothing falls and no mist lies.
      const { precipitation, intensity } = shownLight(world).weather;
      mist?.update(world.evening ? 0 : mistiness(now, world.time, humidity), picture ? 1 : 1 - Math.exp(-dt * 0.7));
      // Between buildings, at head height, the wind is about two thirds of the forecast's 10 m wind.
      air.update(dt, wind.multiplyScalar(0.65));
      const cold = shared.snowCover.value;
      const rain = precipitation === "rain" ? intensity : 0;
      fall.update(dt, precipitation, intensity, now.temperature);
      drift.update(cold, now.temperature, speed, precipitation === "snow" ? intensity : 0);
      splashes.update(rain, now.temperature > 0.5 ? cold * Math.min(now.temperature / 5, 1) : 0, now.wetness);
      fallen.update(dt, leaves, autumn, cold, now.wetness, now.cloudCover);
    },
  };
}
