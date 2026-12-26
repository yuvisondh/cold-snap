import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import roads from "../../../data/osm/roads.json";
import { headsignOf, shapeOf, stopOf, vehiclesAt, type Path } from "../transit";
import { CAMPUS } from "../world/world";
import { Terrain } from "../world/terrain";
import { BUS } from "./bus";
import { busAt, Buses, BusRoads, busPoses, discs } from "./buses";
import { buildLanes, drapeLanes, type Road } from "./lanes";
import type { Pose } from "./line";
import { onDeck } from "./overpass";
import { across, PLATFORM } from "./place";
import { redLine } from "./track";
import { carLength, TRUCK } from "./train";
import { carPoses, Trains } from "./trains";

const file = readFileSync(new URL("../../../data/city/terrain.bin", import.meta.url));
const terrain = new Terrain(new Uint16Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)));
const ground = (x: number, z: number) => terrain.heightAt(x, z);
const { north, south } = redLine(ground);
const [a, b] = [stopOf("6816")!, stopOf("8566")!];
const stops = { north: [a.x, a.z], south: [b.x, b.z] } as const;
const onMap = ({ x, z }: { x: number; z: number }) => x > CAMPUS.minX && x < CAMPUS.maxX && z > CAMPUS.minZ && z < CAMPUS.maxZ;
const START = Date.parse("2026-12-14T08:00:00-07:00");

test("trains stay on the rails, stop at the platform with open doors, and never jump", () => {
  const trains = new Trains(north, south, stops);
  const before = new Map<string, Pose>();
  let stopped = 0;
  const seen = new Set<string>();
  for (let i = 0; i < 20 * 900; i++) {
    trains.update(vehiclesAt(START + i * 50, null), 0.05);
    for (const train of trains.all.values()) {
      seen.add(train.id);
      const middle = train.line.at(train.s);
      // Motion is checked at every step, the shape of the whole train twice a second.
      for (let car = 0; car < train.cars && i % 10 === 0; car++) {
        const { joint, front, rear } = carPoses(train, car, TRUCK);
        for (const p of [joint, front, rear]) if (onMap(p)) expect(train.line.nearest(p.x, p.z).distance).toBeLessThan(0.02);
        // The rigid half between its two supports cuts the curve a little; it has to stay within 10 cm of the track.
        for (const p of [front, rear]) if (onMap(p)) expect(train.line.nearest((p.x + joint.x) / 2, (p.z + joint.z) / 2).distance).toBeLessThan(0.1);
      }
      const last = before.get(train.id);
      if (last && onMap(middle)) expect(Math.hypot(middle.x - last.x, middle.z - last.z), `${train.id} at ${middle.x}, ${middle.z}`).toBeLessThan(23 * 0.05 + 0.05);
      before.set(train.id, middle);
      if (train.doors === 1) {
        stopped++;
        expect(train.v).toBeLessThan(0.07);
        const [at, off] = across(middle.x, middle.z);
        const half = (train.cars * carLength(train.kind)) / 2;
        expect(at - half).toBeGreaterThan(PLATFORM.start - 2);
        expect(at + half).toBeLessThan(PLATFORM.end + 2);
        // Doors open towards the platform: its middle is on that side.
        const left = [middle.dz, -middle.dx] as const;
        const toPlatform = (off > 0 ? -1 : 1) * (left[0] * 0.8964 - left[1] * 0.4433);
        expect(train.platformLeft).toBe(toPlatform > 0);
      }
    }
  }
  expect(seen.size).toBeGreaterThan(4);
  expect(stopped).toBeGreaterThan(200);
}, 60000);

