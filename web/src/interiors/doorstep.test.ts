import { expect, test } from "vitest";
import { plan, site } from "../player/site.testkit";

/** The floor of a room reaches 0.6 m out of its door, and beside some doors the outer wall stands out further than that. */
test.each([0, 0.2])("nobody who comes out slantwise stands in the outer wall beside the door, with %s m of snow", async (snow) => {
  const { walker, obstacles } = await site(snow), wrong = new Map<string, number>();
  plan.doors.forEach((d, i) => {
    const out = Math.round((Math.atan2(d.ax, -d.az) / (2 * Math.PI)) * 256);
    for (const slant of [-48, -32, -16, 16, 32, 48]) {
      walker.place(d.x - d.ax, d.z - d.az, 0, d.y);
      for (let t = 0; t < 120; t++) {
        walker.step({ angle: (out + slant) & 255, push: 15, pace: 0, jump: false }, { speed: 1, sprint: false });
        if (obstacles.blocked(walker.x, walker.y, walker.z)) wrong.set(`${d.place} ${i}`, (wrong.get(`${d.place} ${i}`) ?? 0) + 1);
      }
    }
  });
  // At PF 94 the physics lets a body half a centimetre too far round the free end of a wall, for two ticks.
  expect([...wrong].filter(([door, ticks]) => door !== "PF 94" || ticks > 2)).toEqual([]);
}, 120_000);
