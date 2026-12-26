import { BoxGeometry, BufferAttribute, BufferGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from "three/webgpu";
import frame from "../../../data/city/terrain.json";
import { shared } from "../world/shared";
import { viewFromUrl } from "../world/view";
import type { Module, World } from "../world/world";
import type { Block } from "./blocks";
import { createGround } from "./ground";
import { createHeaps } from "./heaps";
import { gridOf, Heights, TILE } from "./heights";
import type { Plan } from "./maker";
import { FIELDS, WIDTH } from "./shape";
import { slot, Stage } from "./stage";
import { Steps } from "./steps";
import type { Answer, Ask } from "./worker";

/*
 * Ground, curbs, steps, markings and street furniture.
 *
 * `worker.ts` does the slow work: it turns outlines into maps of distances and builds all models.
 * The page only copies finished pieces to the graphics card, a few milliseconds per frame.
 * `world.heightAt` and `world.snowAt` therefore never wait. Within about 120 m of the camera they
 * match the drawn ground to 3 cm. Elsewhere, and for a moment after a jump, `heightAt` is within
 * about 5 cm (10 cm on a curb) and `snowAt` is 0.
 */

/** Started with the page, so that it is done by the time the module is asked for. */
const worker = typeof Worker === "undefined" ? null : new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

export async function create(world: World): Promise<Module> {
  const ask = (question: Ask) => worker!.postMessage(question);
  const next = () => new Promise<Answer>((done, fail) => {
    worker!.addEventListener("message", ({ data }: MessageEvent<Answer>) => ("problem" in data ? fail(new Error(data.problem)) : done(data)), { once: true });
  });
  const perMetre = world.tier === "phone" ? 2 : 4;
  const grid = gridOf(world.terrain, frame);
  ask({ start: { frame, grid, perMetre } });
  const first = await next();
  if (!("plan" in first)) throw new Error("The streets worker did not start with its plan");
  const { plan } = first;

  const heights = new Heights(frame, grid, plan.noise, perMetre);
  heights.rough = plan.rough;
  heights.over = new Steps(plan.steps, heights).heightAt;
  world.heightAt = heights.heightAt;
  world.snowAt = (x, z) => heights.snowAt(x, z, shared.snowDepth.value);
  world.stalls.push(...plan.stalls.map(([x, z, heading]) => ({ x, z, heading })));
  world.lamps.push(...plan.lamps);
  world.posts.push(...plan.posts);
  world.solids.push(blocksMesh(plan.blocks));
  const loose = plan.loose.map((thing) => looseMesh(thing, world));
  world.solids.push(...loose);

  const ground = createGround(world, heights, frame, plan.tracks);
  const heaps = createHeaps(world, plan.heaps, heights);
  const stage = new Stage(world);
  /** Asked for and not here yet. */
  const pending = new Set<string>();
  const receive = (answer: Answer) => {
    if ("tile" in answer) {
      pending.delete(String(answer.tile));
      ground.receive(...answer.tile, answer.numbers, answer.floats);
    } else if ("chunk" in answer) {
      pending.delete(`chunk ${answer.chunk}${answer.near ? "+" : ""}`);
      stage.receive(answer);
    } else if ("problem" in answer) console.error(answer.problem);
  };

  // The ground under the person has to be exact from the first step.
  const [x, z] = viewFromUrl(new URLSearchParams(location.search))?.at ?? [world.player.x, world.player.z];
  const start = [0, -1, 1].flatMap((i) => [0, -1, 1].map((j): [number, number] => [Math.floor(x! / TILE) + i, Math.floor(z! / TILE) + j]));
  ask({ tiles: start, chunks: [] });
  for (let i = 0; i < start.length; i++) receive(await next());
  worker!.addEventListener("message", ({ data }: MessageEvent<Answer>) => receive(data));

  const update = () => {
    const tiles = ground.update();
    const chunks = stage.missing();
    const names = [...tiles.map(String), ...chunks.map((c) => `chunk ${c}`)];
    if (names.some((name) => !pending.has(name))) {
      pending.clear();
      for (const name of names) pending.add(name);
      ask({ tiles, chunks });
    }
    stage.update(2.5);
    heaps.update();
  };
  const debug: Record<string, unknown> = { heights, ground, stage };
  if (new URLSearchParams(location.search).has("check")) {
    const { check } = await import("./check");
    debug.check = (spots: [number, number][]) => check(world, ground, heights, spots, () => {
      update();
      return pending.size === 0;
    });
  }
  Object.assign(window, { streets: debug });
  return { objects: [...ground.objects, ...heaps.meshes, ...loose], update };
}

const UP = new Vector3(0, 1, 0);
const pose = (x: number, y: number, z: number, turn: number, w = 1, h = 1, d = 1) =>
  new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, turn), new Vector3(w, h, d));

/** All invisible obstacles as one mesh. */
function blocksMesh(blocks: Block[]): InstancedMesh {
  const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ visible: false }), blocks.length);
  blocks.forEach(([x, y, z, w, h, d, turn], i) => mesh.setMatrixAt(i, pose(x, y, z, turn, w, h, d)));
  mesh.userData.collider = "box";
  return mesh;
}

/** Copies of one light thing; the player module moves them when they are knocked over. */
function looseMesh({ part, mass, places }: Plan["loose"][number], world: World): InstancedMesh {
  const geometry = new BufferGeometry();
  for (const field of FIELDS) geometry.setAttribute(slot("tinted", field), new BufferAttribute(part[field], WIDTH[field], WIDTH[field] === 4));
  geometry.setIndex(new BufferAttribute(part.index, 1));
  const mesh = new InstancedMesh(geometry, world.material("tinted"), places.length);
  places.forEach(([x, y, z, turn], i) => mesh.setMatrixAt(i, pose(x, y, z, turn)));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData = { collider: "push", mass };
  return mesh;
}
