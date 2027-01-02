import { writeFileSync } from "node:fs";
import { Vector3 } from "three/webgpu";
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

/** A roller door stands 0.8 m before the end of a way that has one, and nobody gets nearer to it than their own shoulders. */
const DOOR = 1.3;

/** A walk along a sunken way, `side` metres left of its middle, from 6 m before its start to its end or the door there. */
function walkIn([x, z]: readonly [number, number], side: (half: number) => number) {
  const { p, w, end } = mapped.ramps.reduce((a, b) => (Math.hypot(a.p[0]! - x, a.p[1]! - z) < Math.hypot(b.p[0]! - x, b.p[1]! - z) ? a : b));
  const line = Array.from({ length: p.length / 2 }, (_, i) => ({ x: p[i * 2]!, z: p[i * 2 + 1]! }));
  const [a, b] = [line[0]!, line[1]!];
  const far = 6 / Math.hypot(b.x - a.x, b.z - a.z);
  if (end) {
    const [c, d] = line.slice(-2) as [typeof a, typeof a];
    const short = DOOR / Math.hypot(d.x - c.x, d.z - c.z);
    line[line.length - 1] = { x: d.x - (d.x - c.x) * short, z: d.z - (d.z - c.z) * short };
  }
  line.unshift({ x: a.x - (b.x - a.x) * far, z: a.z - (b.z - a.z) * far });
  return line.map((q, i) => {
    const [c, d] = [line[Math.max(i - 1, 0)]!, line[Math.min(i + 1, line.length - 1)]!];
    const o = side(w / 2) / Math.hypot(d.x - c.x, d.z - c.z);
    return { x: q.x + (d.z - c.z) * o, z: q.z - (d.x - c.x) * o };
  });
}

/** Frames, 60 a second, that something may be between the camera and the person, and metres the camera may move in one, as in walks.test.ts. */
const [HIDDEN, JUMP] = [6, 0.3];

/** From the person to the camera, as the view sees it: turning the view with the mouse is not a jump. */
function offset(camera: { position: Vector3 }, yaw: number, person: { x: number; y: number; z: number }): Vector3 {
  const [x, z, cos, sin] = [camera.position.x - person.x, camera.position.z - person.z, Math.cos(yaw), Math.sin(yaw)];
  return new Vector3(x * cos + z * sin, camera.position.y - person.y, z * cos - x * sin);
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
      const seen = { frames: 0, hidden: 0, low: Infinity, close: Infinity, deep: 0, left: 0, jump: 0, first: "" };
      let last: Vector3 | null = null;
      for (const way of how === "guided" ? [down] : [down, [...down].reverse()]) {
        const follow = new Follow(way, pace);
        for (let i = 0; i < 60 * 40; i++) {
          const input = follow.next(walker.x, walker.z);
          if (!input) break;
          walker.step(input, { speed: 1, sprint: true });
          const away = (turn((view.yaw * 180) / Math.PI, (input.angle / 256) * 360) * Math.PI) / 180;
          view.update(1 / 60, walker, { turn: how === "mouse" ? Math.max(-0.1, Math.min(0.1, away * 0.25)) : 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: how === "guided" });
          const { x, y, z } = camera.position;
          const now = offset(camera, view.yaw, walker);
          if (last) seen.jump = Math.max(seen.jump, now.distanceTo(last));
          last = now;
          const why = view.seesPerson ? between() : "camera in the head";
          seen.frames++;
          if (why) seen.hidden++, seen.first ||= `${why}, person at ${walker.x.toFixed(1)}, ${walker.z.toFixed(1)}`;
          seen.low = Math.min(seen.low, y - footing.heightAt(x, z) - footing.snowAt(x, z));
          seen.close = Math.min(seen.close, Math.hypot(x - walker.x, y - walker.y - 1.5, z - walker.z));
          seen.deep = Math.max(seen.deep, top - walker.y);
        }
        seen.left = Math.max(seen.left, Math.hypot(way.at(-1)!.x - walker.x, way.at(-1)!.z - walker.z));
      }
      const row = `snow ${snow} ${name}, ${where}, pace ${pace}, ${how}: down ${seen.deep.toFixed(1)} m, ends ${seen.left.toFixed(1)} m short, hidden ${seen.hidden} of ${seen.frames} frames ${seen.first}, camera ${(seen.low * 100).toFixed(0)} cm over the ground, ${seen.close.toFixed(2)} m from the head, jumps ${seen.jump.toFixed(2)} m`;
      rows.push(row);
      // Everybody gets to both ends, and nothing comes between the camera and the person for longer than an eye notices.
      if (seen.hidden > HIDDEN || seen.low < 0.05 || seen.left > 1.6 || seen.jump > JUMP) bad.push(row);
    }
  }
  if (process.env.SAVE) writeFileSync(`${process.env.SAVE}-${snow}.txt`, rows.join("\n"));
  expect(bad).toEqual([]);
});

