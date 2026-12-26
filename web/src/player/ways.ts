import type { Place } from "../contracts";
import { STATION, type Nav } from "../nav";
import type { Ways } from "./walls";

/**
 * Turns the walking graph into the lines and doors that open City walls.
 *
 * With modelled interiors, walls are ignored indoors. Then only outdoor paths cut them open: covered
 * passages, and the last metres to a door, because the modelled floor may start behind the City wall.
 */
export function waysFrom(nav: Nav, places: Place[], interiors: boolean): Ways {
  const { nodes, edges } = nav;
  const entrances = [...places.map((p) => p.id), STATION].flatMap((id) => nav.entrances(id).map((door) => ({ id, door })));
  const lines: Ways["lines"] = [];
  for (const { a, b, kind, pts = [], ...edge } of edges) {
    if (interiors && (kind === "indoor" || edge.in !== undefined)) continue;
    const points = [[nodes[a]!.x, nodes[a]!.z], ...pts, [nodes[b]!.x, nodes[b]!.z]] as [number, number][];
    for (let i = 1; i < points.length; i++) lines.push([...points[i - 1]!, ...points[i]!]);
  }
  if (interiors) return { lines, doors: [] };
  const shapes = new Map(places.map((p) => [p.id, p.shapes]));
  return { lines, doors: entrances.map(({ id, door: { wall: [x, z] } }) => ({ x, z, buildings: shapes.get(id) ?? [] })) };
}
