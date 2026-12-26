import { expect, test } from "vitest";
import { seeded } from "../world/random";
import { campus, paths } from "./walkers.testkit";
import { Follow } from "./route";
import { TICK } from "./walker";

const FULL = { speed: 1, sprint: true };

/** Shortest way through the walking graph from a node to all others. */
function tree(start: number) {
  const { nodes, edges } = paths!;
  const next: { to: number; m: number; pts: [number, number][] }[][] = nodes.map(() => []);
  for (const { a, b, m, pts = [] } of edges) next[a]!.push({ to: b, m, pts }), next[b]!.push({ to: a, m, pts: [...pts].reverse() });
  const cost = nodes.map(() => Infinity);
  const back: ({ from: number; pts: [number, number][] } | null)[] = nodes.map(() => null);
  cost[start] = 0;
  const queue = new Set([start]);
  while (queue.size) {
    let at = -1;
    for (const n of queue) if (at < 0 || cost[n]! < cost[at]!) at = n;
    queue.delete(at);
    for (const { to, m, pts } of next[at]!) if (cost[at]! + m < cost[to]!) cost[to] = cost[at]! + m, back[to] = { from: at, pts }, queue.add(to);
  }
  return (end: number) => {
    const points: { x: number; z: number }[] = [];
    for (let n = end; ; n = back[n]!.from) {
      points.unshift(nodes[n]!);
      if (!back[n]) break;
      points.unshift(...back[n]!.pts.map(([x, z]) => ({ x, z })));
    }
    return points;
  };
}

test.skipIf(!paths)("walks from the station to every building without getting stuck or falling", { timeout: 120000 }, async () => {
  const { walker, footing } = await campus();
  const routeTo = tree(paths!.places.STATION!.entrances[0]!.node);
  const failures: string[] = [];
  let ticks = 0;
  const times: number[] = [];
  const began = performance.now();
  for (const [id, { entrances }] of Object.entries(paths!.places)) {
    if (id === "STATION" || (process.env.ONLY && !process.env.ONLY.split(",").includes(id))) continue;
    if (!entrances.length) { failures.push(`${id}: no entrance`); continue; }
    const points = routeTo(entrances[0]!.node);
    const follow = new Follow(points);
    walker.place(points[0]!.x, points[0]!.z);
    let n = 0;
    let rescued = 0;
    for (let input = follow.next(walker.x, walker.z); input; input = follow.next(walker.x, walker.z), n++) {
      const t = performance.now();
      const { x, z } = walker;
      walker.step(input, FULL);
      if (Math.hypot(walker.x - x, walker.z - z) > 0.3) rescued++;
      times.push(performance.now() - t);
      if (walker.y < footing.heightAt(walker.x, walker.z) - 0.01) failures.push(`${id}: under the ground`);
    }
    ticks += n;
    const end = points.at(-1)!;
    const left = Math.hypot(end.x - walker.x, end.z - walker.z);
    if (left > 1.5) failures.push(`${id}: stopped ${left.toFixed(0)} m away with ${follow.left.toFixed(0)} m to go, at ${walker.x.toFixed(1)}, ${walker.z.toFixed(1)}`);
    if (rescued) failures.push(`${id}: rescued ${rescued} times`);
  }
  times.sort((a, b) => a - b);
  const at = (share: number) => `${(times[Math.floor(share * (times.length - 1))]! * 1000).toFixed(0)}`;
  console.log(`${(ticks * TICK / 60).toFixed(0)} minutes of walking in ${((performance.now() - began) / 1000).toFixed(1)} s; one tick: median ${at(0.5)} us, 99% ${at(0.99)}, 99.99% ${at(0.9999)}, slowest ${at(1)}`);
  expect(failures).toEqual([]);
});

test.skipIf(!paths)("sprints between random buildings without getting stuck", { timeout: 120000 }, async () => {
  const { walker } = await campus();
  const random = seeded(12);
  const all = Object.entries(paths!.places).filter(([, p]) => p.entrances.length);
  const failures: string[] = [];
  for (let i = 0; i < Number(process.env.STARTS ?? 25); i++) {
    const [fromId, from] = i === 0 ? ["BI", paths!.places.BI!] : all[Math.floor(random() * all.length)]!;
    const routeTo = tree(from.entrances[0]!.node);
    for (let k = 0; k < 4; k++) {
      const [toId, to] = i === 0 && k === 0 ? ["CCIT", paths!.places.CCIT!] : all[Math.floor(random() * all.length)]!;
      const points = routeTo(to.entrances[0]!.node);
      if (points.length < 2) continue;
      const follow = new Follow(points, 2);
      walker.place(points[0]!.x, points[0]!.z);
      for (let input = follow.next(walker.x, walker.z); input; input = follow.next(walker.x, walker.z)) walker.step(input, FULL);
      // Some routes pass their own end point. Standing there is what counts.
      const end = points.at(-1)!;
      if (Math.hypot(end.x - walker.x, end.z - walker.z) > 1.5) failures.push(`${fromId} to ${toId}: ${follow.left.toFixed(0)} m to go at ${walker.x.toFixed(1)}, ${walker.z.toFixed(1)}`);
    }
  }
  expect(failures).toEqual([]);
});
