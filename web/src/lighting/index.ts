import { AgXToneMapping, DirectionalLight, HemisphereLight, PCFShadowMap } from "three/webgpu";
import { shared } from "../world/shared";
import type { Module, World } from "../world/world";
import { Clouds } from "./clouds";
import { Sky, type Daylight } from "./daylight";
import { light } from "./light";
import { SkyView } from "./sky";

export async function create(world: World): Promise<Module> {
  const { renderer, scene, camera } = world;
  renderer.toneMapping = AgXToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const sun = new DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.1;
  Object.assign(sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, far: 600 });
  const hemi = new HemisphereLight(0xa9c8ff, 0x5a5040, 1);
  const sky = new Sky();
  const clouds = new Clouds(1024, 16, 40, 4);
  const view = new SkyView(clouds, 512);
  let day: Daylight | null = null;
  let n = 0;
  return {
    objects: [sun, sun.target, hemi, view.mesh],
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
        sun.color.fromArray(day.sunColour);
        hemi.color.fromArray(day.skyLight);
        hemi.groundColor.fromArray(day.groundLight);
        renderer.toneMappingExposure = day.exposure;
      }
      clouds.drift(dt);
      sun.target.position.copy(camera.position);
      sun.position.copy(shared.sunDirection.value).multiplyScalar(300).add(camera.position);
      view.mesh.position.copy(camera.position);
    },
    render() {
      clouds.update(renderer, n < 8);
      view.update(renderer);
      renderer.render(scene, camera);
    },
  };
}
