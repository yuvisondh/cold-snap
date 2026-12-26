import {
  Color, HemisphereLight, InstancedMesh, Line3, Mesh, MeshStandardNodeMaterial, Object3D, PerspectiveCamera, Scene, Vector2, Vector3, type DataTexture,
} from "three/webgpu";
import { attribute, float, fog, instanceIndex, mix, normalWorld, positionLocal, positionView, positionWorld, sin, smoothstep, step, texture, time, uv, vec2, vec3 } from "three/tsl";
import { SunLight } from "three/addons/lights/SunLight.js";
import { SunLightNode } from "three/addons/lights/SunLightNode.js";
import buildingsUrl from "../../../data/city/buildings.json?url";
import surfacesUrl from "../../../data/city/surfaces.json?url";
import terrainUrl from "../../../data/city/terrain.bin?url";
import { buildingGeometry, type Building } from "../world/buildings";
import { seeded } from "../world/random";
import { Terrain, type Rect } from "../world/terrain";
import { groundMaterial, paintSurfaces, type Surface } from "./ground";
import { cloudNoise, surfaceNoise } from "./noise";
import { cloudSky, HAZE, SUN } from "./sky";
import { growTree, leafTexture } from "./trees";

export interface Tier {
  /** Upper limit on rendered pixels, in millions. */
  megapixels: number;
  shadowSize: number;
  /** Trees within this many metres of the walk get full detail. */
  treeDetail: number;
  reflection: number;
  cloudScale: number;
  cloudSteps: number;
  cloudLightSteps: number;
  /** Ambient occlusion and temporal anti-aliasing. Off means 4x multisampling only. */
  effects: boolean;
}

export const TIERS: Record<"laptop" | "phone", Tier> = {
  laptop: { megapixels: 2.1, shadowSize: 2048, treeDetail: 25, reflection: 0.5, cloudScale: 0.5, cloudSteps: 24, cloudLightSteps: 3, effects: true },
  phone: { megapixels: 0.9, shadowSize: 1024, treeDetail: 10, reflection: 0.3, cloudScale: 0.3, cloudSteps: 12, cloudLightSteps: 1, effects: false },
};

const TREES = 200;
const BLOCK: Rect = { minX: -256, maxX: 256, minZ: -256, maxZ: 256 };
const WALK = [new Vector3(84, 0, -92), new Vector3(70, 0, -44), new Vector3(56, 0, 2), new Vector3(30, 0, 14)];
const CAMPUS: Rect = { minX: -1248, maxX: 600, minZ: -744, maxZ: 848 };

SunLight.registerNode(SunLightNode);

export async function buildScene(tier: Tier) {
  const [heights, buildings, surfaces] = await Promise.all([
    fetch(terrainUrl).then((r) => r.arrayBuffer()),
    fetch(buildingsUrl).then((r) => r.json() as Promise<Building[]>),
    fetch(surfacesUrl).then((r) => r.json() as Promise<Surface[]>),
  ]);
  const terrain = new Terrain(new Uint16Array(heights));
  const noise = surfaceNoise();
  const scene = new Scene();
  const haze = vec3(...HAZE);
  scene.fogNode = fog(haze, positionView.z.negate().mul(-0.0011).exp().oneMinus());

  const sun = new SunLight(new Color(1, 0.8, 0.58), 4.2);
  sun.position.copy(SUN);
  sun.castShadow = true;
  sun.shadow.mapSize.set(tier.shadowSize, tier.shadowSize);
  sun.shadow.camera.far = 220;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, new HemisphereLight(new Color(0.5, 0.66, 0.95), new Color(0.24, 0.21, 0.17), 1.5));

  // Ground: detailed near the test block, coarse further out.
  const { map, isGrass } = paintSurfaces(surfaces, buildings, BLOCK, 2048);
  const { material, mirror } = groundMaterial(map, noise, new Vector2(BLOCK.minX, BLOCK.minZ), 512, tier.reflection);
  const ground = new Mesh(terrain.geometry(BLOCK, 2), material);
  const farGround = new Mesh(terrain.geometry(CAMPUS, 8, BLOCK), new MeshStandardNodeMaterial({ color: new Color(0.13, 0.12, 0.07), roughness: 1 }));
  mirror.position.y = terrain.heightAt(60, -30);
  ground.receiveShadow = true;
  scene.add(ground, farGround, mirror);

  const walls = new Mesh(buildingGeometry(buildings), wallMaterial(noise));
  walls.castShadow = walls.receiveShadow = true;
  scene.add(walls);

  plantTrees(scene, terrain, isGrass, tier.treeDetail, noise);

  const skyScene = new Scene();
  const sky = cloudSky(cloudNoise(), tier.cloudSteps, tier.cloudLightSteps);
  skyScene.add(sky);

  const camera = new PerspectiveCamera(60, 1, 0.1, 2500);
  const look = [new Vector3(-20, 14, 20), new Vector3(0, 22, 50), new Vector3(-60, 14, 30), new Vector3(-90, 12, -90)];

  /** Places the camera along the fixed walk. `t` runs from 0 to 1, so every run sees the same frames. */
  const setView = (t: number) => {
    const s = Math.min(Math.max(t, 0), 0.9999) * (WALK.length - 1);
    const i = Math.floor(s);
    camera.position.lerpVectors(WALK[i]!, WALK[i + 1]!, s - i);
    camera.position.y = terrain.heightAt(camera.position.x, camera.position.z) + 1.7;
    camera.lookAt(new Vector3().lerpVectors(look[i]!, look[i + 1]!, s - i));
    sky.position.copy(camera.position);
  };
  setView(0);
  return { scene, skyScene, camera, setView };
}

