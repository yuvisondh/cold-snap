import type { Place } from "../contracts";
import type { Ways } from "./walls";

/** The parts of data/osm/paths.json this module reads. Owner: routes. */
export interface PathFile {
  nodes: { x: number; z: number }[];
  edges: { a: number; b: number; m: number; kind: string; pts?: [number, number][] }[];
  places: Record<string, { entrances: { node: number; wall: [number, number] }[] }>;
}

/** Turns the walking graph into the lines and doors that open City walls. */
export function waysFrom({ nodes, edges, places }: PathFile, campusPlaces: Place[]): Ways {
  const lines: Ways["lines"] = [];
  for (const { a, b, pts = [] } of edges) {
    const points = [[nodes[a]!.x, nodes[a]!.z], ...pts, [nodes[b]!.x, nodes[b]!.z]] as [number, number][];
    for (let i = 1; i < points.length; i++) lines.push([...points[i - 1]!, ...points[i]!]);
  }
  const shapes = new Map(campusPlaces.map((p) => [p.id, p.shapes]));
  const doors = Object.entries(places).flatMap(([id, { entrances }]) =>
    entrances.map(({ wall: [x, z] }) => ({ x, z, buildings: shapes.get(id) ?? [] })));
  return { lines, doors };
}
