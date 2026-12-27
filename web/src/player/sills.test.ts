import { expect, test } from "vitest";
import openings from "../../../data/osm/openings.json";
import { Follow } from "./route";
import { site } from "./site.testkit";

/** Two upper doors of Scurfield Hall open into the link to Mathison Hall, which has no rooms. No route leads there. */
const SHUT = [115, 116];

test.each([0, 0.2])("every public door can be walked through both ways, with %f m of snow", async (snow) => {
  const { walker, heightAt } = await site(snow);
  const wrong: string[] = [];
  let walked = 0;
  for (const d of openings) {
    const at = (out: number) => ({ x: d.x + d.ax * out, z: d.z + d.az * out });
    if (d.kind !== "door" || SHUT.includes(d.id)) continue;
    walked++;
    for (const inwards of [true, false]) {
      const [from, to] = inwards ? [at(3), at(-1.8)] : [at(-1.8), at(3)];
      // The way out starts where the way in ended: behind some doors the floor climbs.
      walker.place(from.x, from.z, 0, inwards ? heightAt(from.x, from.z) : walker.y);
      const follow = new Follow([from, at(0.5), to], 1);
      let [steps, jumps, before] = [0, 0, walker.y];
      for (let input = follow.next(walker.x, walker.z); input && steps < 900; input = follow.next(walker.x, walker.z), steps++) {
        walker.step(input, { speed: 1, sprint: false });
        if (walker.teleported || Math.abs(walker.y - before) > 0.25) jumps++;
        before = walker.y;
      }
      const short = Math.hypot(to.x - walker.x, to.z - walker.z);
      if (short > 0.8 || jumps || (inwards && Math.abs(walker.y - d.y) > 0.25)) {
        wrong.push(`${d.place} ${d.id} ${inwards ? "in" : "out"}: ${short.toFixed(1)} m short at ${walker.x.toFixed(1)}, ${walker.y.toFixed(2)}, ${walker.z.toFixed(1)}, ${jumps} jumps`);
      }
    }
  }
  expect(walked).toBeGreaterThan(120);
  expect(wrong).toEqual([]);
}, 120_000);
