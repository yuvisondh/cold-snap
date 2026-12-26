import { FloatType, Mesh, MeshBasicNodeMaterial, NearestFilter, OrthographicCamera, RenderTarget, Scene, type NodeMaterial, type Object3D } from "three/webgpu";
import { positionWorld, vec4 } from "three/tsl";
import type { World } from "../world/world";
import type { Heights } from "./heights";

/**
 * Compares the ground the graphics card draws with `heightAt`. Draws heights from above into a
 * number picture. Used by hand: open the page with `check` in the address and call `streets.check()`.
 */
export async function check(world: World, ground: { objects: Object3D[] }, heights: Heights, spots: [number, number][], settle: () => boolean, size = 40, pixels = 256) {
  const target = new RenderTarget(pixels, pixels, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter });
  const eye = world.camera.position.clone();
  const mesh = ground.objects.slice(0, 4) as Mesh[];
  const own = mesh[0]!.material as NodeMaterial;
  const plain = new MeshBasicNodeMaterial();
  plain.positionNode = own.positionNode;
  plain.colorNode = vec4(positionWorld.y, 1, 0, 1);
  plain.toneMapped = false;
  const scene = new Scene();
  const copies = mesh.map((m) => Object.assign(new Mesh(m.geometry, plain), { frustumCulled: false }));
  scene.add(...copies);
  const out = [];
  for (const [x, z] of spots) {
    world.camera.position.set(x, heights.base(x, z) + 1.7, z);
    world.camera.updateMatrixWorld();
    while (!settle()) await new Promise((done) => setTimeout(done, 20));
    for (let i = 0; i < 40; i++) settle();
    const camera = new OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 1, 400);
    camera.position.set(x, 200, z);
    camera.up.set(0, 0, -1);
    camera.lookAt(x, 0, z);
    world.renderer.setRenderTarget(target);
    world.renderer.setClearColor(0, 0);
    await world.renderer.renderAsync(scene, camera);
    world.renderer.setRenderTarget(null);
    const data = (await world.renderer.readRenderTargetPixelsAsync(target, 0, 0, pixels, pixels)) as Float32Array;
    const wide = data.length / pixels / 4;
    // WebGL reads pictures from the bottom up.
    const flipped = "isWebGLBackend" in world.renderer.backend;
    const errors: number[] = [];
    let holes = 0;
    let worst = { off: 0, x: 0, z: 0 };
    for (let r = 0; r < pixels; r++) {
      for (let c = 0; c < pixels; c++) {
        const i = ((flipped ? pixels - 1 - r : r) * wide + c) * 4;
        const px = x + ((c + 0.5) / pixels - 0.5) * size;
        const pz = z + ((r + 0.5) / pixels - 0.5) * size;
        if (!data[i + 1]) {
          holes++;
          continue;
        }
        const s = heights.sample(px, pz)!;
        // Curb stones cover the level change, steps cover the pit below them, buildings their inside.
        if ((s.curb > 0.04 && Math.abs(s.low) < 0.3) || s.sink > 0.004 || s.wall < 0.3) continue;
        const off = Math.abs(data[i]! - heights.heightAt(px, pz));
        errors.push(off);
        if (off > worst.off) worst = { off, x: px, z: pz };
      }
    }
    errors.sort((a, b) => a - b);
    const at = (share: number) => Number((errors[Math.floor(errors.length * share)] ?? 0).toFixed(4));
    out.push({ x, z, holes, middle: at(0.5), most: at(0.99), worst: { off: Number(worst.off.toFixed(3)), x: Number(worst.x.toFixed(2)), z: Number(worst.z.toFixed(2)) } });
  }
  world.camera.position.copy(eye);
  target.dispose();
  return out;
}
