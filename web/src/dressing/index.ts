import { BoxGeometry, BufferAttribute, BufferGeometry, InstancedMesh, Matrix4, type Mesh, MeshBasicMaterial, Quaternion, Vector3 } from "three/webgpu";
import type { Block } from "../streets/blocks";
import { FIELDS, WIDTH } from "../streets/shape";
import { slot } from "../streets/stage";
import type { Module, World } from "../world/world";
import { createCloth } from "./cloth";
import type { Plan } from "./maker";
import { Stage } from "./stage";
import type { Answer, Ask } from "./worker";

/*
 * What people sit on, lean on, lock bikes to and walk round: seats, bins, racks, rails, fences, flags,
 * sculptures and small traces of use. Everything has a position in data/osm/dressing.json (from the map)
 * or data/city/dressing.json (from photographs, or by rule).
 *
 * `worker.ts` loads that data and builds all models, so the page starts without waiting for any of it.
 * Obstacles, seats and lamps are added to `world` when the worker has placed them, a moment later.
 */

/** Milliseconds per frame for putting finished squares in place. */
const BUDGET = 1.5;

export async function create(world: World): Promise<Module> {
  if (typeof Worker === "undefined") return {};
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const ask = (wish: Ask) => worker.postMessage(wish);
  let stage: Stage | null = null;
  let asked = "";

  worker.addEventListener("message", ({ data }: MessageEvent<Answer>) => {
    if ("plan" in data) stage = settle(world, data.plan);
    else if ("chunk" in data) stage?.receive(data);
    else console.error(data.problem);
  });

  return {
    update() {
      if (!stage) return;
      const wish = stage.missing();
      const now = wish.join(" ");
      if (now !== asked) {
        asked = now;
        if (wish.length) ask(wish);
      }
      stage.update(BUDGET);
    },
  };
}

/** Adds a mesh that was made after the start. */
function show(world: World, mesh: Mesh): void {
  mesh.userData.module = "dressing"; // For qa/cost.mjs.
  world.scene.add(mesh);
}

/** Tells the other modules what stands where. */
function settle(world: World, plan: Plan): Stage {
  world.posts.push(...plan.posts);
  world.lamps.push(...plan.lamps);
  world.seats.push(...plan.seats);
  if (plan.blocks.length) world.solids.push(blocksMesh(plan.blocks));
  for (const thing of plan.loose) {
    const mesh = looseMesh(thing, world);
    world.solids.push(mesh);
    show(world, mesh);
  }
  if (plan.hangings.length) show(world, createCloth(world, plan.hangings));
  const stage = new Stage(world, new Set(plan.chunks), new Set(plan.tall), (mesh) => show(world, mesh));
  Object.assign(window, { dressing: { stage, plan } });
  return stage;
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
