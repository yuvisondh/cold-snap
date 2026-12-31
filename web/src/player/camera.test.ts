import { expect, test } from "vitest";
import { Edge, heightOf } from "../interiors/plan";
import { PersonCamera } from "./camera";
import { underOf } from "./footing";
import { floors, plan, site } from "./site.testkit";
import { PACE } from "./walker";

/** The outer walls of rooms: a point on each, seen from outdoors, and the way straight at it. */
function* outerWalls() {
  for (const [i, x1, z1, x2, z2, kind] of plan.walls) {
    const length = Math.hypot(x2 - x1, z2 - z1);
    if (kind === Edge.Step || kind === Edge.Header || length < 1.5) continue;
    const [x, z] = [(x1 + x2) / 2, (z1 + z2) / 2];
    const y = heightOf(plan.pieces[i]!, x, z);
    for (const side of [1, -1]) {
      const [ox, oz] = [((z1 - z2) / length) * side, ((x2 - x1) / length) * side];
      if (floors.floorAt(x - ox * 0.5, z - oz * 0.5, y) !== null && floors.floorAt(x + ox * 0.5, z + oz * 0.5, y) === null) yield { x, y, z, ox, oz };
    }
  }
}

/** Metres from the wall at the start, every which wall is taken (EVERY=1 for all), and the angles at which somebody runs into it. */
const [FROM, EVERY] = [4, Number(process.env.EVERY ?? 13)];
const ANGLES = [-45, -15, 15, 45];
/** Metres it stands away from somebody's head at most. */
const FAR = 4;

test("somebody who runs into a wall stays in the picture, and the camera behind them", async () => {
  const { walker, view, camera, between, obstacles, footing } = await site(0);
  const steady = new PersonCamera(camera.clone(), () => obstacles, underOf(footing));
  const away = (c: typeof camera, { x, y, z }: { x: number; y: number; z: number }) => Math.hypot(c.position.x - x, c.position.y - y - 1.5, c.position.z - z);
  const bad: string[] = [];
  let [walls, runs] = [0, 0];
  for (const { x, y, z, ox, oz } of outerWalls()) {
    if (walls++ % EVERY) continue;
    for (const slant of ANGLES) {
      const turned = (slant * Math.PI) / 180;
      const [ex, ez] = [-ox * Math.cos(turned) + oz * Math.sin(turned), -oz * Math.cos(turned) - ox * Math.sin(turned)];
      const [sx, sz] = [x - ex * FROM, z - ez * FROM];
      const heading = (Math.atan2(ex, -ez) * 180) / Math.PI;
      // Putting people down takes long where they cannot stand.
      if (floors.floorAt(sx, sz, y) !== null || Math.abs(footing.surveyAt!(sx, sz) - y) > 1.2) continue;
      walker.place(sx, sz, heading);
      if (walker.indoors || Math.hypot(walker.x - sx, walker.z - sz) > 0.3 || Math.abs(walker.y - y) > 1.2) continue;
      view.snap(walker);
      runs++;
      const seen = { hidden: 0, close: Infinity, short: 0, where: "" };
      const samples: { far: number; person: typeof walker }[] = [];
      let hit = false;
      for (let i = 0; i < 120; i++) {
        walker.step({ angle: Math.round((view.yaw / (2 * Math.PI)) * 256) & 255, push: 15, pace: 2, jump: false }, { speed: 1, sprint: true });
        view.update(1 / 60, walker, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
        hit ||= i > 30 && walker.speed < PACE[1];
        const far = away(camera, walker);
        const why = view.seesPerson ? between() : "camera in the head";
        if (why) seen.hidden++, seen.where ||= `${why} at ${walker.x.toFixed(1)}, ${walker.y.toFixed(1)}, ${walker.z.toFixed(1)}`;
        // The wall is still far then.
        if (i < 40 || i % 5) continue;
        samples.push({ far, person: { ...walker, speed: 0, heading: (view.yaw * 180) / Math.PI } as typeof walker });
      }
      // Where would it be if the person had always stood there? That takes long, so only around the moments when it is close.
      const still = samples.map(({ person }, i) => {
        if (samples.slice(Math.max(0, i - 6), i + 7).every(({ far }) => far > FAR - 1)) return FAR;
        steady.snap(person);
        for (let k = 0; k < 6; k++) steady.update(0.3, person, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
        // In a corner it may look down at them as well as from the side.
        return steady["rise"] > 0.3 ? 0 : away(steady["camera"], person);
      });
      // It sees a tree half a second before the person passes it, and takes as long to go back afterwards.
      samples.forEach(({ far }, i) => {
        const short = Math.min(...still.slice(Math.max(0, i - 6), i + 7)) - far;
        if (short > seen.short) seen.short = short, seen.close = far;
      });
      if (seen.hidden > 6 || seen.short > 1) {
        bad.push(`${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)} at ${slant} degrees${hit ? "" : " (never stopped)"}: hidden ${seen.hidden} of 120, ${seen.where}; ${seen.short.toFixed(1)} m closer than for somebody who stands there, ${seen.close.toFixed(1)} m`);
      }
    }
  }
  expect(runs).toBeGreaterThan(80);
  expect(bad).toEqual([]);
}, 60_000);
