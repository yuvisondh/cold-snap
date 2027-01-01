import { readFileSync } from "node:fs";
import { Mesh } from "three/webgpu";
import type { Place } from "../contracts";
import type { Barriers } from "../interiors/barriers";
import type { Plan } from "../interiors/plan";
import type { Building } from "../world/buildings";
import { Terrain } from "../world/terrain";
import { Obstacles } from "./obstacles";
import { Roofs } from "./roofs";
import { Walker, type Footing } from "./walker";
import { makeNav, type Fronts, type PathsFile } from "../nav";
import { doorsOutside, waysFrom } from "./ways";

/** The real campus without a browser, for checks. */
const data = new URL("../../../data/", import.meta.url);
const bytes = readFileSync(new URL("city/terrain.bin", data));
export const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
const city: Building[] = JSON.parse(readFileSync(new URL("city/buildings.json", data), "utf8"));
/** Without bridges the City drew with walls down to the street: people walk below them. */
export const buildings = city.filter((b) => b.over === undefined);
export const roofs = new Roofs(buildings);

export const paths: PathsFile = JSON.parse(readFileSync(new URL("osm/paths.json", data), "utf8"));
export const nav = makeNav(paths);
export const places: Place[] = JSON.parse(readFileSync(new URL("campus/places.json", data), "utf8"));
export const fronts: Fronts = JSON.parse(readFileSync(process.env.FRONTS ?? new URL("campus/fronts.json", data), "utf8"));
const campusWays = waysFrom(nav, places);
const doorsNear = doorsOutside(nav, places);

export async function campus(options: { heightAt?: Footing["heightAt"]; heapAt?: Footing["heapAt"]; solids?: Mesh[]; posts?: [number, number, number][]; bare?: boolean; buildings?: Building[]; replaced?: string[]; floorAt?: Footing["floorAt"]; walls?: Pick<Barriers, "between" | "near">; traffic?: Footing["traffic"]; interiors?: boolean; indoor?: Pick<Plan, "doors">; snow?: number; slip?: number } = {}) {
  const heightAt = options.heightAt ?? ((x: number, z: number) => terrain.heightAt(x, z));
  const source = { buildings: options.buildings ?? (options.bare ? [] : buildings), solids: options.solids ?? [], posts: options.posts ?? [], replaced: options.replaced, indoor: options.indoor, heightAt, terrain: { heightAt } };
  const obstacles = await Obstacles.load(source, campusWays, ["1371864"], options.interiors ? fronts : undefined);
  const footing: Footing = { heightAt, heapAt: options.heapAt, traffic: options.traffic, snowAt: () => options.snow ?? 0, slipAt: () => options.slip ?? 0, floorAt: options.floorAt ?? (() => null), roofedAt: (x, z) => !options.bare && !options.interiors && roofs.at(x, z) !== null, coveredAt: (x, y, z) => !options.bare && (roofs.at(x, z)?.top ?? -Infinity) > y + 0.5, doorsNear: options.bare ? undefined : doorsNear };
  if (options.walls) Object.assign(footing, { wallBetween: options.walls.between, wallsNear: options.walls.near });
  return { obstacles, footing, walker: new Walker(obstacles, footing) };
}
