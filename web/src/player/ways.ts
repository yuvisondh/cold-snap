import type { Place } from "../contracts";
import { STATION, type Nav } from "../nav";
import type { Ways } from "./walls";

/**
 * Turns the walking graph into the lines and doors that open City walls.
 *
 * With modelled interiors, walls are ignored indoors and need no doorways. Then only the outdoor
 * paths that run right through a City shape, such as covered passages, still cut it open.
 */
export function waysFrom(nav: Nav, places: Place[], interiors: boolean): Ways {
  const { nodes, edges } = nav;
  const entrances = [...places.map((p) => p.id), STATION].flatMap((id) => nav.entrances(id).map((door) => ({ id, door })));
  const doorNodes = new Set(entrances.map(({ door }) => door.node));
  const lines: Ways["lines"] = [];
  for (const { a, b, kind, pts = [], ...edge } of edges) {
    if (interiors && (kind === "indoor" || edge.in !== undefined || doorNodes.has(a) || doorNodes.has(b))) continue;
    const points = [[nodes[a]!.x, nodes[a]!.z], ...pts, [nodes[b]!.x, nodes[b]!.z]] as [number, number][];
    for (let i = 1; i < points.length; i++) lines.push([...points[i - 1]!, ...points[i]!]);
  }
  if (interiors) return { lines, doors: [] };
  const shapes = new Map(places.map((p) => [p.id, p.shapes]));
  return { lines, doors: entrances.map(({ id, door: { wall: [x, z] } }) => ({ x, z, buildings: shapes.get(id) ?? [] })) };
}
