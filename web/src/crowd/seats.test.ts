import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import frame from "../../../data/city/terrain.json";
import { Terrain } from "../world/terrain";
import { BONE, FLESH, POSE } from "./motion";
import { makePose, sitDown, type Seat } from "./people";
import { motion, sceneAt, stage } from "./stage.testkit";

const bones = new Float32Array(POSE);
const read = (path: string) => readFileSync(new URL(`../../../data/${path}`, import.meta.url));
const json = (path: string) => JSON.parse(read(path).toString()) as unknown;

/** Sits a body of this size down and measures it. */
function sit(seat: Seat, sex: "f" | "m", height: number, floorAt: (x: number, z: number) => number) {
  const pose = { ...makePose(motion.clip(sex, "sit"), () => 0.4), height, girth: 1 };
  sitDown(pose, seat, floorAt);
  motion.write(pose, bones, 0);
  const at = (bone: number) => motion.jointAt(sex, bone, bones, 0);
  const far = (a: number, b: number) => Math.hypot(...at(a).map((v, k) => v - at(b)[k]!));
  const hips = (at(BONE.leftThigh)[1] + at(BONE.rightThigh)[1]) / 2;
  const feet = [BONE.leftFoot, BONE.rightFoot];
  return {
    /** The underside of the thighs above the seat. */
    gap: hips - FLESH * height - seat.y,
    /** Balls of the feet above the ground they are over. */
    soles: feet.map((f) => at(f + 1)[1] - floorAt(at(f + 1)[0], at(f + 1)[2])),
    legs: [14, 15, 18, 19].map((b) => far(b, b + 1) / height),
    knees: (at(15)[1] + at(19)[1]) / 2 - pose.y,
    pose,
  };
}

const spot = (y: number): Seat => ({ x: 3, y, z: -7, heading: 75, table: false });

describe("sitting", () => {
  it.each([0.33, 0.4, 0.455, 0.48, 0.52])("fits a seat %f m high with both feet on the ground", (y) => {
    for (const sex of ["f", "m"] as const) for (const height of [0.92, 1, 1.05]) {
      const { gap, soles, legs, knees } = sit(spot(y), sex, height, () => 0);
      expect(Math.abs(gap)).toBeLessThan(0.012);
      for (const sole of soles) expect(Math.abs(sole)).toBeLessThan(0.045);
      const plain = sit(spot(0.48), sex, 1, () => 0).legs;
      legs.forEach((l, i) => expect(Math.abs(l - plain[i]!), `leg bone ${i}`).toBeLessThan(0.02));
      expect(knees).toBeGreaterThan(0.4);
      expect(knees).toBeLessThan(0.62);
    }
  });

  it("keeps the feet at their natural distance where the seat stands on something raised", () => {
    const { gap, pose } = sit(spot(1.1), "m", 1, () => 0);
    expect(Math.abs(gap)).toBeLessThan(0.012);
    expect(1.1 - pose.y).toBeCloseTo(0.46, 2);
  });

  it("reaches down or pulls the knees up on a slope", () => {
    for (const drop of [-0.15, 0.17]) {
      const { gap, soles } = sit(spot(0.455), "f", 1, (x) => -drop * ((x - 3) / 0.45 / Math.sin((75 * Math.PI) / 180)));
      expect(Math.abs(gap)).toBeLessThan(0.012);
      for (const sole of soles) expect(Math.abs(sole)).toBeLessThan(0.12);
    }
  });

  // Dressing puts chairs away when the season changes, while people sit on them.
  it.each([["sits on", "seated", 0, 15], ["sweeps", "sweeping", 0.2, -5]] as const)("ends when the chair somebody %s is put away", (_, doing, snowDepth, warmth) => {
    const seats = Array.from({ length: 24 }, (_, i): Seat => ({ x: 60 + (i % 6) * 5, y: 0.46, z: -20 + Math.floor(i / 6) * 5, heading: 0, table: false }));
    const crowd = stage(120, 5, { seats, kindAt: () => "path" });
    const scene = sceneAt("2026-10-07T12:55:00-06:00", 70, -12, 120);
    Object.assign(scene.weather, { snowDepth, temperature: warmth, feelsLike: warmth });
    const busy = () => crowd.people.filter((p) => p[doing]);
    for (let f = 0; f < 900 && !busy().length; f++) crowd.update(1 / 30, scene);
    expect(busy().length).toBeGreaterThan(0);
    const near = (s: Seat) => busy().some((p) => Math.hypot(p.pose.x - s.x, p.pose.z - s.z) < 0.8);
    seats.splice(0, Infinity, ...seats.filter((s) => !near(s)));
    scene.hidden = () => false; // even before the visitor's eyes
    const there = crowd.people.length;
    crowd.update(1 / 30, scene);
    for (const p of busy()) expect(seats.some((s) => Math.hypot(p.pose.x - s.x, p.pose.z - s.z) < 0.8)).toBe(true);
    expect(crowd.people.length).toBeGreaterThan(there - 12); // everybody else stays
  });

  // The dressing module places the seats.
  const makers = import.meta.glob("../dressing/maker.ts") as Record<string, () => Promise<{ Maker: new (...a: unknown[]) => { plan(): { seats: Seat[] }; floor(x: number, z: number): number } }>>;
  const load = Object.values(makers)[0];
  it.skipIf(!load)("puts the hips at seat height on every seat of the campus", async () => {
    const [{ Maker }, { gridOf }] = await Promise.all([load!(), import("../streets/heights")]);
    const bytes = read("city/terrain.bin");
    const terrain = new Terrain(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer));
    const maker = new Maker([json("city/dressing.json"), json("osm/dressing.json")], json("osm/streets.json"), frame, gridOf(terrain, frame));
    const { seats } = maker.plan();
    expect(seats.length).toBeGreaterThan(300);
    const bad: string[] = [];
    seats.forEach((seat, i) => {
      const { gap, soles } = sit(seat, i % 2 ? "f" : "m", [0.92, 1, 1.05][i % 3]!, (x, z) => maker.floor(x, z));
      if (Math.abs(gap) > 0.012 || soles.some((s) => Math.abs(s) > 0.12)) bad.push(`${seat.x.toFixed(1)},${seat.z.toFixed(1)}: hips ${gap.toFixed(3)}, soles ${soles.map((s) => s.toFixed(3))}`);
    });
    expect(bad).toEqual([]);
  });
});
