import { expect, test } from "vitest";
import { nav, places } from "../player/walkers.testkit";
import { STATION, type Spot, type Wishes } from ".";

/** The search must give the best time there is, not a good one. Checked from outside, with the search's own costs. */
const KINDS: Wishes[] = [
  { preferIndoor: false, stepFree: false }, { preferIndoor: true, stepFree: false },
  { preferIndoor: false, stepFree: true }, { preferIndoor: false, stepFree: false, snow: true }, { preferIndoor: true, stepFree: true, snow: true },
];
const rules = (wishes: Wishes) => ({ ...wishes, steep: wishes.stepFree ? 10 : 0 });

/** Plain Dijkstra without a queue, a guess or an early end: always the closest open node next. */
function dijkstra(starts: { node: number; cost: number }[], goals: { node: number; cost: number }[], options: ReturnType<typeof rules>): number {
  const best = nav.nodes.map(() => Infinity);
  const open = new Set<number>();
  for (const { node, cost } of starts) if (cost < best[node]!) { best[node] = cost; open.add(node); }
  while (open.size) {
    let node = -1;
    for (const n of open) if (node < 0 || best[n]! < best[node]!) node = n;
    open.delete(node);
    for (const i of nav.near[node]!) {
      const e = nav.edges[i]!;
      if (!nav["usable"](e, options)) continue;
      const next = e.a === node ? e.b : e.a;
      const cost = best[node]! + nav["cost"](e, options);
      if (cost < best[next]!) { best[next] = cost; open.add(next); }
    }
  }
  return Math.min(...goals.map((g) => best[g.node]! + g.cost));
}

test("no edge is quicker than the guess of the search, so its first answer is the best one", () => {
  // The guess says 0.7 of the straight line at walking pace. If no single edge beats that, no chain of edges can.
  for (const wishes of KINDS) for (const e of nav.edges) {
    const [a, b] = [nav.nodes[e.a]!, nav.nodes[e.b]!];
    expect(nav["cost"](e, rules(wishes))).toBeGreaterThanOrEqual((0.7 / 1.35) * Math.hypot(a.x - b.x, a.z - b.z) - 1e-9);
  }
});

test("the search finds the same best time as a plain Dijkstra", { timeout: 120000 }, () => {
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const ids = [...places.map((p) => p.id), STATION].filter((id) => nav.entrances(id).length);
  const spot = (): Spot => {
    if (random() < 0.6) return ids[Math.floor(random() * ids.length)]!;
    const n = nav.nodes[Math.floor(random() * nav.nodes.length)]!;
    return { x: n.x + random() * 6 - 3, z: n.z + random() * 6 - 3, ...(n.y !== undefined && { y: n.y }) };
  };
  let [found, none] = [0, 0];
  for (let i = 0; i < 1500; i++) {
    const [from, to] = [spot(), spot()];
    if (from === to) continue;
    const options = rules(KINDS[i % KINDS.length]!);
    const starts = nav["ends"](from, options, 1.2);
    const goals = nav["ends"](to, options, 0.7);
    const legs = nav["search"](starts, goals, nav["middle"](to), options);
    const best = dijkstra(starts, goals, options);
    if (!legs) { none++; expect(best).toBe(Infinity); continue; }
    found++;
    const inner = legs.filter((l) => l.whole);
    const [first, last] = [legs.find((l) => l.whole), legs.findLast((l) => l.whole)];
    const cost = inner.reduce((sum, l) => sum + nav["cost"](l.edge, options), 0);
    // Without a whole edge between them, both ends lie at one node.
    const [a, b] = [first && (first.forward ? first.edge.a : first.edge.b), last && (last.forward ? last.edge.b : last.edge.a)];
    const cheapest = (ends: typeof starts, node?: number) => Math.min(...ends.filter((e) => node === undefined || e.node === node).map((e) => e.cost));
    const whole = first ? cheapest(starts, a) + cost + cheapest(goals, b)
      : Math.min(...starts.flatMap((s) => goals.filter((g) => g.node === s.node).map((g) => s.cost + g.cost)));
    expect(whole, `${JSON.stringify(from)} to ${JSON.stringify(to)}`).toBeCloseTo(best, 6);
  }
  console.log(`${found} random ways, each as quick as a plain Dijkstra; ${none} without a way in both`);
  expect(found).toBeGreaterThan(1000);
});
