import { AgXToneMapping, Vector3 } from "three/webgpu";
import { shared } from "../world/shared";
import type { Module, World } from "../world/world";
import { Bounce } from "./bounce";
import { CampusLight } from "./campus-light";
import { CampusMap } from "./campus";
import { Clouds } from "./clouds";
import { Sky, type Daylight } from "./daylight";
import { aside } from "./gpu";
import { light } from "./light";
import { Shadows } from "./shadows";
import { SkyView } from "./sky";

export async function create(world: World): Promise<Module> {
  const { renderer, scene, camera } = world;
  renderer.toneMapping = AgXToneMapping;
  const sky = new Sky();
  const clouds = new Clouds(1024, 16, 40, 4);
  const view = new SkyView(clouds, 512);
  const map = new CampusMap(world);
  const bounce = new Bounce(map, view);
  const shadows = new Shadows({ radii: [14, 60, 260], size: 2048, every: [1, 2, 8], search: 6, taps: 8 }, map);
  const sun = new CampusLight({ sky: view, clouds, shadows, bounce });
  let day: Daylight | null = null;
  let n = 0;
  return {
    objects: [sun, view.mesh],
    update(dt) {
      if (!day || n++ === 3) {
        day = sky.at(world.time, world.weather);
        view.load(sky);
        shared.sunDirection.value.fromArray(day.source.direction);
        light.sun.value.fromArray(day.sun.direction);
        light.moon.value.fromArray(day.moon.direction);
        light.moonLit.value = day.moon.lit;
        light.opening.value = day.opening;
        light.starTurn.value = day.starTurn;
        light.cover.value = world.weather.cloudCover;
        for (const k of ["clearSun", "lowCloudSun", "highCloudSun", "cloudShade"] as const) light[k].value.fromArray(day[k]);
        for (const k of ["sunColour", "skyLight", "groundLight", "haze"] as const) shared[k].value.fromArray(day[k]);
        shared.night.value = day.night;
        renderer.toneMappingExposure = day.exposure;
        n = Math.max(n, 1);
        if (n > 1) aside(renderer, () => map.shine(renderer, day!.source.direction));
        bounce.refresh(true);
      }
      clouds.drift(dt);
      view.mesh.position.copy(camera.position);
    },
    render() {
      clouds.update(renderer, n < 8);
      view.update(renderer);
      bounce.update(renderer, n === 10 ? 192 : 1);
      shadows.update(renderer, scene, camera.getWorldPosition(new Vector3()), shared.sunDirection.value, n < 10);
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    },
  };
}