function wallMaterial(noise: DataTexture) {
  const material = new MeshStandardNodeMaterial();
  const wall = attribute<"float">("wall", "float");
  const cell = uv().div(vec2(1.8, 3.9));
  const inside = cell.fract();
  const glass = step(0.12, inside.x).mul(step(inside.x, 0.88)).mul(step(0.28, inside.y)).mul(step(inside.y, 0.86)).mul(wall);
  const stain = texture(noise, uv().div(vec2(7, 31)));
  const grain = texture(noise, positionWorld.xz.add(positionWorld.y).div(3));
  const concrete = mix(vec3(0.34, 0.31, 0.27), vec3(0.5, 0.46, 0.4), stain.r).mul(grain.b.mul(0.25).add(0.85));
  const roof = vec3(0.16, 0.155, 0.15).mul(grain.r.mul(0.5).add(0.75));
  const pane = mix(vec3(0.02, 0.028, 0.035), vec3(0.06, 0.075, 0.085), texture(noise, cell.floor().div(37)).a);
  material.colorNode = mix(mix(roof, concrete, wall), pane, glass);
  material.roughnessNode = mix(float(0.92), float(0.12), glass);
  // A cheap sky reflection keeps glass from reading as black.
  material.emissiveNode = vec3(...HAZE).mul(glass).mul(normalWorld.z.mul(0.08).add(0.12));
  return material;
}

/** Poisson disk sampling: random positions that never crowd each other, kept on open grass. */
function plantTrees(scene: Scene, terrain: Terrain, isGrass: (x: number, z: number) => boolean, detail: number, noise: DataTexture) {
  const random = seeded(42);
  const spots: Vector2[] = [];
  for (let tries = 0; spots.length < TREES && tries < 40000; tries++) {
    const spot = new Vector2(40 + (random() - 0.5) * 300, -20 + (random() - 0.5) * 300);
    const room = [-1.5, 0, 1.5].every((d) => isGrass(spot.x + d, spot.y) && isGrass(spot.x, spot.y + d));
    if (room && spots.every((other) => other.distanceTo(spot) > 5)) spots.push(spot);
  }
  if (spots.length < TREES) throw new Error(`Only ${spots.length} of ${TREES} trees fit on the grass`);

  const barkMaterial = new MeshStandardNodeMaterial({ roughness: 0.95 });
  const marks = texture(noise, uv().mul(vec2(1, 2)).add(positionLocal.y.mul(0.7)));
  barkMaterial.colorNode = mix(vec3(0.42, 0.4, 0.33), vec3(0.07, 0.06, 0.05), smoothstep(0.56, 0.66, marks.g));
  const leafMaterial = new MeshStandardNodeMaterial({ map: leafTexture(), alphaTest: 0.5, side: 2, roughness: 0.7 });
  const phase = float(instanceIndex).mul(1.7);
  leafMaterial.positionNode = positionLocal.add(
    vec3(sin(time.mul(1.6).add(positionLocal.y).add(phase)), 0, sin(time.mul(1.3).add(positionLocal.x).add(phase))).mul(positionLocal.y.mul(0.006)),
  );

  const nearWalk = ({ x, y }: Vector2) =>
    WALK.slice(1).some((end, i) => new Line3(WALK[i]!, end).closestPointToPoint(new Vector3(x, 0, y), true, new Vector3()).distanceTo(new Vector3(x, 0, y)) < detail);
  const dummy = new Object3D();
  for (const far of [false, true]) {
    [11, 12, 13].forEach((seed, s) => {
      const shape = growTree(seed, far);
      const mine = spots.filter((spot, i) => i % 3 === s && nearWalk(spot) !== far);
      const bark = new InstancedMesh(shape.bark, barkMaterial, mine.length);
      const leaves = new InstancedMesh(shape.leaves, leafMaterial, mine.length);
      mine.forEach((spot, i) => {
        dummy.position.set(spot.x, terrain.heightAt(spot.x, spot.y), spot.y);
        dummy.rotation.y = random() * Math.PI * 2;
        dummy.scale.setScalar(0.75 + random() * 0.5);
        dummy.updateMatrix();
        bark.setMatrixAt(i, dummy.matrix);
        leaves.setMatrixAt(i, dummy.matrix);
      });
      for (const mesh of [bark, leaves]) {
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
      }
    });
  }
}
