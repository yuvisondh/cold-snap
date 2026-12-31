import { expect, test } from "vitest";
import { floors, plan, site, things } from "./site.testkit";

const LIMITS = { speed: 1, sprint: true };

test("whoever jumps at furniture lands on it or beside it, and stays in the room", async () => {
  const { walker } = await site(0);
  const wrong: string[] = [];
  const stood = new Map<number, number>();
  let jumps = 0;
  for (const [n, { x, y, z, ux, uz, wide, deep, tall }] of things.entries()) {
    if (n % 9) continue;
    for (const [k, [a, b]] of ([[0, 1], [0, -1], [1, 0], [-1, 0]] as const).entries()) {
      // From a run-up of a metre on this side, now and then with a second jump on the way.
      const far = [a * (wide / 2 + 1), b * (deep / 2 + 1)] as const;
      const [fromX, fromZ] = [x + ux * far[0] - uz * far[1], z + uz * far[0] + ux * far[1]];
      if (Math.abs((floors.floorAt(fromX, fromZ, y) ?? Infinity) - y) > 0.1) continue;
      walker.place(fromX, fromZ, 0, y);
      if (!walker.indoors || Math.hypot(walker.x - fromX, walker.z - fromZ) > 0.2) continue;
      jumps++;
      const angle = Math.round((Math.atan2(x - fromX, fromZ - z) / (2 * Math.PI)) * 256) & 255;
      let [hangs, last] = [0, walker.y];
      const say = (what: string) => wrong.push(`${what} at a thing of ${tall} m, ${walker.x.toFixed(1)}, ${walker.y.toFixed(2)}, ${walker.z.toFixed(1)}`);
      for (let t = 0; t < 90; t++) {
        const run = t < 45;
        walker.step({ angle, push: run ? 15 : 0, pace: ((n + k) % 3) as 0 | 1 | 2, jump: t === 4 + (n % 4) * 3 || (n % 2 === 1 && t === 40) }, LIMITS);
        hangs = !walker.grounded && Math.abs(walker.y - last) < 0.0015 ? hangs + 1 : 0;
        last = walker.y;
        if (hangs === 15) say("hangs in the air");
        if (!walker.indoors && !plan.doors.some((d) => Math.hypot(d.x - walker.x, d.z - walker.z) < 3)) {
          say("leaves the rooms");
          break;
        }
      }
      if (!walker.grounded) say("never lands");
      const up = walker.y - (floors.floorAt(walker.x, walker.z, walker.y) ?? walker.y);
      if (up > 0.1) stood.set(tall, (stood.get(tall) ?? 0) + 1);
    }
  }
  if (process.env.TELL) console.log(`${jumps} jumps at furniture; people came to stand on things of ${[...stood].map(([tall, n]) => `${tall} m (${n})`).join(", ")}`);
  expect(wrong).toEqual([]);
  expect(jumps).toBeGreaterThan(200);
  // Benches are to stand on. Plants, radiators and tables with chairs round them are not.
  expect(stood.get(0.45)).toBeGreaterThan(10);
  expect([...stood.keys()].filter((tall) => tall > 0.5 && tall < 1)).toEqual([]);
}, 60_000);
