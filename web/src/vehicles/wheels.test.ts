import { expect, test } from "vitest";
import roads from "../../../data/osm/roads.json";
import { CAMPUS } from "../world/world";
import { carSize } from "./car";
import { bridge, bridged, city, drawn, ground, terrain } from "./drawn.testkit";
import { buildLanes, drapeLanes, type Road } from "./lanes";
import { halfTrack, parkedCar, settle, taken, treads } from "./stalls";

/** The value that this share of a list stays below. */
const within = (list: number[], share: number) => list.sort((a, b) => a - b)[Math.floor(share * (list.length - 1))]!;

test("parked cars stand on the drawn ground with all four wheels", () => {
  const gaps: number[] = [];
  city.stalls.forEach(([x, z, heading], i) => {
    if (!taken(i)) return;
    const car = parkedCar({ terrain }, { x, z, heading }, i);
    settle(car, ground);
    expect(car.settled).toBe(true);
    const [ahead, aside] = [car.rise * carSize(car.kind).wheelbase, car.tilt * halfTrack(car.kind)];
    treads(car).forEach(([tx, tz], k) => gaps.push(Math.abs(car.back.y + (k > 1 ? ahead : 0) + (k % 2 ? -aside : aside) - drawn(tx, tz))));
  });
  expect(gaps.length).toBeGreaterThan(8000);
  expect(within(gaps, 0.99)).toBeLessThan(0.02);
  expect(within(gaps, 1)).toBeLessThan(0.1);
}, 60000);

test("cars and buses follow the drawn road and lean with it", () => {
  const lanes = buildLanes(roads as unknown as Road[], CAMPUS, []);
  drapeLanes(lanes, ground, bridge);
  const [middle, sides]: [number[], number[]] = [[], []];
  for (const { line, high } of lanes) for (let s = 1; s < line.length - 1; s += 3) {
    const { x, y, z, dx, dz, tilt } = line.at(s);
    if (high && bridged(x, z)) {
      // At its ends the deck passes into the road, which may lean.
      const inside = [s - 4, s + 4].map((t) => line.at(t)).every((p) => bridged(p.x, p.z));
      if (inside) expect(Math.abs(tilt!), `lean on the bridge at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeLessThan(0.02);
      continue;
    }
    middle.push(Math.abs(y - drawn(x, z)));
    for (const left of [-0.8, 0.8]) sides.push(Math.abs(y + tilt! * left - drawn(x + dz * left, z - dx * left)));
  }
  expect(within(middle, 0.99)).toBeLessThan(0.03);
  expect(within(sides, 0.9)).toBeLessThan(0.015);
  // The rest is lanes that brush a curb, and one road that the drawn ground tips sideways.
  expect(within(sides, 0.95)).toBeLessThan(0.03);
}, 60000);
