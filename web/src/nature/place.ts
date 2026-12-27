import { seeded } from "../world/random";
import { patchy } from "./grass";
import type { Library } from "./plants";

/** A plant or boulder standing on campus. */
export interface Plant {
  x: number;
  y: number;
  z: number;
  /** Position in the library's `names`, which start like `kinds` of data/city/trees.json. */
  kind: number;
  shape: number;
  /** Metres. */
  height: number;
  spread: number;
  trunk: number;
  /** Turn in radians, and how much the shape is stretched sideways and upwards. */
  turn: number;
  wide: number;
  tall: number;
  /** Random number 0 to 1 that makes this one its own. */
  luck: number;
  /** How far away this one still deserves detail, compared with a tall tree. */
  importance: number;
  evergreen: boolean;
}

/** data/city/trees.json: x, z, kind, height, spread, trunk radius (0 for shrubs and rocks). */
export interface TreeFile {
  kinds: string[];
  rows: [number, number, number, number, number, number][];
}

/** data/osm/planting.json: what photos show instead. The seventh number is how far below the bank a reed stands. */
export interface PlantingFile {
  gone: number[];
  rounds: [number, number, number][];
  /** Lines of clipped hedge, x and z of every bend. */
  hedges: [number, number][][];
  /** Width of every flight of stairs and every deck, then x, z of the line along its middle. */
  stairs: number[][];
  rows: [...TreeFile["rows"][number], number?][];
}

/** Clipped shrubs, so close along each line that they grow into one another. */
export function hedges(lines: PlantingFile["hedges"], kind: number): PlantingFile["rows"] {
  return lines.flatMap((line) => line.slice(1).flatMap(([x, z], i) => {
    const [fromX, fromZ] = line[i]!;
    const count = Math.max(1, Math.round(Math.hypot(x - fromX, z - fromZ) / 0.55));
    return Array.from({ length: count }, (_, k): PlantingFile["rows"][number] => {
      const t = (k + 0.5) / count;
      return [fromX + (x - fromX) * t, fromZ + (z - fromZ) * t, kind, 1 + 0.03 * Math.sin(k * 2.4), 0.5, 0];
    });
  }));
}

/** The City rows without what is not there. They keep their place in the list, so every other plant keeps its looks. */
export function without(city: TreeFile, gone: number[]): TreeFile {
  const rows = [...city.rows];
  for (const i of gone) rows[i] = [rows[i]![0], rows[i]![1], -1, 0, 0, 0];
  return { ...city, rows };
}

/** data/osm/trees.json: x, z, and 1 for broad leaves, 2 for needles, 0 when nobody wrote it down. */
export interface OsmFile {
  rows: [number, number, number][];
}

/** The City outlines with single trees from OpenStreetMap worked in: a mapped tree wins over a guessed one. */
export function withMapped(city: TreeFile, osm: OsmFile, open: (x: number, z: number) => boolean): TreeFile["rows"] {
  const rows = city.rows.map((r) => [...r] as TreeFile["rows"][number]);
  const kind = (name: string) => city.kinds.indexOf(name);
  const needles = ["spruce", "bluespruce", "pine"].map(kind);
  for (const [x, z, leaf] of osm.rows) {
    if (!open(x, z)) continue;
    let near = -1;
    let best = 4;
    rows.forEach((r, i) => {
      const away = r[5] > 0 ? Math.hypot(r[0] - x, r[1] - z) : Infinity;
      if (away < best) (best = away), (near = i);
    });
    if (near < 0) rows.push([x, z, leaf === 2 ? kind("spruce") : kind("aspen"), 6.5, 1.6, 0.08]);
    else {
      const row = rows[near]!;
      row[0] = x;
      row[1] = z;
      if (leaf === 1 && needles.includes(row[2])) row[2] = kind("elm");
      if (leaf === 2 && !needles.includes(row[2])) row[2] = kind("spruce");
    }
  }
  return rows;
}

/** Turns rows into plants that stand on the ground. `sizes` gives the natural size of the shape chosen for a plant. */
export function plant(
  rows: PlantingFile["rows"],
  ground: (x: number, z: number) => number,
  choose: (kind: number, height: number, luck: number) => { kind: number; shape: number; height: number; spread: number; evergreen: boolean; juicy?: boolean | undefined } | null,
): Plant[] {
  const random = seeded(2026);
  const plants: Plant[] = [];
  for (const [x, z, kind, height, spread, trunk, below = 0] of rows) {
    const luck = random();
    const turn = random() * Math.PI * 2;
    const chosen = choose(kind, height, luck);
    if (!chosen) continue;
    const tall = height / chosen.height;
    // Keep crowns within a third of the shape's own proportions, or branches look stretched.
    // The City lists conifers slimmer than the photos of the quad show them.
    const crown = Math.min(Math.max(spread / chosen.spread, tall * (chosen.evergreen ? 0.95 : 0.75)), tall * 1.35);
    // Among conifers of one height some are slim and some broad; the City's rule makes them all alike.
    const wide = crown * (chosen.evergreen ? 0.86 + 0.34 * ((luck * 7.3) % 1) : 1);
    plants.push({
      // Sunk a little, so no trunk hovers where the drawn ground dips below the City's heights.
      x, y: ground(x, z) - 0.06 - below, z, kind: chosen.kind, height, spread: chosen.spread * wide, trunk, turn, wide, tall,
      // A bed of tall grass changes its tone in drifts. From plant to plant it would look even from afar.
      luck: chosen.juicy ? patchy(x, z, 3.5, 21) * 0.75 + luck * 0.25 : luck,
      shape: chosen.shape, evergreen: chosen.evergreen,
      // Shrubs keep their stems and gaps to about 20 m. Reeds stand too close together for that, and look alike anyway.
      importance: Math.min(1.15, Math.max(chosen.juicy ? 0.2 : 0.36, (height / 13) ** 0.62)),
    });
  }
  return plants;
}

/** data/distance/trees.json: trees of the first blocks beyond campus, like the City rows, and the height of the ground there. */
export interface GardenFile {
  rows: [...TreeFile["rows"][number], number][];
}

/** Every plant on campus with its shape, and the trees beyond it. `city` are the City rows without what photos show is not there. */
export function plantCampus(library: Library, all: TreeFile, osm: OsmFile, planting: PlantingFile, beyond: GardenFile, open: (x: number, z: number) => boolean, ground: (x: number, z: number) => number): { city: TreeFile; plants: Plant[]; gardens: Plant[] } {
  const city = without(all, planting.gone);
  // Kinds as the rows number them. Rows that were taken out have the number -1, and boulders have no shape here.
  const names = [...city.kinds, "clipped", "willow"];
  const rows = [...withMapped(city, osm, open), ...planting.rows, ...hedges(planting.hedges, names.indexOf("clipped"))];
  const choose = (kind: number, height: number, luck: number) => {
    const known = library.names.indexOf(names[kind]!);
    if (known < 0) return null;
    const shape = library.shapeFor(known, height, luck);
    const { height: tall, spread } = library.shapes[shape]!;
    const { evergreen, juicy } = library.kinds[library.names[known]!]!;
    return { kind: known, shape, height: tall, spread, evergreen, juicy };
  };
  // The campus terrain ends at the edge, so the outer rows bring their own ground.
  const gardens = plant(beyond.rows.map(([x, z, kind, height, spread, trunk, y]) => [x, z, kind, height, spread, trunk, -y]), () => 0, choose);
  return { city, plants: plant(rows, ground, choose), gardens };
}
