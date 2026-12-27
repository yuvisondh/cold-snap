import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { seeded } from "../world/random";
import { kindAt } from "./ground.testkit";
import { POSE } from "./motion";
import { motion, sceneAt, stage } from "./stage.testkit";
import { waste } from "./waste.testkit";
import { Wildlife, type Bone, type Kind } from "./wildlife";

// Before the loops were written without arrays: 264 KB for the people, 1,379 KB for their poses and 512 KB for the animals.
const KB = 1024;
const bones = new Float32Array(POSE);
const kinds = JSON.parse(readFileSync(new URL("../../public/people/animals.json", import.meta.url), "utf8")) as { name: Kind; bones: Bone[] }[];

it.each([["a snowy class change", 0.1, -6], ["a warm one", 0, 19]])("makes little for the clean-up on %s", (name, snowDepth, feelsLike) => {
  // How many people set off just then is chance, and each way they look for costs memory: hence the mean of several crowds.
  const runs = [1, 2, 3, 4, 5].map((seed) => {
    const crowd = stage(250, seed);
    const scene = sceneAt("2026-10-07T10:51:00-06:00", 60, -20, 250, { weather: { temperature: feelsLike, feelsLike, windSpeed: 2, windFrom: 270, cloudCover: 0.3, precipitation: "none", intensity: 0, snowDepth, wetness: 0 } });
    const people = waste(300, () => {
      crowd.update(1 / 60, scene);
      scene.time += 1000 / 60;
    });
    expect(crowd.people.length).toBeGreaterThan(110);
    return { crowd, people };
  });
  console.log(`${name}: ${runs.map(({ people }) => (people.total / KB).toFixed(1)).join(", ")} KB a frame, Node ${process.version}`);
  const each = runs.map(({ people }) => `${(people.total / KB).toFixed(1)} KB\n${people.most}`).join("\n");
  expect(runs.reduce((sum, { people }) => sum + people.total, 0) / runs.length, each).toBeLessThan(30 * KB);
  const poses = waste(100, () => runs[0]!.crowd.people.forEach((p) => motion.write(p.pose, bones, 0)));
  expect(poses.total, poses.most).toBeLessThan(28 * KB);
}, 120_000);

it("makes next to nothing for the animals", () => {
  const land = { kindAt, heightAt: () => 0, posts: [[70, -30, 0.2]] as [number, number, number][] };
  const wildlife = new Wildlife(land, Object.fromEntries(kinds.map((k) => [k.name, k.bones])) as Record<Kind, Bone[]>, "laptop", seeded(3));
  const people = Array.from({ length: 200 }, (_, i) => ({ x: 20 + (i % 20) * 5, z: -70 + Math.floor(i / 20) * 10 }));
  const around = { x: 60, z: -20, hidden: () => true, people, month: 7, day: true, temperature: 18, snowDepth: 0, rain: false };
  const out = new Float32Array(8 * 12);
  const { total, most } = waste(300, () => {
    wildlife.update(1 / 60, around);
    for (const b of wildlife.beasts) if (b.shown) wildlife.write(b, out, 0);
  });
  expect(wildlife.beasts.filter((b) => b.shown).length).toBeGreaterThan(8);
  expect(total, most).toBeLessThan(14 * KB);
}, 60_000);
