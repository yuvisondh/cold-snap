import { existsSync, readFileSync } from "node:fs";
import { MeshBasicMaterial, Triangle, Vector3 } from "three/webgpu";
import { expect, test } from "vitest";
import { REACH as HOLES } from "../buildings";
import { Leaves, type Box } from "./doors";
import { MODELS, modelsAround, type Face } from "./models.testkit";
import type { Plan } from "./plan";
import { REACH } from "./view";

const plan: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));

/** A door in no building's wall: the corridor under the walk of Professional Faculties has its own walls. */
const OWN_WALLS = [[92.87, 73.46]];

/** How far out the first wall stands for someone who looks at the door from 2 m away, or undefined where there is none. */
function firstWall(faces: Face[], right: number, up: number): number | undefined {
  let first: number | undefined;
  for (const { at: [a, b, c] } of faces) {
    // Walls seen from behind, or more than 30 degrees off the door's direction, do not count.
    if (Triangle.getNormal(a, b, c, new Vector3()).z < 0.86) continue;
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    const s = ((right - a.x) * (c.y - a.y) - (c.x - a.x) * (up - a.y)) / area;
    const t = ((b.x - a.x) * (up - a.y) - (right - a.x) * (b.y - a.y)) / area;
    if (s < 0 || t < 0 || s + t > 1) continue;
    const out = a.z + s * (b.z - a.z) + t * (c.z - a.z);
    if (out < 2 && out > (first ?? -3)) first = out;
  }
  return first;
}

test.runIf(existsSync(MODELS))("every door stands in the wall of its building, with no wall before it", { timeout: 120000 }, async () => {
  const wrong: string[] = [];
  const doors = plan.doors.filter((d) => !OWN_WALLS.some(([x, z]) => Math.hypot(d.x - x!, d.z - z!) < 0.1));
  for (const [door, { faces }] of await modelsAround(doors)) {
    // The door has cut its own hole, so its wall is what is left beside and above it.
    const walls = [[-1.35, 1.3], [1.35, 1.3], [-0.8, 2.7], [0, 2.7], [0.8, 2.7]].map(([right, up]) => firstWall(faces, right!, up!)).filter((out) => out !== undefined);
    const before = [-0.8, 0, 0.8].map((right) => firstWall(faces, right, 1.3) ?? 0);
    if (!walls.length || Math.min(...walls.map(Math.abs)) > 0.2 || Math.max(...before) > 0.2) {
      wrong.push(`${door.place} ${door.x}, ${door.z}: wall at ${walls.map((out) => (-out).toFixed(2)).join(" ")}, before it ${before.map((out) => out.toFixed(2)).join(" ")}`);
    }
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});

test.runIf(existsSync(MODELS)).each(["laptop", "phone"] as const)("from nowhere does a building show a hole whose door is not drawn, on a %s", (tier) => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`${name}.json`, MODELS), "utf8"));
  const leaves = new Leaves(plan.doors, new MeshBasicMaterial(), new MeshBasicMaterial());
  const drawn = leaves["shown"];
  const buildings = (read("index") as ({ id: string } & Box)[]).map(({ id, low, high }) => {
    const rows: [x: number, z: number, metres: number, metal?: string][] = read(id).doors ?? [];
    for (const [x, z, metres, metal] of rows) leaves.fit(x, z, metres, metal, { low, high });
    return { low, high, doors: plan.doors.filter((d) => rows.some(([x, z]) => Math.hypot(d.x - x, d.z - z) <= 0.2)) };
  }).filter((b) => b.doors.length);
  // A near model stays in view a little longer on the way out than it needs to appear.
  const near = HOLES[tier][0] * 1.15;
  const missing: string[] = [];
  let most = 0;
  for (let x = -1080; x < 480; x += 8) for (let z = -460; z < 480; z += 8) {
    const holes = buildings.filter(({ low, high }) => Math.hypot(Math.max(low[0]! - x, 0, x - high[0]!), Math.max(low[2]! - z, 0, z - high[2]!)) < near).flatMap((b) => b.doors);
    if (!holes.length) continue;
    leaves.update(1 / 60, { x: 0, z: 9999, speed: 0 }, [], { x, z }, REACH[tier].doors, 45);
    const doors = new Set(drawn.map((s) => s.swing.door));
    most = Math.max(most, holes.length);
    for (const d of holes) if (!doors.has(d)) missing.push(`${d.place} ${d.x}, ${d.z} from ${x}, ${z}`);
  }
  expect(most).toBeGreaterThan(20);
  expect(missing).toEqual([]);
});
