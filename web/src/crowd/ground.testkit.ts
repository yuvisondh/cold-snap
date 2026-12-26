import { readFileSync } from "node:fs";
import { makeNav } from "../nav";
import type { Building } from "../world/buildings";
import type { GroundKind, Surface } from "../world/ground";
import { CAMPUS } from "../world/world";

/** The campus without a browser: the same half-metre ground map as world/ground.ts, filled by hand. For tests only. */
const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(`../../../data/${file}`, import.meta.url), "utf8")) as T;
const KINDS: GroundKind[] = ["grass", "road", "paved", "sidewalk", "concrete", "path", "gravel", "water", "building"];
const SCALE = 2;
const cols = (CAMPUS.maxX - CAMPUS.minX) * SCALE;
const rows = (CAMPUS.maxZ - CAMPUS.minZ) * SCALE;

function draw(): Uint8Array {
  const grid = new Uint8Array(cols * rows);
  const fill = (kind: GroundKind, rings: (readonly number[])[][], z: number) => {
    const value = KINDS.indexOf(kind);
    const lines = rings.map((ring) => ring.map((p) => [(p[0]! - CAMPUS.minX) * SCALE, (p[z]! - CAMPUS.minZ) * SCALE] as const));
    const [top, bottom] = [Math.min(...lines.flat().map((p) => p[1])), Math.max(...lines.flat().map((p) => p[1]))];
    for (let row = Math.max(Math.floor(top), 0); row < Math.min(Math.ceil(bottom), rows); row++) {
      const y = row + 0.5;
      const cuts: number[] = [];
      for (const ring of lines) ring.forEach(([x, py], i) => {
        const [nx, ny] = ring[(i + 1) % ring.length]!;
        if (py <= y !== ny <= y) cuts.push(x + ((y - py) / (ny - py)) * (nx - x));
      });
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) grid.fill(value, row * cols + Math.max(Math.round(cuts[i]!), 0), row * cols + Math.min(Math.round(cuts[i + 1]!), cols));
    }
  };
  for (const survey of ["city/surfaces.json", "osm/surfaces.json"]) for (const s of read<Surface[]>(survey)) fill(s.kind, s.rings, 1);
  for (const { faces, over } of read<Building[]>("city/buildings.json")) if (over === undefined) for (const face of faces) fill("building", [face], 2);
  return grid;
}

const grid = draw();
export const kindAt = (x: number, z: number): GroundKind => {
  const [col, row] = [Math.floor((x - CAMPUS.minX) * SCALE), Math.floor((z - CAMPUS.minZ) * SCALE)];
  return col < 0 || row < 0 || col >= cols || row >= rows ? "grass" : KINDS[grid[row * cols + col]!]!;
};
export const nav = makeNav(read("osm/paths.json"));
export const placeIds = read<{ id: string }[]>("campus/places.json").map((p) => p.id);
