import type { Place } from "../contracts";
import { STATION, type Nav } from "../nav";
import type { Ways } from "./walls";

/** Turns the walking graph into the lines and doors that open City walls where no interiors are modelled. */
export function waysFrom(nav: Nav, places: Place[]): Ways {
  const { nodes, edges } = nav;
  const entrances = [...places.map((p) => p.id), STATION].flatMap((id) => nav.entrances(id).map((door) => ({ id, door })));
  const lines: Ways["lines"] = [];
  for (const { a, b, pts = [] } of edges) {
    const points = [[nodes[a]!.x, nodes[a]!.z], ...pts, [nodes[b]!.x, nodes[b]!.z]] as [number, number][];
    for (let i = 1; i < points.length; i++) lines.push([...points[i - 1]!, ...points[i]!]);
  }
  const shapes = new Map(places.map((p) => [p.id, p.shapes]));
  return { lines, doors: entrances.map(({ id, door: { wall: [x, z] } }) => ({ x, z, buildings: shapes.get(id) ?? [] })) };
}

/** Finds the ground a step outside the nearest outer doors, nearest first. */
export function doorsOutside(nav: Nav, places: Place[]): (x: number, z: number) => { x: number; z: number }[] {
  const doors = places.flatMap(({ id }) => nav.entrances(id).filter((d) => d.kind !== "inside")).map(({ wall: [x, z], facing }) => {
    const turn = (facing * Math.PI) / 180;
    return { x: x + Math.sin(turn), z: z - Math.cos(turn) };
  });
  return (x, z) => {
    const far = (d: { x: number; z: number }) => (d.x - x) ** 2 + (d.z - z) ** 2;
    return [...doors].sort((a, b) => far(a) - far(b)).slice(0, 4);
  };
}
