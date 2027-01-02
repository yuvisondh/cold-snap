import { expect, test } from "vitest";
import roads from "../../../data/osm/roads.json";
import street from "../../../data/osm/street.json";
import { CAMPUS } from "../world/world";
import { seeded } from "../world/random";
import { carSize, type CarKind } from "./car";
import { bridge, ground } from "./drawn.testkit";
import { buildLanes, drapeLanes, type Road } from "./lanes";
import type { XZ } from "./line";
import { Traffic, type Car, type Scene } from "./traffic";

const crossings = (street as { kind: string; points: XZ[] }[]).filter((s) => s.kind === "highway=crossing").map((s) => s.points[0]!);
const lanes = buildLanes(roads as unknown as Road[], CAMPUS, crossings);
drapeLanes(lanes, ground, bridge);
const KINDS: CarKind[] = ["sedan", "suv", "suv", "pickup", "van", "plow"];
const dress = (random: () => number) => ({ kind: KINDS[Math.floor(random() * KINDS.length)]!, paint: [1, 1, 1, 0] as const });
const pose = () => ({ x: 0, y: 0, z: 0, dx: 0, dz: 1 });

/** Rectangle of a car on the map as drawn: straight between its two axles. */
function box(traffic: Traffic, car: Car) {
  const size = carSize(car.kind);
  const front = size.length - size.back - size.wheelbase;
  const [f, r] = [traffic.at(car, front, pose()), traffic.at(car, front + size.wheelbase, pose())];
  const l = Math.hypot(f.x - r.x, f.z - r.z) || 1;
  const d = [(f.x - r.x) / l, (f.z - r.z) / l] as const;
  const middle = size.length / 2 - size.back;
  return { y: f.y, x: r.x + d[0] * middle, z: r.z + d[1] * middle, d, half: [size.length / 2, size.width / 2] as const };
}

function overlap(a: ReturnType<typeof box>, b: ReturnType<typeof box>): boolean {
  const axes = [a.d, [-a.d[1], a.d[0]], b.d, [-b.d[1], b.d[0]]] as const;
  // One may be on the bridge above the other.
  return Math.abs(a.y - b.y) < 2.5 && axes.every(([ax, az]) => {
    const reach = (r: typeof a) => Math.abs(r.d[0] * ax + r.d[1] * az) * r.half[0] + Math.abs(-r.d[1] * ax + r.d[0] * az) * r.half[1];
    return Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) < reach(a) + reach(b);
  });
}

test("lanes are joined up and stay on the right", () => {
  expect(lanes.filter((s) => !s.turn).length).toBeGreaterThan(200);
  for (const s of lanes) for (const n of s.next) {
    const [p, q] = [s.line.at(s.line.length), n.line.at(0)];
    expect(Math.hypot(p.x - q.x, p.z - q.z), `${s.id} to ${n.id}`).toBeLessThan(0.05);
  }
}, 60000);

test("cars drive over the 32 Avenue bridge, not into the cutting", () => {
  const over = lanes.filter((s) => s.high && s.line.nearest(247, -562).distance < 15);
  expect(over.length).toBeGreaterThan(2);
  for (const { line } of over) for (let s = 1; s < line.length - 1; s++) {
    const [p, q] = [line.at(s - 1), line.at(s + 1)];
    expect(Math.abs(q.y - p.y) / 2, `slope at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`).toBeLessThan(0.12);
  }
}, 60000);

for (const [name, x, z, wanted, grip] of [["station", 420, -230, 50, 1], ["campus", -100, 0, 45, 0.6], ["24 Avenue", 0, 390, 45, 1], ["the whole map", -300, 50, 110, 0.8]] as const) {
  test(`cars near ${name} never overlap, jump or lock up`, () => {
    const traffic = new Traffic(lanes, seeded(7), dress);
    const scene: Scene = { x, z, reach: name === "the whole map" ? 1100 : 420, wanted, grip, things: [], soon: [], walkers: [], hidden: (px, pz) => Math.hypot(px - x, pz - z) > 150 };
    const dt = 1 / 30;
    const before = new Map<number, [number, number]>();
    const hits = new Map<string, number>();
    let moved = 0;
    let steps = 0;
    for (let i = 0; i < 30 * 240; i++) {
      traffic.update(dt, scene);
      const now = new Set<number>();
      for (const car of traffic.cars) {
        const p = traffic.at(car, 0, pose());
        const last = before.get(car.id);
        if (last) {
          const step = Math.hypot(p.x - last[0], p.z - last[1]);
          expect(step, `car ${car.id} at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`).toBeLessThan(26 * dt + 0.05);
          moved += step;
          steps++;
        }
        before.set(car.id, [p.x, p.z]);
        now.add(car.id);
      }
      for (const id of before.keys()) if (!now.has(id)) before.delete(id);
      if (i % 10) continue;
      const boxes = traffic.cars.map((car) => box(traffic, car));
      for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
        if (Math.hypot(boxes[a]!.x - boxes[b]!.x, boxes[a]!.z - boxes[b]!.z) < 8 && overlap(boxes[a]!, boxes[b]!)) {
          const key = `${Math.round(boxes[a]!.x / 10) * 10}, ${Math.round(boxes[a]!.z / 10) * 10}`;
          hits.set(key, (hits.get(key) ?? 0) + 1);
        }
      }
    }
    expect([...hits].sort((p, q) => q[1] - p[1]).slice(0, 12)).toEqual([]);
    expect(moved / steps / dt).toBeGreaterThan(4);
    expect(traffic.cars.length).toBeGreaterThan(wanted * 0.7);
  }, 60000);
}

test("no car waits on a crossing behind a bus that stands at its stop", () => {
  // The stop lies 20 m past the crossing in front of the station. A long bus and one car fill the road between the two.
  const [x, z] = crossings.reduce((a, b) => (Math.hypot(b[0] - 323.5, b[1] + 200.9) < Math.hypot(a[0] - 323.5, a[1] + 200.9) ? b : a));
  const bus = [-219, -217, -215, -213, -211, -209].map((to) => ({ x: 321 + (to + 219) * 0.3, z: to, radius: 1.3 }));
  let waited = 0, came = 0;
  for (const seed of [1, 2, 3, 4]) {
    const traffic = new Traffic(lanes, seeded(seed), dress);
    const scene: Scene = { x, z, reach: 420, wanted: 52, grip: 0.6, things: bus, soon: [], walkers: [], hidden: (px, pz) => Math.hypot(px - x, pz - z) > 120 };
    for (let i = 0; i < 30 * 90; i++) {
      traffic.update(1 / 30, scene);
      for (const car of traffic.cars) {
        const { x: cx, z: cz, d, half } = box(traffic, car), ahead = (x - cx) * d[0] + (z - cz) * d[1], beside = (z - cz) * d[0] - (x - cx) * d[1];
        if (Math.abs(beside) > 3) continue;
        if (Math.abs(ahead) < 12) came++;
        if (Math.abs(ahead) < half[0] && car.v < 0.1) waited++;
      }
    }
  }
  expect(came).toBeGreaterThan(30);
  expect(waited / 30, "seconds").toBe(0);
});
