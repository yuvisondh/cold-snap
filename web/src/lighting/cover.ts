import { DepthTexture, DoubleSide, FloatType, InstancedMesh, MeshBasicNodeMaterial, NearestFilter, NoBlending, OrthographicCamera, RGFormat, type InstancedBufferGeometry, type Material, type Mesh, type Object3D, type Scene, type WebGPURenderer } from "three/webgpu";
import { Discard, float, Fn, positionWorld, texture, vec2, vec4 } from "three/tsl";
import { CAMPUS } from "../world/world";
import { COLS, mapUv, ROWS, type CampusMap } from "./campus";
import { aside, target, type Float, type Vec2 } from "./gpu";

/** Metres of headroom that make something a roof to stand under. */
const HEADROOM = 2.2;
const NONE = 9000;

/**
 * Undersides of canopies, bridges and platform roofs, seen once from below. The campus map only knows roofs from above,
 * and would leave the ground under a canopy as bright as an open field.
 */
export class Cover {
  private readonly depth = new DepthTexture(COLS, ROWS, FloatType);
  /** Red: the height of the lowest underside. Green: 1 where there is one. */
  private readonly made = target("cover", COLS, ROWS, { format: RGFormat, depthBuffer: true, depthTexture: this.depth, minFilter: NearestFilter, magFilter: NearestFilter });
  private readonly material = new MeshBasicNodeMaterial({ side: DoubleSide, blending: NoBlending });
  private readonly camera: OrthographicCamera;

  constructor(campus: CampusMap) {
    const { minX, maxX, minZ, maxZ } = CAMPUS;
    const [wide, deep] = [(maxX - minX) / 2, (maxZ - minZ) / 2];
    this.camera = new OrthographicCamera(-wide, wide, deep, -deep, 0, 400);
    this.camera.position.set((minX + maxX) / 2, -100, (minZ + maxZ) / 2);
    this.camera.up.set(0, 0, 1);
    this.camera.lookAt(this.camera.position.x, 0, this.camera.position.z);
    // Buildings and the station throw shadows from plain shapes on this layer.
    this.camera.layers.set(1);
    this.camera.updateMatrixWorld();
    this.material.name = "Lighting / cover";
    this.material.fragmentNode = Fn(() => {
      const ground = campus.map.sample(mapUv(positionWorld.xz)).level(float(0)).a;
      Discard(positionWorld.y.lessThan(ground.add(HEADROOM)));
      return vec4(positionWorld.y, 1, 0, 1);
    })();
  }

  draw(renderer: WebGPURenderer, scene: Scene): void {
    const { overrideMaterial } = scene;
    scene.overrideMaterial = this.material;
    aside(renderer, () => {
      renderer.setRenderObjectFunction(((object: Object3D, on: Scene, camera: never, geometry: InstancedBufferGeometry, material: Material, ...rest: never[]) => {
        // Trees, people and cars come and go, or let light through.
        if (!object.castShadow || !(object as Mesh).isMesh || object instanceof InstancedMesh || geometry.isInstancedBufferGeometry) return;
        (renderer.renderObject as (...all: unknown[]) => void)(object, on, camera, geometry, material, ...rest);
      }) as never);
      renderer.setRenderTarget(this.made);
      renderer.render(scene, this.camera);
    });
    scene.overrideMaterial = overrideMaterial;
    // Drawn only once, so nobody asks for it again.
    this.depth.dispose();
  }

  /** Height of the lowest roof one could stand under, or something far up in the sky. */
  above(xz: Vec2): Float {
    const place = mapUv(xz);
    const seen = texture(this.made.texture).sample(vec2(place.x, place.y.oneMinus())).level(float(0));
    return seen.g.greaterThan(0.5).select(seen.r, NONE) as unknown as Float;
  }

  dispose(): void {
    this.made.dispose();
    this.material.dispose();
  }
}
