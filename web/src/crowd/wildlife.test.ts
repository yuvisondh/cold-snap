import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { seeded } from "../world/random";
import { kindAt } from "./ground.testkit";
import { Wildlife, type Around, type Bone, type Kind } from "./wildlife";

const list = JSON.parse(readFileSync(new URL("../../public/people/animals.json", import.meta.url), "utf8")) as { name: Kind; bones: Bone[] }[];
const bones = Object.fromEntries(list.map((a) => [a.name, a.bones])) as Record<Kind, Bone[]>;

function run(month: number, temperature: number, snowDepth: number, visitor: (t: number, w: Wildlife) => { x: number; z: number }, check: (w: Wildlife, t: number) => void): Wildlife {
  const posts: [number, number, number][] = [[62, -62, 0.2], [30, -75, 0.18], [75, -50, 0.25]];
  const wildlife = new Wildlife({ kindAt, heightAt: () => 0, posts }, bones, "laptop", seeded(4));
  const around: Around = { x: 60, z: -60, hidden: () => true, people: [{ x: 0, z: 0 }], month, day: true, temperature, snowDepth, rain: false };
  for (let f = 0; f < 30 * 40; f++) {
    around.people[0] = visitor(f / 30, wildlife);
    wildlife.update(1 / 30, around);
    check(wildlife, f / 30);
  }
  return wildlife;
}

it("keeps animals off roads and out of walls, and in one piece", () => {
  const out = new Float32Array(8 * 12);
  let lost = 0, apart = 0, seen = 0;
  run(6, 18, 0, () => ({ x: 500, z: 500 }), (w) => {
    for (const b of w.beasts) {
      if (!b.shown) continue;
      seen++;
      if (b.mood !== "fly" && ["building", "road", "water"].includes(kindAt(b.x, b.z))) lost++;
      w.write(b, out, 0);
      if (!(Math.hypot(out[3]! - b.x, out[7]! - b.y, out[11]! - b.z) < 0.8)) apart++;
    }
  });
  expect(seen).toBeGreaterThan(5000);
  expect(lost).toBe(0);
  expect(apart).toBe(0);
}, 60_000);

it("brings geese in summer and none in winter", () => {
  const count = (w: Wildlife, kind: Kind) => w.beasts.filter((b) => b.kind === kind && b.shown).length;
  const far = () => ({ x: 500, z: 500 });
  const summer = run(7, 20, 0, far, () => {});
  const winter = run(1, -10, 0.2, far, () => {});
  expect(count(summer, "goose")).toBeGreaterThan(4);
  expect(count(winter, "goose")).toBe(0);
  expect(count(winter, "hare")).toBeGreaterThan(2);
  expect(count(winter, "squirrel")).toBeGreaterThan(1);
}, 60_000);

it.each(["hare", "magpie", "squirrel"] as const)("a %s gets away when the visitor comes close", (kind) => {
  let moods = new Set<string>();
  run(6, 18, 0, (t, w) => {
    const b = w.beasts.find((b) => b.kind === kind && b.shown);
    return b && t > 5 ? { x: b.x + 2, z: b.z } : { x: 500, z: 500 };
  }, (w) => w.beasts.filter((b) => b.kind === kind).forEach((b) => moods.add(b.mood)));
  expect(moods.has(kind === "hare" ? "go" : kind === "magpie" ? "fly" : "up")).toBe(true);
}, 60_000);
