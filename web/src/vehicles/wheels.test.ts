import { Mesh, MeshBasicNodeMaterial, Raycaster, Vector3 } from "three/webgpu";
import { expect, test } from "vitest";
import roads from "../../../data/osm/roads.json";
import { CAMPUS } from "../world/world";
import { carSize } from "./car";
import { bridge, bridged, city, drawn, ground, terrain } from "./drawn.testkit";
import { buildLanes, drapeLanes, type Road } from "./lanes";
import type { Line } from "./line";
import { halfTrack, parkedCar, settle, taken, treads } from "./stalls";
import { redLine, trackPieces } from "./track";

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

test("stones and walls hide the trench under the rails", () => {
  const land = (x: number, z: number) => terrain.heightAt(x, z);
  const { north, south, crossovers } = redLine(land);
  const cover = trackPieces(north, south, crossovers, land, "phone").flatMap((p) => [p.trim, p.ballast]).map((b) => new Mesh(b.geometry(), new MeshBasicNodeMaterial()));
  const ray = new Raycaster();
  /** Metres that the drawn ground stands above everything built there, at a distance to the right of the track. */
  const showing = (line: Line, s: number, right: number) => {
    const { x, y, z, dx, dz } = line.at(s);
    const [px, pz] = [x - dz * right, z + dx * right];
    ray.set(new Vector3(px, y + 3.5, pz), new Vector3(0, -1, 0));
    const top = ray.intersectObjects(cover)[0]?.point.y ?? -Infinity;
    return { above: drawn(px, pz) - top, below: y - Math.max(top, drawn(px, pz)) };
  };
  for (const [line, other] of [[north, south], [south, north]] as const) {
    for (let s = 10; s < line.length - 10; s += 9) {
      const { x, z } = line.at(s);
      if (Math.hypot(x, z) > 700) continue;
      expect(showing(line, s, 3).above, `beside the track at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeLessThan(0.6);
      const gap = other.nearest(x, z).distance;
      if (gap > 6.2 && gap < 9) expect(showing(line, s, -gap / 2).below, `between the tracks at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeLessThan(0.6);
    }
  }
}, 60000);
