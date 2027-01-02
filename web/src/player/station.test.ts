import { Mesh } from "three/webgpu";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { stopOnRoute } from "../interiors/lifts";
import { Floors, type Plan } from "../interiors/plan";
import { solidsOf } from "../interiors/solids";
import { STATION } from "../nav";
import { buildStation } from "../vehicles/station";
import { followFloor } from "../ui/heights";
import { Follow, routeProgress } from "./route";
import { campus, nav, places, terrain } from "./walkers.testkit";

// These walk the whole campus, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 120000 });

const FULL = { speed: 1, sprint: true };
const heightAt = (x: number, z: number) => terrain.heightAt(x, z);
const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
const floors = new Floors(plan.pieces);
const rooms = solidsOf(plan);
for (const room of rooms) room.userData.collider = "room";
const station = buildStation(heightAt, "laptop");
const onStation = () => campus({ solids: [new Mesh(station.solid.surfaceGeometry())] });
/** Along the platform to the south and across it to the east, in metres from its middle. */
const spot = (a: number, b: number) => ({ x: 434.5 + 0.4433 * a + 0.8964 * b, z: -226.5 + 0.8964 * a - 0.4433 * b });

describe.each([["on the ground floor of every building", false], ["with modelled interiors", true]])("from the station, %s", (_, interiors) => {
  test.each([["outdoors", false], ["indoors where possible", true]])("walks to every building, %s", async (_, preferIndoor) => {
    const { walker } = await campus({
      solids: [new Mesh(station.solid.surfaceGeometry()), ...(interiors ? rooms : [])],
      ...(interiors ? { interiors, floorAt: floors.floorAt } : {}),
    });
    const failures: string[] = [];
    for (const { id } of places) {
      const route = nav.route(STATION, id, { preferIndoor, stepFree: false }, heightAt);
      if (!route) { failures.push(`${id}: no route`); continue; }
      const points = route.steps.flatMap((s) => s.points);
      walker.place(points[0]!.x, points[0]!.z, 0, 10);
      if (Math.abs(walker.y - 10) > 0.3) { failures.push(`starts at height ${walker.y.toFixed(1)}`); break; }
      const follow = new Follow(points);
      let ridden: unknown;
      // Told the height of the feet, as on the page, it waits at the lifts. Without rooms there are none.
      const next = () => follow.next(walker.x, walker.z, interiors ? walker.y : undefined);
      for (let input = next(); input; input = next()) {
        walker.step(input, FULL);
        const lift = interiors && walker.indoors ? plan.lifts.find((l) => l !== ridden && Math.hypot(l.x - walker.x, l.z - walker.z) < 1.2) : undefined;
        const stop = lift && stopOnRoute(floors, lift, points, walker.y, []);
        if (stop != null && Math.abs(stop - walker.y) > 0.6) walker.place(lift!.x, lift!.z, 0, stop);
        ridden = lift ?? ridden;
      }
      const end = points.at(-1)!;
      const left = Math.hypot(end.x - walker.x, end.z - walker.z);
      // The follower stops 1.5 m before the end of the line, which can be a little beside it.
      if (left > 2) failures.push(`${id}: ${left.toFixed(0)} m short at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`);
    }
    expect(failures).toEqual([]);
  });
});

test("whoever walked to the railing at the end of the bridge is led on from there", async () => {
  const { walker } = await onStation();
  const route = nav.route(STATION, "OO", { preferIndoor: false, stepFree: false }, heightAt)!;
  followFloor(route, 10, { solids: [new Mesh(station.solid.surfaceGeometry())], heightAt, indoor: null });
  for (const heading of [231, 237, 243]) {
    walker.place(423.9, -244.5, heading, 10);
    for (let t = 0; t < 60 * 15; t++) walker.step({ angle: Math.round((heading / 360) * 256), push: 15, pace: 1, jump: false }, FULL);
    expect(walker.y).toBeGreaterThan(9);
    // The way comes back below the bridge. They are not there yet.
    const { step } = routeProgress(route, walker.x, walker.z, walker.y);
    expect(step, `${heading}: at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`).toBe(0);
    const follow = new Follow([{ x: walker.x, y: walker.y, z: walker.z }, ...route.steps[0]!.points.slice(-2), ...route.steps.slice(1).flatMap((s) => s.points)]);
    for (let t = 0, input = follow.next(walker.x, walker.z, walker.y); input && t < 60 * 30; input = follow.next(walker.x, walker.z, walker.y), t++) walker.step(input, FULL);
    expect(walker.y, `${heading}: still at ${walker.x.toFixed(1)}, ${walker.z.toFixed(1)}`).toBeLessThan(4);
  }
});

test("walks from the platform up the station stairs to the bridge", async () => {
  const { walker } = await onStation();
  const start = spot(20, 1);
  walker.place(start.x, start.z, 0);
  expect(walker.y).toBeLessThan(6);
  const line = [start, spot(12, 0.4), spot(0, 0.4), spot(-10, 0.4), spot(-20.85, 0.4), spot(-20.85, -12)];
  const follow = new Follow(line);
  for (let input = follow.next(walker.x, walker.z); input; input = follow.next(walker.x, walker.z)) walker.step(input, FULL);
  const end = line.at(-1)!;
  expect(Math.hypot(end.x - walker.x, end.z - walker.z), `at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`).toBeLessThan(1.5);
  expect(walker.y).toBeCloseTo(10, 0);
});