test.each([0.5, 0.32])("a quick turn of the view %s m beside a wall leaves the person in sight", async (beside) => {
  const { walker, view, camera, between, obstacles } = await site(0);
  const rows: string[] = [];
  const bad: string[] = [];
  for (const [name, start] of Object.entries(WAYS)) for (const side of [-1, 1]) for (const speed of [1.5, 3, 6]) {
    const [a, b] = walkIn(start, () => 0).slice(-2) as [{ x: number; z: number }, { x: number; z: number }];
    const long = Math.hypot(b.x - a.x, b.z - a.z);
    const [ex, ez] = [(b.x - a.x) / long, (b.z - a.z) / long];
    const [x, z] = [b.x - ex * 4, b.z - ez * 4];
    walker.place(x, z, (Math.atan2(ex, -ez) * 180) / Math.PI);
    const wall = obstacles.clearance(x, walker.y + 1.2, z, -ez * side, 0, ex * side, 6, false);
    if (wall === 6) continue;
    walker.place(x - ez * side * (wall - beside), z + ex * side * (wall - beside), walker.heading);
    view.snap(walker);
    let hidden = 0, jump = 0, last: Vector3 | null = null;
    for (let i = 0; i < 60 + (4 * Math.PI * 60) / speed; i++) {
      view.update(1 / 60, walker, { turn: i < 60 ? 0 : speed / 60, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
      if (!view.seesPerson || between()) hidden++;
      const now = offset(camera, view.yaw, walker);
      if (last) jump = Math.max(jump, now.distanceTo(last));
      last = now;
    }
    const row = `${name}, wall ${wall.toFixed(1)} m to the ${side < 0 ? "left" : "right"}, ${speed} rad/s: hidden ${hidden} frames in two turns, jumps ${jump.toFixed(2)} m`;
    rows.push(row);
    if (hidden > HIDDEN || jump > JUMP) bad.push(row);
  }
  if (process.env.SAVE) writeFileSync(`${process.env.SAVE}-turns-${beside}.txt`, rows.join("\n"));
  expect(rows.length).toBeGreaterThan(9);
  expect(bad).toEqual([]);
});

test.each([0, 0.2])("whoever comes from the high ground over a roller door stays on top, with %s m of snow", async (snow) => {
  const { walker } = await site(snow);
  const ends = mapped.ramps.filter((row) => row.end);
  expect(ends.length).toBe(2);
  const bad: string[] = [];
  for (const { p, w, f, l, r } of ends) {
    const [cx, cz, x, z] = p.slice(-4) as [number, number, number, number], long = Math.hypot(x - cx, z - cz);
    const [ex, ez] = [(x - cx) / long, (z - cz) / long];
    const [floor, rim] = [f.at(-1)!, Math.min(l.at(-1)!, r.at(-1)!)];
    const from = (back: number, side: number) => walker.place(x + ex * back - ez * side, z + ez * back + ex * side, 0, rim);
    const angle = Math.round((Math.atan2(-ex, ez) / (2 * Math.PI)) * 256) & 255;
    const fell = () => walker.y < (floor + rim) / 2 && `${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`;
    for (let side = 0.4 - w / 2; side < w / 2 - 0.3; side += 0.5) {
      from(-0.45, side);
      for (let t = 0; t < 60; t++) walker.step({ angle, push: 0, pace: 0, jump: false }, { speed: 1, sprint: true });
      if (fell()) bad.push(`put down on top, ${side.toFixed(1)} beside the middle: ${fell()}`);
      // Walking there from 4 m behind it: slowly, at a run, and with jumps.
      for (const [pace, jump] of [[0, 0], [1, 0], [2, 40]] as const) {
        from(4, side);
        for (let t = 0; t < 300; t++) walker.step({ angle, push: 15, pace, jump: jump > 0 && t % jump === 0 }, { speed: 1, sprint: true });
        if (fell()) bad.push(`from behind, ${side.toFixed(1)} beside the middle at pace ${pace}: ${fell()}`);
      }
    }
  }
  expect(bad).toEqual([]);
});

test("a roller door stays shut for whoever comes down to it", async () => {
  const { walker } = await site(0);
  const through: string[] = [];
  for (const { p, w, f } of mapped.ramps.filter((row) => row.end)) {
    const [cx, cz, x, z] = p.slice(-4) as [number, number, number, number], long = Math.hypot(x - cx, z - cz);
    const [ex, ez] = [(x - cx) / long, (z - cz) / long];
    for (let side = 0.6 - w / 2; side < w / 2 - 0.5; side += 0.5) for (const pace of [0, 1, 2] as const) {
      walker.place(x - ex * 5 - ez * side, z - ez * 5 + ex * side, 0, f.at(-1)!);
      const angle = Math.round((Math.atan2(ex, -ez) / (2 * Math.PI)) * 256) & 255;
      for (let t = 0; t < 300; t++) walker.step({ angle, push: 15, pace, jump: pace === 2 && t % 40 === 0 }, { speed: 1, sprint: true });
      // The frame stands 0.8 m before the end, and a body is 0.28 m thick from its middle.
      const short = (x - walker.x) * ex + (z - walker.z) * ez;
      if (short < 1 || short > 1.4) through.push(`${side.toFixed(1)} beside the middle at pace ${pace}: ${short.toFixed(2)} m before the end`);
    }
  }
  expect(through).toEqual([]);
});
