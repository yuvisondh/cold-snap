import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { Plan } from "./plan";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
type XZ = [x: number, z: number];
interface Edge { a: number; b: number; m: number; kind: string; on?: string; in?: string; pts?: XZ[] }

test("every direction sign points along the shortest way indoors to the building it names", () => {
  const plan: Plan = read("../../../data/osm/indoor.json");
  const { nodes, edges }: { nodes: { x: number; z: number }[]; edges: Edge[] } = read("../../../data/osm/paths.json");
  const names = new Set((read("../../../data/campus/places.json") as { id: string }[]).map((p) => p.id));
  const heights = new Map(plan.nodes);
  // The walking map as it is, not the straight pieces that the signs were made from.
  const ways = new Map<number, { to: number; first: XZ; cost: number; place?: string }[]>();
  for (const { a, b, m, on, in: place, pts = [] } of edges) if (heights.has(a) && heights.has(b)) {
    const line: XZ[] = [[nodes[a]!.x, nodes[a]!.z], ...pts, [nodes[b]!.x, nodes[b]!.z]];
    for (const [from, to, first] of [[a, b, line[1]!], [b, a, line.at(-2)!]] as const) {
      if (!ways.has(from)) ways.set(from, []);
      ways.get(from)!.push({ to, first, cost: m + (on === "elevator" ? 40 : 0), place });
    }
  }
  /** Metres from every node to a building, without going outdoors. */
  const metres = (place: string) => {
    const far = new Map([...ways].filter(([, list]) => list.some((w) => w.place === place)).map(([n]) => [n, 0]));
    const open = new Set(far.keys());
    while (open.size) {
      const n = [...open].reduce((p, q) => (far.get(q)! < far.get(p)! ? q : p));
      open.delete(n);
      for (const { to, cost } of ways.get(n)!) if (far.get(n)! + cost < (far.get(to) ?? Infinity)) far.set(to, far.get(n)! + cost), open.add(to);
    }
    return far;
  };
  const known = new Map<string, Map<number, number>>();
  const wrong: string[] = [];
  let lines = 0;
  for (const { x, y, z, ax, az, lines: front, back } of plan.signs) {
    const [hub, list] = [...ways].filter(([n]) => Math.abs(heights.get(n)! - y) < 0.05)
      .reduce((p, q) => (Math.hypot(nodes[q[0]]!.x - x, nodes[q[0]]!.z - z) < Math.hypot(nodes[p[0]]!.x - x, nodes[p[0]]!.z - z) ? q : p));
    for (const [side, arrow, place] of [...front.map((l) => [1, ...l] as const), ...back.map((l) => [-1, ...l] as const)]) {
      lines++;
      if (!names.has(place)) wrong.push(`${place} is no building`);
      if (!known.has(place)) known.set(place, metres(place));
      const far = known.get(place)!;
      // Whoever reads the front walks against (ax, az) and comes to the crossing; whoever reads the back walks away from it.
      const [hx, hz] = [-ax * side, -az * side];
      const right = list.some(({ to, first, cost, place: along }) => {
        const [dx, dz] = [first[0] - nodes[hub]!.x, first[1] - nodes[hub]!.z];
        const turn = (Math.atan2(hx * dz - hz * dx, hx * dx + hz * dz) * 180) / Math.PI;
        // A way that leaves at about 45 degrees may be called straight on or a turn.
        const fits = arrow === "up" ? Math.abs(turn) < 55 : (arrow === "right" ? turn : -turn) > 35 || Math.abs(turn) > 175;
        return fits && (along === place || (far.get(to) ?? Infinity) + cost < far.get(hub)! + 0.1);
      });
      if (!right) wrong.push(`${arrow} ${place} at ${x}, ${z}`);
    }
  }
  expect(lines).toBeGreaterThan(500);
  expect(wrong).toEqual([]);
});
