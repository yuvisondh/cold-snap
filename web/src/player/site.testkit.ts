import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { BoxGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Quaternion, Vector3 } from "three/webgpu";
import frame from "../../../data/city/terrain.json";
import { Maker as Dresser, type Dressing } from "../dressing/maker";
import { Barriers } from "../interiors/barriers";
import { Lines } from "../interiors/lines";
import { Floors, type Plan } from "../interiors/plan";
import { Shell } from "../interiors/shell";
import { solidsOf } from "../interiors/solids";
import type { Block } from "../streets/blocks";
import { heapHeights } from "../streets/heaps";
import { gridOf, type CityStreets, type MappedStreets, type Tracks } from "../streets/heights";
import { Maker } from "../streets/maker";
import { plazaGeometry } from "../streets/plaza";
import { Tiles, type Door } from "../streets/tiles";
import { buildStation } from "../vehicles/station";
import { redLine, trackPieces } from "../vehicles/track";
import { PersonCamera } from "./camera";
import { underOf } from "./footing";
import { campus, paths, places, terrain } from "./walkers.testkit";

/** The campus as the page has it, without a browser: real ground, stairs, furniture, rooms and the station. */
const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../../data/${path}`, import.meta.url), "utf8"));
const city = read<CityStreets>("city/streets.json");
const mapped = read<MappedStreets>("osm/streets.json");
const grid = gridOf(terrain, frame);
const tiles = new Tiles(city, mapped, read<Tracks>("osm/rail.json"), [], read<(Door & { kind: string })[]>("osm/openings.json").filter((o) => o.kind === "door"));
const streets = new Maker(city, mapped, tiles, frame, grid, 4);
const dressing = new Dresser([read<Dressing>("city/dressing.json"), read<Dressing>("osm/dressing.json")], mapped, frame, grid).plan();
const kerbs = streets.plan(new Int8Array(0));
export const plan = read<Plan>("osm/indoor.json");
export const floors = new Floors(plan.pieces);
export const walls = new Barriers(plan);
const shell = new Shell(plan, floors, { ground: terrain.heightAt.bind(terrain), names: new Map(places.map((p) => [p.id, p.name])), simple: false, slush: () => 0, lines: new Lines(paths) });
/** The furniture that stops people. */
export const things = [...shell.blocks()];

const UP = new Vector3(0, 1, 0);
function boxes(blocks: Block[]): InstancedMesh {
  const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), blocks.length);
  blocks.forEach(([x, y, z, w, h, d, turn], i) => mesh.setMatrixAt(i, new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, turn), new Vector3(w, h, d))));
  return mesh;
}
export const heightAt = streets.heights.heightAt;
// The stones of the tracks lie in a trench of the drawn ground.
const land = terrain.heightAt.bind(terrain);
const { north, south, crossovers } = redLine(land);
const lasting = [
  boxes(kerbs.blocks), boxes(dressing.blocks), ...solidsOf(plan, things),
  new Mesh(plazaGeometry()), new Mesh(buildStation(heightAt, "laptop").solid.surfaceGeometry()),
  ...trackPieces(north, south, crossovers, land, "laptop").map(({ ballast }) => new Mesh(ballast.surfaceGeometry())),
];

/** Everything solid at a time of the year. Salt boxes stand at doors in winter, chairs and tables on the plazas in the warm months. */
const solidsIn = (when: "winter" | "warm") => [...lasting, boxes(dressing.out[when].blocks)];

/** Ploughed snow: x, z and radius. */
export const heaps = [...city.heaps, ...mapped.heaps];
/** Metres of ploughed snow on the ground. */
export const heapAt = heapHeights(heaps, heightAt, (x, z) => streets.heights.base(x, z));

/** A person and the camera behind them on the whole campus, with `snow` metres of snow on the lawns. */
export async function site(snow: number) {
  const { heights } = streets;
  const snowAt = (x: number, z: number) => heights.snowAt(x, z, snow);
  /** Without snow there are no heaps. */
  const heapHere = (x: number, z: number) => (snow ? heapAt(x, z, snow) : 0);
  const heaped = (x: number, z: number) => heightAt(x, z) + heapHere(x, z);
  /** Top of whatever covers the ground. */
  const topAt = (x: number, z: number) => heightAt(x, z) + Math.max(snowAt(x, z), heapHere(x, z));
  const { walker, obstacles, footing } = await campus({ heightAt: heaped, heapAt: heapHere, solids: solidsIn(snow ? "winter" : "warm"), posts: [...kerbs.posts, ...dressing.posts], interiors: true, indoor: plan, floorAt: floors.floorAt, walls });
  footing.snowAt = snowAt;
  footing.surveyAt = land;
  const camera = new PerspectiveCamera(54, 16 / 9, 0.1, 6000);
  const view = new PersonCamera(camera, () => obstacles, underOf(footing));

  /** What stands between the camera and the person's chest, or null. Works on its own, without the camera's own checks. */
  const between = (): string | null => {
    const from = new Vector3(walker.x, walker.y + 1.25, walker.z);
    const way = camera.position.clone().sub(from);
    const length = way.length();
    const at = (d: number) => from.clone().addScaledVector(way, d / length);
    // Both ends may lie on different sides of a door: rooms count inside, outer walls outside.
    const roomed = (p: Vector3) => [0.4, 1.2, 2, 2.8].some((down) => floors.floorAt(p.x, p.z, p.y - down) !== null);
    let start = 0;
    let within = walker.indoors;
    const wall = (to: number): string | null => {
      const p = at(start);
      const ray = new RAPIER.Ray(p, way.clone().divideScalar(length));
      const hit = obstacles["physics"].castRay(ray, to - start, false, undefined, ((0x7fff << 16) | (within ? 4 | 64 : 1 | 4)) >>> 0);
      return hit ? (within ? "room or furniture" : "wall or furniture") : null;
    };
    for (let d = 0.2; d < length; d += 0.2) {
      const p = at(d);
      const now = roomed(p);
      if (!now && !within && p.y < topAt(p.x, p.z)) return "ground or snow";
      if (now === within) continue;
      const hit = wall(d);
      if (hit) return hit;
      [start, within] = [d, now];
    }
    return wall(length);
  };
  return { walker, obstacles, footing, camera, view, heightAt, between };
}
