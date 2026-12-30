import { readFileSync } from "node:fs";
import { Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import { Floors, type Plan } from "../interiors/plan";
import { STATION } from "../nav";
import { nav, terrain } from "../player/walkers.testkit";
import { buildStation } from "../vehicles/station";
import { followFloor, rideHere } from "./heights";

const heightAt = (x: number, z: number) => terrain.heightAt(x, z);

test("a route from the station runs over the bridge, down the stairs and on along the ground", () => {
  const route = nav.route(STATION, "ENA", { preferIndoor: false, stepFree: false }, heightAt)!;
  followFloor(route, 10, { solids: [new Mesh(buildStation(heightAt, "laptop").solid.surfaceGeometry())], indoor: null, heightAt });
  const points = route.steps.flatMap((step) => step.points);
  expect(points[0]!.y).toBeCloseTo(10, 0);
  // The end of the deck, 30 m on, and the foot of the stairs right below it.
  const above = points.filter((p) => Math.hypot(p.x - 394.14, p.z + 229.2) < 4).map((p) => Math.round(p.y));
  expect(above).toContain(10);
  expect(above).toContain(4);
  const end = points.at(-1)!;
  expect(end.y).toBeCloseTo(heightAt(end.x, end.z), 1);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    expect(Math.abs(b.y - a.y), `between points ${i - 1} and ${i}`).toBeLessThan(0.6 + 0.75 * Math.hypot(b.x - a.x, b.z - a.z));
  }
});

test("a lift takes the route to the floor where it goes on", () => {
  const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
  const { floorAt } = new Floors(plan.pieces);
  const route = nav.route("AD", "MFH", { preferIndoor: true, stepFree: true }, heightAt)!;
  const rides = followFloor(route, route.steps[0]!.points[0]!.y, { solids: [], indoor: { floorAt, lightAt: () => [1, 1, 1, 1], between: () => null, near: () => [] }, heightAt });
  const ride = route.steps.findIndex((step) => /elevator/.test(step.text));
  expect(ride).toBeGreaterThan(0);
  // From the ground floor of Professional Faculties to the corridor below it.
  expect(route.steps[ride]!.points[0]!.y).toBeCloseTo(3.81, 1);
  expect(route.steps[ride + 1]!.points[0]!.y).toBeCloseTo(-1.12, 1);
  expect(route.steps[ride + 1]!.points[2]!.y).toBeCloseTo(-1.12, 1);
  expect(route.steps[ride]!.text).toBe("Take the elevator down 1 floor");
  expect(rides).toHaveLength(1);
  // People are told when they come close, and no longer once they are downstairs.
  const { x, z } = rides[0]!;
  expect(rideHere(rides, { x: x + 10, y: 3.81, z, indoors: true })).toBe(rides[0]);
  expect(rideHere(rides, { x: x + 30, y: 3.81, z, indoors: true })).toBeUndefined();
  expect(rideHere(rides, { x: x + 1, y: -1.12, z, indoors: true })).toBeUndefined();
});

test("without a deck a route stays on the ground", () => {
  const route = nav.route("AD", "ICT", { preferIndoor: false, stepFree: false }, heightAt)!;
  const [start] = route.steps[0]!.points;
  followFloor(route, start!.y, { solids: [], indoor: null, heightAt });
  for (const p of route.steps.flatMap((step) => step.points)) expect(p.y).toBeCloseTo(heightAt(p.x, p.z), 5);
});
