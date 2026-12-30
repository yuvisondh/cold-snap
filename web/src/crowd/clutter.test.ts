import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import frame from "../../../data/city/terrain.json";
import { CHUNK, Maker, type Dressing } from "../dressing/maker";
import { gridOf, type MappedStreets } from "../streets/heights";
import { Terrain } from "../world/terrain";
import type { World } from "../world/world";
import { Clutter } from "./clutter";
import { kindAt, nav, placeIds } from "./ground.testkit";
import type { Crowd } from "./sim";
import { sceneAt, stage } from "./stage.testkit";
import { pointOn, Ways, type Track } from "./ways";

/** The benches, racks and bins of the real campus. */
const read = (path: string) => readFileSync(new URL(`../../../data/${path}`, import.meta.url));
const json = <T>(path: string) => JSON.parse(read(path).toString()) as T;
const bytes = read("city/terrain.bin");
const terrain = new Terrain(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer));
const plan = new Maker([json<Dressing>("city/dressing.json"), json<Dressing>("osm/dressing.json")], json<MappedStreets>("osm/streets.json"), frame, gridOf(terrain, frame), CHUNK.laptop).plan();
const seats = [...plan.seats, ...plan.out.warm.seats];
const clutter = new Clutter(plan.clutter, kindAt);
clutter.grown();
const { near } = clutter;
const ids = [...placeIds, "STATION"];

it("knows the racks and benches of the campus", () => {
  expect(plan.clutter.length).toBeGreaterThan(500);
  // A rack in a sunken way, and a block of stone by the flag.
  for (const [x, z] of [[-217.2, -227.8], [-217.2, -226.4], [81.4, 30.35]] as const) expect(near(x, z, 0)).toBe(true);
  for (const [x, z] of [[-215.2, -227.8], [81.4, 32]] as const) expect([near(x, z, 0), near(x, z, 1.5)]).toEqual([false, true]);
});

it("nobody stands in a rack, a bench or a bin", () => {
  const found = new Map<string, number>();
  let all = 0;
  for (const snowDepth of [0, 0.2]) for (const [x, z] of [[-217, -228], [0, 0], [60, -20], [-342, -275], [206, 13], [434, -226], [-120, 60], [100, 120]] as const) {
    const crowd = stage(6, 3, { kindAt: clutter.kindAt, near, posts: plan.posts, seats });
    const scene = sceneAt("2026-01-14T12:20:00-07:00", x, z, 6, { weather: { temperature: -8, feelsLike: -8, windSpeed: 2, windFrom: 270, cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth, wetness: 0 } });
    crowd["sort"]();
    for (let i = 0; i < 1500; i++) {
      crowd[snowDepth ? "sweep" : "gather"](scene, true);
      for (const { pose } of crowd.people) {
        all++;
        if (near(pose.x, pose.z, 0.15)) found.set(`${snowDepth ? "sweeping" : "standing"} at ${pose.x.toFixed(1)}, ${pose.z.toFixed(1)}`, 1);
      }
      while (crowd.people.length) crowd["remove"](0);
    }
  }
  console.log(`${found.size} of ${all} people stand in something`);
  expect(all).toBeGreaterThan(5000);
  expect([...found.keys()]).toEqual([]);
});

it("walks lead round them, and hardly any is lost", () => {
  const ways = new Ways(nav, clutter.kindAt, ids);
  const at = { x: 0, z: 0, dx: 0, dz: 0 };
  const hits = new Map<string, number>();
  const tracks = new Set<Track>();
  for (const [from, { length }] of ways.doors) for (let d = 0; d < length; d++) for (const to of ways.doors.keys()) for (const track of ways.between(from, to, d, false)) tracks.add(track);
  for (const track of tracks) for (let i = 2; i < track.x.length - 3; i++) {
    for (const half of [0, 0.5]) {
      const low = half ? Math.max(track.low[i]!, track.low[i + 1]!) : track.low[i]!, high = half ? Math.min(track.high[i]!, track.high[i + 1]!) : track.high[i]!;
      // Most people walk half a metre right of the middle, and there their shoulders have room as well.
      for (const [lane, room] of [[low, 0], [Math.min(Math.max(0.5, low), high), 0.2], [high, 0]] as const) {
        pointOn(track, i + half, lane, at);
        if (!near(at.x, at.z, room)) continue;
        const place = `${at.x.toFixed(0)}, ${at.z.toFixed(0)}`;
        hits.set(place, (hits.get(place) ?? 0) + 1);
      }
    }
  }
  const worst = [...hits].sort((a, b) => b[1] - a[1]).map(([place, n]) => `${place} (${n})`);
  console.log(`${tracks.size} walks, ${worst.length} places where they touch something: ${worst.slice(0, 12).join("; ")}`);
  expect(worst).toEqual([]);
  // Without anything on the ground there are 6371.
  expect(tracks.size).toBeGreaterThan(6340);
}, 60_000);

it("makes room when things arrive after the people", () => {
  const list: World["clutter"] = [];
  const late = new Clutter(list, kindAt);
  const crowd: Crowd = stage(60, 4, { kindAt: late.kindAt, near: late.near, seats });
  const scene = sceneAt("2026-10-07T12:20:00-06:00", 80, 20, 60);
  crowd.update(1 / 30, scene);
  const { x, z } = crowd.people[0]!.pose;
  expect(late.grown()).toBe(false);
  list.push([x, z, 0.5, 0.5, 0]);
  expect([late.grown(), late.grown()]).toEqual([true, false]);
  crowd.makeWay();
  expect(crowd.people.filter((p) => !p.seated && late.near(p.pose.x, p.pose.z, 0.2))).toEqual([]);
  expect(crowd.people.length).toBeGreaterThan(5);
});
