import { ACESFilmicToneMapping, DirectionalLight, HemisphereLight, PCFShadowMap } from "three/webgpu";
import { shared } from "../world/shared";
import type { Module, World } from "../world/world";

/** Stand-in light: one fixed sun and sky. */
export async function create(world: World): Promise<Module> {
  const { renderer, scene, camera } = world;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const sun = new DirectionalLight(0xffe2bd, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.1;
  Object.assign(sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, far: 600 });
  renderer.setClearColor(shared.haze.value);
  return {
    objects: [sun, sun.target, new HemisphereLight(0xa9c8ff, 0x5a5040, 1.4)],
    update() {
      sun.target.position.copy(camera.position);
      sun.position.copy(shared.sunDirection.value).multiplyScalar(300).add(camera.position);
    },
    render: () => renderer.render(scene, camera),
  };
}
