import { BoxGeometry, BufferAttribute, BufferGeometry, InstancedMesh, Matrix4, type Mesh, MeshBasicMaterial, Quaternion, Vector3 } from "three/webgpu";
import { calgary } from "../crowd/schedule";
import type { Block } from "../streets/blocks";
import { FIELDS, WIDTH } from "../streets/shape";
import { slot } from "../streets/stage";
import type { Module, World } from "../world/world";
import { createCloth } from "./cloth";
import type { Plan, Stock } from "./maker";
import { isOut, seasonOf, type When } from "./season";
import { Stage } from "./stage";
import type { Answer, Ask } from "./worker";

/*
 * What people sit on, lean on, lock bikes to and walk round: seats, bins, racks, rails, fences, flags,
 * sculptures and small traces of use. Everything has a position in data/osm/dressing.json (from the map)
 * or data/city/dressing.json (from photographs, or by rule).
 *
 * `worker.ts` loads that data and builds all models, so the page starts without waiting for any of it.
 * Obstacles, seats and lamps are added to `world` when the worker has placed them, a moment later.
 * Some things are only out in winter or in the warm half of the year, see season.ts; they follow `world.time`.
 */

/** Milliseconds per frame for putting finished squares in place. */
const BUDGET = 1.5;

export async function create(world: World): Promise<Module> {
  if (typeof Worker === "undefined") return {};
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: world.tier });
  const ask = (wish: Ask) => worker.postMessage(wish);
  const stage = new Stage(world, (mesh) => show(world, mesh));
  let asked = "";
  let turn = (): void => {};
  let looked = NaN;

  worker.addEventListener("message", ({ data }: MessageEvent<Answer>) => {
    if ("plan" in data) {
      turn = settle(world, data.plan, stage);
      turn();
    } else if ("wish" in data) stage.receive(data);
    else console.error(data.problem);
  });

  return {
    update() {
      // The date only matters by the hour, and the time of day can be dragged.
      if (!(Math.abs(world.time - looked) < 3_600_000)) {
        looked = world.time;
        const season = seasonOf(calgary(looked));
        if (season !== stage.season) {
          stage.season = season;
          turn();
        }
      }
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

/** Tells the other modules what stands where. Returns what to call when the season changes. */
function settle(world: World, plan: Plan, stage: Stage): () => void {
  world.posts.push(...plan.posts);
  world.clutter.push(...plan.clutter);
  world.lamps.push(...plan.lamps);
  world.seats.push(...plan.seats);
  const solid = ({ blocks, loose }: Stock): Mesh[] => {
    const light = loose.map((thing) => looseMesh(thing, world));
    for (const mesh of light) show(world, mesh);
    const all = blocks.length ? [blocksMesh(blocks), ...light] : light;
    world.solids.push(...all);
    return all;
  };
  solid(plan);
  const parts = (Object.entries(plan.out) as [When, Stock][]).map(([when, stock]) => ({ when, stock, meshes: solid(stock), here: false }));
  if (plan.hangings.length) show(world, createCloth(world, plan.hangings));
  stage.place(plan);
  Object.assign(window, { dressing: { stage, plan } });
  return () => {
    for (const part of parts) {
      const here = isOut(part.when, stage.season);
      for (const mesh of part.meshes) {
        mesh.userData.away = !here;
        mesh.visible = here;
      }
      if (here === part.here) continue;
      part.here = here;
      if (here) world.seats.push(...part.stock.seats);
      else {
        const gone = new Set(part.stock.seats);
        world.seats.splice(0, Infinity, ...world.seats.filter((seat) => !gone.has(seat)));
      }
    }
  };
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
