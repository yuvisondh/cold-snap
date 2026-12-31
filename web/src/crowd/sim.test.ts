import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { apart, stand, Swing } from "../interiors/doors";
import type { Plan } from "../interiors/plan";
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
    // Who meets whom is chance, and any change of the paths deals it anew: so three class changes together.
    for (const seed of [5, 6, 7]) run(stage(250, seed), sceneAt("2026-10-07T10:50:30-06:00", x, z, 250), 100, (people) => {
      for (const p of people) {
        count.all++;
        const kind = kindAt(p.pose.x, p.pose.z);
        const door = p.track && (p.s < 3 || p.s > p.track.length - 3);
        if (kind === "building" && !door) count.wall++, walls.push(`${p.pose.x.toFixed(0)},${p.pose.z.toFixed(0)}`);
        if (kind === "road" && !door && !onCrossing(p)) count.road++;
        if (kind === "grass" && !p.seated) count.grass++;
        if (p.stuck > 5) count.stuck++;
        if (p.group) count.friends++;
        for (const q of people) {
          if (q.row <= p.row) continue;
          const apart = Math.hypot(q.pose.x - p.pose.x, q.pose.z - p.pose.z);
          if (apart < 8 && q.figure === p.figure) count.alike++;
          if (apart < 0.35 && !door) count.touch++;
        }
      }
    });
    const share = Object.fromEntries(Object.entries(count).map(([k, v]) => [k, +(v / count.all).toFixed(4)]));
    console.log(name, count.all, JSON.stringify(share), [...new Set(walls)].slice(0, 12).join(" "));
    expect(count.all).toBeGreaterThan(9000);
    expect(share.wall).toBeLessThan(0.002);
    expect(share.road).toBeLessThan(0.002);
    expect(share.grass).toBeLessThan(0.12);
    expect(share.stuck).toBeLessThan(0.01);
    expect(share.touch).toBeLessThan(0.015);
    expect(share.alike).toBeLessThan(0.01);
    expect(share.friends).toBeGreaterThan(0.4);
  }, 120_000);

  it("come out of a door one after the other, and nobody is seen behind it", () => {
    const seen = new Set<Person>(), waited = new Set<Person>();
    const behind: string[] = [];
    for (const [, x, z] of PLACES) for (const seed of [5, 6]) {
      const crowd = stage(250, seed);
      run(crowd, sceneAt("2026-10-07T10:50:30-06:00", x, z, 250), 40, () => {}, () => {
        for (const p of crowd.people) {
          if (!p.track || p.s >= 0) {
            if (waited.has(p) && p.shown) seen.add(p);
            continue;
          }
          waited.add(p);
          if (p.shown) behind.push(`${p.pose.x.toFixed(1)}, ${p.pose.z.toFixed(1)}`);
        }
      });
    }
    expect(waited.size).toBeGreaterThan(20);
    expect(seen.size).toBeGreaterThan(waited.size * 0.8);
    expect([...new Set(behind)]).toEqual([]);
  }, 120_000);

  it("go through doors that stand open, past their leaves, and no two start in each other", () => {
    const { doors }: Plan = JSON.parse(readFileSync(new URL("../../../data/osm/indoor.json", import.meta.url), "utf8"));
    const shut: string[] = [], touch: string[] = [], cut: string[] = [];
    let through = 0;
    for (const [, x, z] of [...PLACES, ["the south west", -420, 90] as const]) {
      const crowd = stage(250), scene = sceneAt("2026-10-07T10:50:30-06:00", x, z, 250);
      const around = doors.filter((d) => Math.hypot(d.x - x, d.z - z) < 180).map((d) => ({ d, swing: new Swing(d), out: new Map<Person, number>() }));
      const begun = new Set<Person>();
      run(crowd, scene, 60, () => {}, () => {
        for (const { d, swing, out } of around) {
          const close = crowd.people.filter((p) => Math.hypot(p.pose.x - d.x, p.pose.z - d.z) < 2.4);
          if (!close.length && !swing.open) continue;
          swing.move(1 / 30, close.length > 0, close.map((p) => p.pose));
          for (const p of close) {
            const before = out.get(p), now = (p.pose.x - d.x) * d.ax + (p.pose.z - d.z) * d.az;
            out.set(p, now);
            const side = (p.pose.x - d.x) * d.az - (p.pose.z - d.z) * d.ax;
            if (p.shown && ([-1, 1] as const).some((leaf) => apart(stand(leaf, swing.angle, swing.inwards, 0), side, now) < 0.12)) cut.push(`${d.place} (${d.x.toFixed(1)}, ${d.z.toFixed(1)})`);
            if (before === undefined || before * now >= 0) continue;
            through++;
            if (swing.open < 0.7) shut.push(`${d.place} (${d.x.toFixed(1)}, ${d.z.toFixed(1)}) ${swing.open.toFixed(2)} open`);
          }
        }
        for (const p of crowd.people) {
          if (begun.has(p) || p.s >= 0) continue;
          begun.add(p);
          for (const q of crowd.people) {
            if (q.track && q.s < 0 && (!q.group || q.group !== p.group) && q !== p && Math.hypot(q.pose.x - p.pose.x, q.pose.z - p.pose.z) < 0.5) touch.push(`${p.pose.x.toFixed(1)}, ${p.pose.z.toFixed(1)}`);
          }
        }
      });
    }
    console.log(through, "went through doors,", shut.length, "of them less than 70 % open;", touch.length, "started in each other;", cut.length, "looks at somebody in a leaf");
    expect(through).toBeGreaterThan(200);
    expect([...new Set(shut)]).toEqual([]);
    expect([...new Set(cut)]).toEqual([]);
    expect(touch).toEqual([]);
  }, 120_000);

  it("wait inside while others come in by the same door", () => {
    const begun = new Set<Person>(), met = new Set<string>();
    for (const [name, x, z] of [...PLACES, ["the south west", -420, 90] as const]) for (const seed of [5, 6]) {
      const crowd = stage(250, seed);
      run(crowd, sceneAt("2026-10-07T10:50:30-06:00", x, z, 250), 60, () => {}, () => {
        for (const p of crowd.people) {
          if (!p.shown || !p.track || p.s > 4) continue;
          begun.add(p);
          for (const q of crowd.people) {
            if (q !== p && q.track && q.track.length - q.s < 4 && Math.hypot(q.pose.x - p.pose.x, q.pose.z - p.pose.z) < 0.3) met.add(`${name} ${seed}: ${p.row} and ${q.row} at ${p.pose.x.toFixed(0)}, ${p.pose.z.toFixed(0)}`);
          }
        }
      });
    }
    console.log(begun.size, "came out,", met.size, "of them through somebody who came in:", [...met].slice(0, 8).join("; "));
    expect(begun.size).toBeGreaterThan(300);
    expect(met.size).toBeLessThan(begun.size * 0.01);
  }, 120_000);

  it.each([["bare ground", 0, 1.25, 1.65], ["snow", 0.1, 0.95, 1.25]] as const)("plants feet on %s, with steps of a natural length", (_, snowDepth, shortest, longest) => {
    const crowd = stage(80);
    const bones = new Float32Array(POSE);
    const paths = new Map<string, [number, number, number][]>();
    run(crowd, sceneAt("2026-10-07T10:51:00-06:00", 60, -20, 80, { weather: { temperature: -6, feelsLike: -6, windSpeed: 2, windFrom: 270, cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth, wetness: 0 } }), 40, () => {}, () => {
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
    const slides: number[] = [], strides: number[] = [];
    for (const path of paths.values()) {
      const lowest = Math.min(...path.map((p) => p[1]));
      let from: [number, number, number] | null = null;
      let worst = 0;
      let before: [number, number, number] | null = null;
      for (const p of path) {
        if (p[1] < lowest + 0.006 && (!from || Math.hypot(p[0] - from[0], p[2] - from[2]) < 0.3)) {
          from ??= p;
          worst = Math.max(worst, Math.hypot(p[0] - from[0], p[2] - from[2]));
        } else if (from) slides.push(worst), before && strides.push(Math.hypot(from[0] - before[0], from[2] - before[2])), before = from, from = null, worst = 0;
      }
    }
    slides.sort((a, b) => a - b);
    strides.sort((a, b) => a - b);
    const stride = strides[strides.length >> 1]!;
    console.log(`${slides.length} steps, middle ${slides[slides.length >> 1]!.toFixed(4)}, 95% ${slides[Math.floor(slides.length * 0.95)]!.toFixed(4)}, 99% ${slides[Math.floor(slides.length * 0.99)]!.toFixed(4)}, stride ${stride.toFixed(2)}`);
    expect(stride).toBeGreaterThan(shortest);
    expect(stride).toBeLessThan(longest);
    expect(slides.length).toBeGreaterThan(1500);
    expect(slides[Math.floor(slides.length * 0.95)]).toBeLessThan(0.03);
  }, 60_000);
});
