import { writeFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import mapped from "../../../data/osm/streets.json";
import { Follow } from "./route";
import { site } from "./site.testkit";
import { turn } from "./walker";

vi.setConfig({ testTimeout: 120000 });

/** Ways cut into the ground between upright walls, by their open start: the lane, the way between the halls, the lawn below the 25 steps. */
const WAYS = { "Oval lane": [-358.5, 92], "Craigie Hall": [40.2, 150], "25 steps": [-180.9, -207.5] } as const;
/** How the view turns: by itself while keys are held, with the mouse, or on a guided walk, which never turns back. */
const VIEWS = ["keys", "mouse", "guided"] as const;

/** A walk along a sunken way, `side` metres left of its middle, from 6 m before its start to its end. */
function walkIn([x, z]: readonly [number, number], side: (half: number) => number) {
  const { p, w } = mapped.ramps.reduce((a, b) => (Math.hypot(a.p[0]! - x, a.p[1]! - z) < Math.hypot(b.p[0]! - x, b.p[1]! - z) ? a : b));
  const line = Array.from({ length: p.length / 2 }, (_, i) => ({ x: p[i * 2]!, z: p[i * 2 + 1]! }));
  const [a, b] = [line[0]!, line[1]!];
  const far = 6 / Math.hypot(b.x - a.x, b.z - a.z);
  line.unshift({ x: a.x - (b.x - a.x) * far, z: a.z - (b.z - a.z) * far });
  return line.map((q, i) => {
    const [c, d] = [line[Math.max(i - 1, 0)]!, line[Math.min(i + 1, line.length - 1)]!];
    const o = side(w / 2) / Math.hypot(d.x - c.x, d.z - c.z);
    return { x: q.x + (d.z - c.z) * o, z: q.z - (d.x - c.x) * o };
  });
}

test.each([0, 0.2])("the camera stays out of the walls down a sunken way and back up, with %s m of snow", async (snow) => {
  const { walker, view, camera, between, footing } = await site(snow);
  const rows: string[] = [];
  const bad: string[] = [];
  for (const [name, start] of Object.entries(WAYS)) for (const [where, side] of [["middle", () => 0], ["right", (h: number) => 0.5 - h], ["left", (h: number) => h - 0.5]] as const) {
    for (const pace of [0, 1, 2] as const) for (const how of VIEWS) {
      const down = walkIn(start, side);
      walker.place(down[0]!.x, down[0]!.z, (Math.atan2(down[1]!.x - down[0]!.x, down[0]!.z - down[1]!.z) * 180) / Math.PI);
      const top = walker.y;
      view.snap(walker);
      const seen = { frames: 0, hidden: 0, low: Infinity, close: Infinity, deep: 0, left: 0, first: "" };
      for (const way of how === "guided" ? [down] : [down, [...down].reverse()]) {
        const follow = new Follow(way, pace);
        for (let i = 0; i < 60 * 40; i++) {
          const input = follow.next(walker.x, walker.z);
          if (!input) break;
          walker.step(input, { speed: 1, sprint: true });
          const away = (turn((view.yaw * 180) / Math.PI, (input.angle / 256) * 360) * Math.PI) / 180;
          view.update(1 / 60, walker, { turn: how === "mouse" ? Math.max(-0.1, Math.min(0.1, away * 0.25)) : 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: how === "guided" });
          const { x, y, z } = camera.position;
          const why = view.seesPerson ? between() : "camera in the head";
          seen.frames++;
          if (why) seen.hidden++, seen.first ||= `${why}, person at ${walker.x.toFixed(1)}, ${walker.z.toFixed(1)}`;
          seen.low = Math.min(seen.low, y - footing.heightAt(x, z) - footing.snowAt(x, z));
          seen.close = Math.min(seen.close, Math.hypot(x - walker.x, y - walker.y - 1.5, z - walker.z));
          seen.deep = Math.max(seen.deep, top - walker.y);
        }
        seen.left = Math.max(seen.left, Math.hypot(way.at(-1)!.x - walker.x, way.at(-1)!.z - walker.z));
      }
      const row = `snow ${snow} ${name}, ${where}, pace ${pace}, ${how}: down ${seen.deep.toFixed(1)} m, ends ${seen.left.toFixed(1)} m short, hidden ${seen.hidden} of ${seen.frames} frames ${seen.first}, camera ${(seen.low * 100).toFixed(0)} cm over the ground, ${seen.close.toFixed(2)} m from the head`;
      rows.push(row);
      // Everybody gets to both ends, and nothing comes between the camera and the person for longer than an eye notices.
      if (seen.hidden > 6 || seen.low < 0.05 || seen.left > 1.6) bad.push(row);
    }
  }
  if (process.env.SAVE) writeFileSync(`${process.env.SAVE}-${snow}.txt`, rows.join("\n"));
  expect(bad).toEqual([]);
});
