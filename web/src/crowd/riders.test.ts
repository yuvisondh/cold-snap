import { expect, it } from "vitest";
import { noNav, type Nav } from "../nav";
import type { Platform } from "../world/world";
import { Riders } from "./riders";
import { sceneAt, stage } from "./stage.testkit";

const [x0, z0, ax, az, bx, bz] = [434.5, -226.5, 0.4433, 0.8964, 0.8964, -0.4433];
const platform: Platform = {
  start: -41, end: 63.8, west: -2.82, east: 5.45, things: [],
  closed: [{ a0: -24.3, a1: 22, b0: -0.885, b1: 3.515 }, { a0: 27.8, a1: 32.8, b0: -0.685, b1: 3.315 }],
  point: (a, b) => ({ x: x0 + ax * a + bx * b, y: 5, z: z0 + az * a + bz * b }),
};
const across = (p: { x: number; z: number }) => [(p.x - x0) * ax + (p.z - z0) * az, (p.x - x0) * bx + (p.z - z0) * bz] as const;

/** One minute at the station with a train at the west edge from second 25 to 43. */
function minute(hour: string, seed: number, map?: Nav) {
  const crowd = stage(50, seed, {}, map);
  const riders = new Riders(crowd, { kindAt: () => "path", heightAt: () => 0, snowAt: () => 0, posts: [], seats: [] }, [], true);
  const scene = sceneAt(`2026-10-07T${hour}:00-06:00`, 434, -226, 24);
  // Doors on the west edge, facing the platform.
  const heading = (Math.atan2(bx, -bz) * 180) / Math.PI;
  const doors = [-20, -8, 4, 16, 28, 40].map((a, i) => ({ id: `t/${i}`, vehicle: "t", ...platform.point(a, platform.west - 0.05), y: 5, heading }));
  const waited = new Set<unknown>(), off = new Set<unknown>();
  let on = 0, outside = 0, inside = 0, steps = 0;
  for (let f = 0; f < 60 * 30; f++) {
    const t = f / 30;
    const open = t > 25 && t < 43;
    const before = new Set(crowd.people);
    riders.update(scene, platform, open ? doors : []);
    for (const p of crowd.people) if (open && !before.has(p) && p.deck && !p.stop) off.add(p);
    crowd.update(1 / 30, scene);
    if (t < 25) crowd.people.forEach((p) => p.deck && p.stop === "west" && waited.add(p));
    for (const p of crowd.people) {
      if (!p.deck) continue;
      steps++;
      const [a, b] = across(p.pose);
      const door = doors.some((d) => Math.hypot(d.x - p.pose.x, d.z - p.pose.z) < 1.6);
      if ((b < platform.west + 0.15 || b > platform.east - 0.15) && !door) outside++;
      const house = Math.abs(a - 14.9) < 0.9 || Math.abs(a + 2.6) < 0.9;
      if (a > -24.1 && a < 21.8 && b > -0.7 && b < 3.3 && !house) inside++;
    }
    if (t === 50) on = [...waited].filter((p) => !crowd.people.includes(p as never)).length;
  }
  return { waited: waited.size, on, off: off.size, outside: outside / steps, inside: inside / steps };
}

it.each(["08:30", "16:30"])("lets people off a train and on again at %s, and keeps the rest on the platform", (hour) => {
  // How many come is chance, and any change of the paths deals it anew: so many trains, and their mean.
  const trains = Array.from({ length: 12 }, (_, i) => minute(hour, i + 1));
  const mean = (of: "waited" | "on" | "off") => trains.reduce((sum, t) => sum + t[of], 0) / trains.length;
  console.log(hour, "waited", mean("waited").toFixed(1), "on", mean("on").toFixed(1), "off", mean("off").toFixed(1));
  if (hour < "12") expect(mean("off")).toBeGreaterThan(4);
  else expect(mean("waited")).toBeGreaterThan(5), expect(mean("on")).toBeGreaterThan(3);
  for (const train of trains) expect(train.outside).toBeLessThan(0.002), expect(train.inside).toBeLessThan(0.002);
}, 60_000);

it("goes on without the walking map: trains come and go, and nobody walks about", () => {
  const map = noNav();
  const trains = Array.from({ length: 6 }, (_, i) => [minute("08:30", i + 1, map), minute("16:30", i + 1, map)]).flat();
  expect(trains.reduce((sum, t) => sum + t.off, 0)).toBeGreaterThan(6);
  expect(trains.reduce((sum, t) => sum + t.on, 0)).toBeGreaterThan(6);
  for (const train of trains) expect(train.outside).toBeLessThan(0.002), expect(train.inside).toBeLessThan(0.002);

  const crowd = stage(250, 5, {}, map);
  for (const [when, x, z] of [["2026-10-07T12:20:00-06:00", -183, -34], ["2026-07-08T12:20:00-06:00", 60, 20], ["2026-01-14T09:05:00-07:00", -30, -240]] as const) {
    const scene = sceneAt(when, x, z, 250);
    for (let f = 0; f < 30 * 20; f++) crowd.update(1 / 30, scene);
    expect(crowd.people).toEqual([]);
  }
});
