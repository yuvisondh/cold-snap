import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import openings from "../../../data/osm/openings.json";
import { challengeFor } from "../game";
import { STATION } from "../nav";
import { floors, heightAt } from "./site.testkit";
import { nav, places } from "./walkers.testkit";

/** Entries that miss their door today. Whoever follows the way there walks through a wall. Take a line out when it is mended. */
const KNOWN = [
  [90.8, -241.1], [-499.6, 263.7], [-125.9, -146.1], [-382.2, 290.1], [13.6, 16.3], [-450.7, 306.2], [-308.2, 268.8], [47.3, -91.5], [49.2, -92.6], [200.2, 23.8],
  [-25.1, 37.4], [-22.4, 40.1], [-24.8, 41.1], [-30.8, 40.3], [-28.6, 39.0], [311.8, 166.8], [-285.6, 170.4], [125.3, -147.0], [124.0, -146.3],
] as const;

/** Set SAVE to a file name to get every place where a way goes into or out of modelled rooms, the most used first. */
test("the shown way enters buildings only through their doors", () => {
  const met = new Map<string, { times: number; x: number; z: number; off: number; outdoors: boolean; text: string }>();
  const follow = (from: string, to: string, preferIndoor: boolean) => {
    const points = nav.route(from, to, { preferIndoor, stepFree: false }, heightAt)?.steps.flatMap((s) => s.points.map((p) => ({ ...p, kind: s.kind }))) ?? [];
    let y = points[0] ? heightAt(points[0].x, points[0].z) : 0;
    let was: boolean | null = null;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      for (let d = 0; d < length; d += 0.1) {
        const [x, z] = [a.x + ((b.x - a.x) * d) / length, a.z + ((b.z - a.z) * d) / length];
        const floor: number | null = floors.floorAt(x, z, y) ?? (was ? null : floors.floorAt(x, z, y + 0.6));
        const inside: boolean = floor !== null;
        y = floor ?? heightAt(x, z);
        if (was !== null && inside !== was) {
          const name = `${x.toFixed(0)},${z.toFixed(0)}`;
          const old = met.get(name);
          if (old) old.times++;
          else {
            const [off, door] = besideDoor(x, y, z);
            met.set(name, { times: 1, x, z, off, outdoors: a.kind !== "indoor", text: `${inside ? "in " : "out"} ${x.toFixed(1)}, ${z.toFixed(1)}, height ${y.toFixed(1)}, ${a.kind}, ${off.toFixed(1)} m beside ${door}, ${from} to ${to}` });
          }
        }
        was = inside;
      }
    }
  };
  for (let day = 0; day < 60; day++) {
    const { from, to } = challengeFor(Date.parse("2026-12-26T18:00:00Z") + day * 86_400_000);
    for (const preferIndoor of [false, true]) follow(from.id, to.id, preferIndoor);
  }
  for (const { id } of places) for (const preferIndoor of [false, true]) follow(STATION, id, preferIndoor);

  const all = [...met.values()].sort((a, b) => b.times - a.times);
  if (process.env.SAVE) writeFileSync(process.env.SAVE, all.map((m) => `${m.times} ${m.text}`).join("\n"));
  expect(all.length).toBeGreaterThan(50);
  const missed = all.filter((m) => m.outdoors && m.off > 0.9 && !KNOWN.some(([x, z]) => Math.hypot(m.x - x, m.z - z) < 1.5));
  expect(missed.map((m) => m.text)).toEqual([]);
}, 60_000);

/** Metres to the side of the middle of the closest drawn opening, and which one it is. */
function besideDoor(x: number, y: number, z: number): [number, string] {
  let best: [number, string] = [99, "no opening"];
  for (const o of openings) {
    const [dx, dz] = [x - o.x, z - o.z];
    const side = Math.abs(dz * o.ax - dx * o.az);
    if (Math.abs(dx * o.ax + dz * o.az) < 3 && side < best[0] && Math.abs(o.y - y) < 2) best = [side, `the ${o.kind} of ${o.place}`];
  }
  return best;
}