test("buses keep to the right-hand lane, bend at the joint, and never jump or touch", () => {
  const lanes = buildLanes(roads as unknown as Road[], CAMPUS, []);
  drapeLanes(lanes, { rough: ground }, { rough: onDeck(ground) });
  const roadsOf = new BusRoads(lanes, { rough: ground }, { rough: onDeck(ground) });
  const buses = new Buses(roadsOf, (id) => shapeOf(id) ?? []);
  const before = new Map<string, { x: number; z: number }>();
  let [onLane, checked, jumps] = [0, 0, 0];
  const busy = lanes.filter((l) => !l.turn);
  for (let i = 0; i < 10 * 900; i++) {
    buses.update(vehiclesAt(START + i * 100, null), 0.1, []);
    const all = [...buses.all.values()];
    for (const bus of all) {
      const p = busAt(bus, 0);
      const last = before.get(bus.key);
      if (last && onMap(p)) {
        const step = Math.hypot(p.x - last.x, p.z - last.z);
        if (step > 2.2) { jumps++; console.log(`JUMP ${i / 10}s ${bus.key} ${bus.id} route ${bus.route} ${last.x.toFixed(0)},${last.z.toFixed(0)} to ${p.x.toFixed(0)},${p.z.toFixed(0)}`); }
      }
      before.set(bus.key, p);
      if (i % 50 === 0 && onMap(p)) {
        for (const { part, back, front } of busPoses(bus)) {
          const short = BUS[part].base - Math.hypot(front.x - back.x, front.z - back.z);
          expect(short, `route ${bus.route} bends too sharply at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`).toBeLessThan(bus.pass ? 1.1 : 0.6);
        }
        const near = busy.map((l) => ({ l, ...l.line.nearest(p.x, p.z) })).sort((q, r) => q.distance - r.distance)[0]!;
        if (near.distance < 6 && near.s > 1 && near.s < near.l.line.length - 1) {
          checked++;
          const q = near.l.line.at(near.s);
          if (near.distance < 1.6 && q.dx * p.dx + q.dz * p.dz > 0.8) onLane++;
        }
      }
    }
    if (i % 10 === 0) {
      for (const [k, one] of all.entries()) for (const two of all.slice(k + 1)) {
        const [p, q] = [discs(one), discs(two)];
        const gap = Math.min(...p.flatMap((c) => q.map((d) => Math.hypot(c.x - d.x, c.z - d.z))));
        if (onMap(p[0]!)) expect(gap, `${one.route} and ${two.route} at ${p[0]!.x.toFixed(0)}, ${p[0]!.z.toFixed(0)}, ${i / 10} s`).toBeGreaterThan(2.4);
      }
    }
    if (i === 0) for (const bus of all) expect(headsignOf(bus.id)).toBeTruthy();
  }
  expect(jumps).toBe(0);
  expect(onLane / checked).toBeGreaterThan(0.8);
}, 60000);

test("a bus that starts its next trip stays while its new line is made, and no frame makes a whole line", () => {
  const flat = { rough: () => 0 };
  const lanes = buildLanes(roads as unknown as Road[], CAMPUS, []);
  drapeLanes(lanes, flat, flat);
  const points = (shift: number) => Array.from({ length: 300 }, (_, i) => [-400 + i * 3, shift + Math.sin(i / 20) * 40] as [number, number]);
  const paths: Record<string, Path[]> = { first: [{ from: 0, points: points(0) }], second: [{ from: 0, points: points(4) }] };
  const buses = new Buses(new BusRoads(lanes, flat, flat), (id) => paths[id]!);
  const [x, z] = points(0)[150]!;
  const at = (id: string) => ({ id, route: "20", kind: "bus" as const, x, z, heading: 90, source: "estimated" as const });
  buses.update([at("first")], 0.1, []);
  const { key } = buses.list[0]!;
  let waited = 0;
  for (let i = 0; i < 60; i++) {
    buses.update([at("second")], 0.1, []);
    expect(buses.list.map((bus) => bus.key), `frame ${i}`).toEqual([key]);
    if (buses.list[0]!.id === "first") waited++;
  }
  expect(buses.list[0]!.id).toBe("second");
  expect(waited).toBeGreaterThan(2);
  expect(waited).toBeLessThan(30);
}, 60000);
