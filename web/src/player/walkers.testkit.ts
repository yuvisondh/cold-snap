import { existsSync, readFileSync } from "node:fs";
import { Mesh } from "three/webgpu";
import type { Building } from "../world/buildings";
import { Terrain } from "../world/terrain";
import { Obstacles } from "./obstacles";
import { Roofs } from "./roofs";
import { Walker, type Footing } from "./walker";
import { waysFrom, type PathFile } from "./ways";
import type { Ways } from "./walls";

/** The real campus without a browser, for checks. */
const data = new URL("../../../data/", import.meta.url);
const bytes = readFileSync(new URL("city/terrain.bin", data));
export const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
export const buildings: Building[] = JSON.parse(readFileSync(new URL("city/buildings.json", data), "utf8"));
export const roofs = new Roofs(buildings);

const file = process.env.PATHS ?? new URL("osm/paths.json", data);
export const paths: PathFile | null = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
export const campusWays: Ways = paths ? waysFrom(paths, JSON.parse(readFileSync(new URL("campus/places.json", data), "utf8"))) : { lines: [], doors: [] };

export async function campus(options: { heightAt?: Footing["heightAt"]; solids?: Mesh[]; posts?: [number, number, number][]; bare?: boolean; snow?: number; slip?: number } = {}) {
  const heightAt = options.heightAt ?? ((x: number, z: number) => terrain.heightAt(x, z));
  const source = { buildings: options.bare ? [] : buildings, solids: options.solids ?? [], posts: options.posts ?? [], heightAt };
  const obstacles = await Obstacles.load(source, campusWays, ["1371864"]);
  const footing: Footing = { heightAt, snowAt: () => options.snow ?? 0, slipAt: () => options.slip ?? 0, indoorsAt: (x, z) => !options.bare && roofs.at(x, z) !== null };
  return { obstacles, footing, walker: new Walker(obstacles, footing) };
}
