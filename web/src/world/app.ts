import { WebGPURenderer } from "three/webgpu";
import { create as buildings } from "../buildings";
import { create as crowd } from "../crowd";
import { create as distance } from "../distance";
import { create as dressing } from "../dressing";
import { create as interiors } from "../interiors";
import { create as lighting } from "../lighting";
import { create as materials } from "../materials";
import { create as nature } from "../nature";
import { create as player } from "../player";
import { create as sound } from "../sound";
import { create as streets } from "../streets";
import { create as ui } from "../ui";
import { create as vehicles } from "../vehicles";
import { create as weather } from "../weather";
import { repairLoss } from "./lost";
import { tellUploads } from "./upload";
import { applyOpening, applyView, viewFromUrl } from "./view";
import { createWorld, type Module, type World } from "./world";

type Create = (world: World) => Promise<Module>;

/** Load order matters: looks and light first, then the place, then who and what is in it. */
const MODULES: Record<string, Create> = {
  materials, lighting, weather, buildings, interiors, streets, dressing, nature, vehicles, player, crowd, ui, distance,
  sound,
};

/** `stopped` is called when 3D ends for good, because the graphics chip went away twice. */
export async function start(canvas: HTMLCanvasElement, stopped = () => {}): Promise<void> {
  const query = new URLSearchParams(location.search);
  const only = query.get("only")?.split(",");
  const tier = query.get("tier") === "phone" || (!query.has("tier") && matchMedia("(pointer: coarse)").matches) ? "phone" : "laptop";

  // Reversed depth keeps roofs apart from the ground 8 km away, while hands and door frames may still be 10 cm away.
  // Only finished pictures reach the canvas, so it needs no depth of its own.
  const renderer = new WebGPURenderer({ canvas, depth: false, forceWebGL: query.get("backend") === "webgl", powerPreference: "high-performance", reversedDepthBuffer: true });
  repairLoss(renderer, stopped);
  await renderer.init();
  tellUploads(renderer);
  renderer.info.autoReset = false;
  const world = await createWorld(renderer, tier);
  let view = viewFromUrl(query);

  const running: Module[] = [];
  for (const [name, create] of Object.entries(MODULES)) {
    // Materials and lighting always run, because nothing can be seen without them.
    if (only && !only.includes(name) && name !== "materials" && name !== "lighting") continue;
    const module = await create(world);
    for (const object of module.objects ?? []) {
      object.userData.module = name; // For qa/cost.mjs.
      world.scene.add(object);
    }
    running.push(module);
  }

  /** Paused, with the last picture drawn. */
  let resting = false;
  const megapixels = tier === "phone" ? 0.9 : 2.1;
  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt((megapixels * 1e6) / (innerWidth * innerHeight))));
    renderer.setSize(innerWidth, innerHeight);
    world.camera.aspect = innerWidth / innerHeight;
    world.camera.updateProjectionMatrix();
    resting = false;
  };
  addEventListener("resize", resize);
  resize();

  const move = (dt: number) => {
    if (view) applyView(world, view);
    for (const module of running) module.update?.(dt);
    if (view) applyView(world, view);
    else if (world.opening) applyOpening(world, world.opening);
  };
  // Once everything stands in its place, what the first pictures need is built, many things at a time. Left to the
  // pictures it would be one after the other, and what comes into view later would stop somebody who is walking.
  move(1 / 60);
  await world.prepare(world.scene);

  let chip = (renderer.backend as { device?: GPUDevice }).device?.queue;
  /** Pictures of a changing light that the chip has not finished. */
  let ahead = 0;
  let last = performance.now();
  let frames = 0;
  renderer.setAnimationLoop((now: number) => {
    const elapsed = now - last;
    // A dozen of them at once would lie before the chip and then stop the page for a third of a second. Only below the first
    // page do they wait for it: for somebody who is walking that wins nothing.
    if (world.covered && world.settling && chip && ahead > 1) {
      if (elapsed < 500) return;
      // A browser that does not say when the chip is done is never waited for again.
      chip = undefined;
    }
    last = now;
    world.time += elapsed;
    // A paused campus costs nothing: its last picture stays until somebody goes on.
    if (world.paused && resting) return;
    resting = world.paused && frames >= 60;
    move(Math.min(elapsed / 1000, 0.1));
    renderer.info.reset();
    for (const module of running) module.render?.();
    if (world.covered && world.settling && chip) {
      ahead++;
      void chip.onSubmittedWorkDone().then(() => ahead--);
    }
    if (++frames === 60) document.body.dataset.ready = "true";
  });
  /** The next picture in the same page, for qa/shot.mjs. The season's own weather comes first, so nothing is left of the last one. */
  const show = (options: string) => {
    const next = viewFromUrl(new URLSearchParams(options))!;
    next.time ??= Date.now();
    view = { ...next, weather: null };
    world.weatherWish = null;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      view = next;
      frames = 0;
    }));
    delete document.body.dataset.ready;
  };
  Object.assign(window, { world, show });
}
