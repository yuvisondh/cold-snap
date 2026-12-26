import { describe, expect, it } from "vitest";
import { kindAt } from "./ground.testkit";
import { BONE, POSE } from "./motion";
import type { Crowd, Person } from "./sim";
import { motion, sceneAt, stage } from "./stage.testkit";
import { CROSSING } from "./ways";

const PLACES = [["the library", 60, -20], ["the east side", 250, -60], ["the south side", -150, 200], ["the station", 380, -200]] as const;

/** Runs a class change and calls `look` once a second. */
function run(crowd: Crowd, scene: ReturnType<typeof sceneAt>, seconds: number, look: (people: readonly Person[]) => void, each?: () => void): void {
  for (let f = 0; f < seconds * 30; f++) {
    crowd.update(1 / 30, scene);
    scene.time += 1000 / 30;
    each?.();
    if (f % 30 === 29) look(crowd.people);
  }
}

const onCrossing = (p: Person) => {
  const i = Math.round(p.s);
  return !!p.track && [-3, -2, -1, 0, 1, 2, 3].some((k) => (p.track!.flags[i + k] ?? 0) & CROSSING);
};

describe("people on campus", () => {
  it.each(PLACES)("around %s they stay out of walls and roads and off each other", (name, x, z) => {
    const count = { all: 0, wall: 0, road: 0, grass: 0, alike: 0, touch: 0, stuck: 0, friends: 0 };
    const walls: string[] = [];
    const why: Record<string, number> = {};
    run(stage(250), sceneAt("2026-10-07T10:50:30-06:00", x, z, 250), 100, (people) => {
      for (const p of people) {
        count.all++;
        const kind = kindAt(p.pose.x, p.pose.z);
        const door = p.track && (p.s < 3 || p.s > p.track.length - 3);
        if (kind === "building" && !door) count.wall++, walls.push(`${p.pose.x.toFixed(0)},${p.pose.z.toFixed(0)}`);
        if (kind === "road" && !door && !onCrossing(p)) count.road++;
        if (kind === "grass") count.grass++;
        if (p.stuck > 5) count.stuck++;
        if (p.group) count.friends++;
        for (const q of people) {
          if (q.row <= p.row) continue;
          const apart = Math.hypot(q.pose.x - p.pose.x, q.pose.z - p.pose.z);
          if (apart < 8 && q.figure === p.figure) count.alike++;
          if (apart < 0.35 && !door) {
            count.touch++;
            const how = `${q.group && q.group === p.group ? "friends" : ""}${p.track ? "" : " p stands"}${q.track ? "" : " q stands"}${p.track && q.track ? (p.vx * q.vx + p.vz * q.vz < 0 ? " opposite" : " same way") : ""}${p.track && p.track.high[Math.round(p.s)]! - p.track.low[Math.round(p.s)]! < 0.7 ? " narrow" : ""}`;
            why[how] = (why[how] ?? 0) + 1;
          }
        }
      }
    });
    const share = Object.fromEntries(Object.entries(count).map(([k, v]) => [k, +(v / count.all).toFixed(4)]));
    console.log(name, count.all, JSON.stringify(share), [...new Set(walls)].slice(0, 12).join(" "), JSON.stringify(why));
    expect(count.all).toBeGreaterThan(3000);
    expect(share.wall).toBeLessThan(0.002);
    expect(share.road).toBeLessThan(0.002);
    expect(share.grass).toBeLessThan(0.12);
    expect(share.stuck).toBeLessThan(0.01);
    expect(share.touch).toBeLessThan(0.01);
    expect(share.alike).toBeLessThan(0.01);
    expect(share.friends).toBeGreaterThan(0.4);
  }, 120_000);

  it("plants feet: nobody slides while walking the paths", () => {
    const crowd = stage(80);
    const bones = new Float32Array(POSE);
    const paths = new Map<string, [number, number, number][]>();
    run(crowd, sceneAt("2026-10-07T10:51:00-06:00", 60, -20, 80), 40, () => {}, () => {
      for (const p of crowd.people) {
        const { clip } = p.pose;
        if (!clip.stride || p.pose.before || p.slip > 0) continue;
        motion.write(p.pose, bones, 0);
        for (const foot of [BONE.leftFoot + 1, BONE.rightFoot + 1]) {
          const key = `${p.row} ${p.seed} ${clip.name} ${foot}`;
          if (!paths.has(key)) paths.set(key, []);
          paths.get(key)!.push(motion.jointAt(p.pose.sex, foot, bones, 0));
        }
      }
    });
    const slides: number[] = [];
    for (const path of paths.values()) {
      const lowest = Math.min(...path.map((p) => p[1]));
      let from: [number, number, number] | null = null;
      let worst = 0;
      for (const p of path) {
        if (p[1] < lowest + 0.006 && (!from || Math.hypot(p[0] - from[0], p[2] - from[2]) < 0.3)) {
          from ??= p;
          worst = Math.max(worst, Math.hypot(p[0] - from[0], p[2] - from[2]));
        } else if (from) slides.push(worst), from = null, worst = 0;
      }
    }
    slides.sort((a, b) => a - b);
    console.log(`${slides.length} steps, middle ${slides[slides.length >> 1]!.toFixed(4)}, 95% ${slides[Math.floor(slides.length * 0.95)]!.toFixed(4)}, 99% ${slides[Math.floor(slides.length * 0.99)]!.toFixed(4)}`);
    expect(slides.length).toBeGreaterThan(1500);
    expect(slides[Math.floor(slides.length * 0.95)]).toBeLessThan(0.03);
  }, 60_000);
});
