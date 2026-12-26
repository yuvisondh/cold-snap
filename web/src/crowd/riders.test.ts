import { expect, it } from "vitest";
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

it.each(["08:30", "16:30"])("lets people off a train and on again at %s, and keeps the rest on the platform", (hour) => {
  const crowd = stage(50);
  const riders = new Riders(crowd, { kindAt: () => "path", heightAt: () => 0, snowAt: () => 0, posts: [], seats: [] }, [], true);
  const scene = sceneAt(`2026-10-07T${hour}:00-06:00`, 434, -226, 24);
  // Doors on the west edge, facing the platform.
  const heading = (Math.atan2(bx, -bz) * 180) / Math.PI;
  const doors = [-20, -8, 4, 16, 28, 40].map((a, i) => ({ id: `t/${i}`, vehicle: "t", ...platform.point(a, platform.west - 0.05), y: 5, heading }));
  const waited = new Set<unknown>(), off = new Set<unknown>();
  let on = 0, outside = 0, inside = 0, steps = 0;
  for (let f = 0; f < 60 * 60; f++) {
    const t = f / 60;
    const open = t > 25 && t < 43;
    const before = new Set(crowd.people);
    riders.update(scene, platform, open ? doors : []);
    for (const p of crowd.people) if (open && !before.has(p) && p.deck && !p.stop) off.add(p);
    crowd.update(1 / 60, scene);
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
    if (f === 60 * 50) on = [...waited].filter((p) => !crowd.people.includes(p as never)).length;
  }
  if (outside || inside || !on) console.log(hour, { waited: waited.size, on, off: off.size, outside, inside, steps });
  if (hour < "12") expect(off.size).toBeGreaterThan(4);
  else expect(waited.size).toBeGreaterThan(5), expect(on).toBeGreaterThan(3);
  expect(outside / steps).toBeLessThan(0.002);
  expect(inside / steps).toBeLessThan(0.002);
}, 60_000);
