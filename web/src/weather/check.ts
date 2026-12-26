import { FloatType, NearestFilter, NoBlending, NodeMaterial, PerspectiveCamera, RenderTarget, Scene, Vector2, WebGPURenderer, type Node } from "three/webgpu";
import { float, instanceIndex, positionGeometry, uniform, varying, vec2, vec4 } from "three/tsl";
import { CAMPUS, createWorld } from "../world/world";
import { Air, cards, type F } from "./air";
import { Cover } from "./cover";
import { fallPlace } from "./fall";

/*
 * Runs the real particle shader and reads every particle's place back from the graphics chip.
 * Started by check.mjs. Nothing on the site loads this.
 */
const SIDE = 200;
const COUNT = SIDE * SIDE;

async function check(): Promise<string[]> {
  const forceWebGL = new URLSearchParams(location.search).get("backend") === "webgl";
  const renderer = new WebGPURenderer({ canvas: document.getElementById("view") as HTMLCanvasElement, forceWebGL });
  await renderer.init();
  const world = await createWorld(renderer, "laptop");
  const cover = new Cover(world.terrain, world.buildings, CAMPUS, 1);
  const air = new Air(world, cover);
  const [dropped, raining] = [uniform(0), uniform(0)];
  const { at, before, visible } = fallPlace(air, dropped as unknown as F, raining as unknown as F);

  const target = new RenderTarget(SIDE, SIDE, { type: FloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  // Particle number i is written to pixel i.
  const reader = (value: Node<"vec4">) => {
    const material = new NodeMaterial();
    material.blending = NoBlending;
    material.depthTest = material.depthWrite = false;
    const pixel = vec2(instanceIndex.mod(SIDE).toFloat(), instanceIndex.div(SIDE).toFloat()).add(positionGeometry.xy).add(0.5);
    material.vertexNode = vec4(pixel.div(SIDE).mul(2).sub(1), 0.5, 1);
    material.colorNode = float(0);
    material.outputNode = varying(value);
    const scene = new Scene();
    scene.add(cards(material, COUNT));
    return scene;
  };
  const [places, pasts] = [reader(vec4(at, visible) as Node<"vec4">), reader(vec4(before, visible) as Node<"vec4">)];
  const camera = world.camera as PerspectiveCamera;
  const read = async (scene: Scene) => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    return (await renderer.readRenderTargetPixelsAsync(target, 0, 0, SIDE, SIDE)) as Float32Array;
  };

  const lines: string[] = [];
  const roof = world.places.find((p) => p.id === "ICT")!;
  const spots: [string, number, number, number][] = [
    ["mall", 36, 24, 1.7], ["inside ICT", roof.x, roof.z, 1.7], ["tower foot", 100, 32, 1.7], ["student centre", -135, 33, 1.7], ["aerial", 250, 250, 140],
  ];
  for (const [name, x, z, height] of spots) for (const rain of [0, 1]) for (const speed of [1, 16]) {
    camera.position.set(x, world.terrain.heightAt(x, z) + height, z);
    camera.lookAt(x - 30, world.terrain.heightAt(x, z) + 6, z + 20);
    camera.updateMatrixWorld();
    raining.value = rain;
    const wind = new Vector2(speed * 0.8, speed * 0.6);
    let last: Float32Array | null = null;
    let [shown, low, broken, astray, worst] = [0, 0, 0, 0, 0];
    for (let frame = 0; frame < 4; frame++) {
      dropped.value += (rain ? 7.6 : 1.25) / 60;
      air.update(1 / 60, wind);
      const now = await read(places);
      const past = await read(pasts);
      for (let i = 0; i < now.length; i += 4) {
        const [px, py, pz, seen] = [now[i]!, now[i + 1]!, now[i + 2]!, now[i + 3]!];
        if (!Number.isFinite(px + py + pz + seen)) { broken++; continue; }
        if (last) {
          // `before` must be where the particle really was, unless it wrapped to the other side of its box.
          const gap = Math.hypot(past[i]! - last[i]!, past[i + 1]! - last[i + 1]!, past[i + 2]! - last[i + 2]!);
          if (gap > 0.03 && gap < 5) astray++;
        }
        if (seen <= 0.004) continue;
        shown++;
        const under = cover.topAt(px, pz) - py;
        worst = Math.max(worst, under);
        // Heights are stored to about 6 cm at the top of the tower, and a point on a cell border may round either way.
        if (under > 0.07 && [-0.01, 0.01].every((d) => cover.topAt(px + d, pz + d) - py > 0.07 && cover.topAt(px + d, pz - d) - py > 0.07)) low++;
      }
      last = now;
    }
    const good = broken === 0 && low === 0 && astray < COUNT * 0.003 && shown > 2000;
    lines.push(`${good ? "ok  " : "FAIL"} ${name}, ${rain ? "rain" : "snow"}, wind ${speed}: ${shown / 4} shown, ${low} below a roof or the ground (deepest ${worst.toFixed(2)} m), ${broken} broken, ${astray} with wrong motion`);
  }
  return lines;
}

check().then((lines) => Object.assign(window, { lines }), (error: unknown) => Object.assign(window, { lines: [`FAIL ${error instanceof Error ? error.stack : String(error)}`] }));
