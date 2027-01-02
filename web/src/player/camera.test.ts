import { PerspectiveCamera } from "three/webgpu";
import { expect, test } from "vitest";
import { Edge, heightOf } from "../interiors/plan";
import { PersonCamera } from "./camera";
import { underOf } from "./footing";
import type { Obstacles } from "./obstacles";
import { floors, plan, site } from "./site.testkit";
import { chance, PACE } from "./walker";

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

/** Metres from the wall at the start, one in how many walls is taken (EVERY=1 for all), and the angles at which somebody runs into it. */
const [FROM, EVERY] = [4, Number(process.env.EVERY ?? 13)];
const ANGLES = [-45, -15, 15, 45];
/** Metres it stands away from somebody's head at most. */
const FAR = 4;
/** Runs that are not right yet: in how many pictures they are hidden, and how many metres closer the camera comes than it need. They always run, and may not get worse. */
const KNOWN: Record<string, [hidden: number, short: number]> = {
  // ENE: into a room below, past its outer wall.
  "-242.0, 5.7, -284.0 at 45 degrees": [15, 1],
  // MH: through a room in the slope, whose wall comes in between.
  "-127.8, 4.9, -68.7 at 45 degrees": [32, 1],
  "-119.6, 4.9, -69.2 at -45 degrees": [7, 1],
  "-118.0, 4.9, -70.1 at -45 degrees": [7, 1],
  // TFDL: outside stairs that begin below a low roof.
  "-49.9, 1.4, 52.5 at -15 degrees": [68, 1],
  // HP: in at the door of the lobby.
  "-650.6, -0.9, 338.9 at -15 degrees": [6, 1.03],
};

test("somebody who runs into a wall stays in the picture, and the camera behind them", async () => {
  const { walker, view, camera, between, obstacles, footing } = await site(0);
  const steady = new PersonCamera(camera.clone(), () => obstacles, underOf(footing));
  const away = (c: typeof camera, { x, y, z }: { x: number; y: number; z: number }) => Math.hypot(c.position.x - x, c.position.y - y - 1.5, c.position.z - z);
  const bad: string[] = [];
  let runs = 0;
  const left = new Set(Object.keys(KNOWN));
  for (const { x, y, z, ox, oz } of outerWalls()) {
    // By its place, so that a new wall does not change which others are taken.
    const taken = chance(Math.round(x * 10), Math.round(z * 10)) * EVERY < 1;
    for (const slant of ANGLES) {
      const run = `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)} at ${slant} degrees`, known = KNOWN[run];
      if (!taken && !known) continue;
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
        if (i % 5) continue;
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
      const wrong = seen.hidden > 6 || seen.short > 1;
      // Whoever mends a known run takes it off the list.
      if (known && wrong) left.delete(run);
      const [hidden, short] = known ?? [6, 1];
      if (seen.hidden > hidden || seen.short > short) {
        bad.push(`${run}${hit ? "" : " (never stopped)"}: hidden ${seen.hidden} of 120, ${seen.where}; ${seen.short.toFixed(2)} m closer than for somebody who stands there, ${seen.close.toFixed(1)} m`);
      }
    }
  }
  expect(runs).toBeGreaterThan(80);
  expect(bad).toEqual([]);
  expect([...left], "known runs that are right now, or gone: take them off the list").toEqual([]);
}, 60_000);

/** A camera on level ground where nothing stands in the way at the places that are free. */
function among(free: (x: number, y: number, z: number) => boolean) {
  const clearance = (x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number) => {
    for (let d = 0; d < max; d += 0.01) if (!free(x + dx * d, y + dy * d, z + dz * d)) return d;
    return max;
  };
  const camera = new PerspectiveCamera();
  return { camera, view: new PersonCamera(camera, () => ({ clearance }) as unknown as Obstacles, () => ({ top: 0, room: false })) };
}

test("whoever steps behind the end of a wall stays in the picture", () => {
  // A wall 3.2 m high from x = -0.7 to 0, and another from there on that ends the way behind it.
  const walls = [[-0.7, 0, 0, 0], [-0.7, 0, -0.7, 0.8]] as const;
  const { camera, view } = among((x, y, z) => walls.every(([x1, z1, x2, z2]) => Math.hypot(x - Math.min(Math.max(x, x1), x2), Math.max(y - 3.2, 0), z - Math.min(Math.max(z, z1), z2)) > 0.2));
  // They run at the wall beyond it at 45 degrees, slide along that, and stop behind the end.
  const person = { x: 2.55, y: 0, z: -2.1, heading: 225, speed: 5.6, stride: 0, leanSide: 0, rubs: 1 };
  view.snap(person);
  let inside = 0;
  for (let i = 0; i < 120; i++) {
    const along = person.z < 0.4;
    person.x = Math.max(person.x - (along ? 5.6 * Math.SQRT1_2 : 3.3) / 60, -0.35);
    if (along) person.z += (5.6 * Math.SQRT1_2) / 60;
    view.update(1 / 60, person, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
    if (!view.seesPerson) inside++;
  }
  expect(inside).toBe(0);
  expect(camera.position.y).toBeGreaterThan(3);
});

test("the camera is back at its usual distance a second after somebody runs away from a wall at their back", () => {
  const person = { x: 0, y: 0, z: 0, heading: 0, speed: 5.6, stride: 0, leanSide: 0, rubs: 1 };
  // Under a low roof, where it can only come near. And once more without the wall.
  const [walled, open] = [among((_, y, z) => y < 2.5 && z < 0.8), among((_, y) => y < 2.5)];
  const away = ({ position: { x, y, z } }: PerspectiveCamera) => Math.hypot(x - person.x, y - 1.5, z - person.z);
  const short = () => away(open.camera) - away(walled.camera);
  for (const { view } of [walled, open]) view.snap(person);
  for (let i = 0; i < 60; i++) {
    person.z -= 5.6 / 60;
    for (const { view } of [walled, open]) view.update(1 / 60, person, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
    if (!i) expect(short()).toBeGreaterThan(2);
  }
  expect(short()).toBeLessThan(0.5);
});
