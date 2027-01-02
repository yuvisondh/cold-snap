import { readFileSync } from "node:fs";
import { Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import type { Route } from "../contracts";
import { Floors, type Plan } from "../interiors/plan";
import { STATION } from "../nav";
import { nav, terrain } from "../player/walkers.testkit";
import { buildStation } from "../vehicles/station";
import { followFloor, rideHere } from "./heights";
import { routeGeometry } from "./marks";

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
  const rides = followFloor(route, route.steps[0]!.points[0]!.y, { solids: [], indoor: { floorAt }, heightAt });
  const ride = route.steps.findIndex((step) => /elevator/.test(step.text));
  expect(ride).toBeGreaterThan(0);
  // From the ground floor of Professional Faculties to the corridor below it.
  expect(route.steps[ride]!.points[0]!.y).toBeCloseTo(3.81, 1);
  expect(route.steps[ride + 1]!.points[0]!.y).toBeCloseTo(-1.12, 1);
  expect(route.steps[ride + 1]!.points[2]!.y).toBeCloseTo(-1.12, 1);
  expect(route.steps[ride]!.text).toBe("Take the elevator down 1 floor");
  expect(rides).toHaveLength(1);
  // The line on the floor goes on downstairs too.
  const line = routeGeometry(route, { indoor: { floorAt }, heightAt, snowAt: () => 0, ground: { kindAt: () => "grass" } } as never).getAttribute("position");
  const below = route.steps[ride + 1]!.points[2]!;
  const beside = Array.from({ length: line.count }, (_, i) => i).filter((i) => Math.hypot(line.getX(i) - below.x, line.getZ(i) - below.z) < 1);
  expect(beside.length).toBeGreaterThan(0);
  for (const i of beside) expect(line.getY(i)).toBeCloseTo(-1.12, 1);
  // People are told when they come close, and no longer once they are downstairs.
  const { x, z } = rides[0]!;
  expect(rideHere(rides, { x: x + 10, y: 3.81, z, indoors: true })).toBe(rides[0]);
  expect(rideHere(rides, { x: x + 30, y: 3.81, z, indoors: true })).toBeUndefined();
  expect(rideHere(rides, { x: x + 1, y: -1.12, z, indoors: true })).toBeUndefined();
});

test("a way out of a door in a bank stays on the floor of the door", () => {
  const step = (kind: "indoor" | "outdoor", ...zs: number[]) => ({ kind, text: "", metres: Math.abs(zs.at(-1)! - zs[0]!), seconds: 5, points: zs.map((z) => ({ x: 0, y: 0, z })) });
  const steps = [step("indoor", 5, 0), step("outdoor", 0, -2, -6)];
  // The lawn above ends half a metre before the door, and the yard begins.
  followFloor({ steps } as Route, 0, { solids: [], indoor: { floorAt: (_, z, y) => (z >= 0 && Math.abs(y) < 1 ? 0 : null) }, heightAt: (_, z) => (z > -0.5 ? 3.5 : 0) });
  expect(steps.flatMap((s) => s.points.map((p) => p.y))).toEqual([0, 0, 0, 0, 0]);
});

test("without a deck a route stays on the ground", () => {
  const route = nav.route("AD", "ICT", { preferIndoor: false, stepFree: false }, heightAt)!;
  const [start] = route.steps[0]!.points;
  followFloor(route, start!.y, { solids: [], indoor: null, heightAt });
  for (const p of route.steps.flatMap((step) => step.points)) expect(p.y).toBeCloseTo(heightAt(p.x, p.z), 5);
});
