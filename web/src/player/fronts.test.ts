import { expect, test } from "vitest";
import { cityParts } from "../buildings/city";
import { floors, heightAt, site } from "./site.testkit";
import { buildings, fronts, nav, places, roofs, terrain } from "./walkers.testkit";
import { Search } from "./put";
import { STAND, type Walker } from "./walker";

/** Nobody walks through a wall they can see. These checks start from what is drawn, not from what is solid. */

/** A drawn wall seen from above, and between which heights it stands. */
interface Seen { name: string; x1: number; z1: number; x2: number; z2: number; low: number; high: number }

const seen: Seen[] = fronts.walls.map(([shape, x1, z1, x2, z2, low, high]) => ({ name: fronts.shapes[shape]!, x1, z1, x2, z2, low, high }));
for (const building of buildings) {
  if (building.id in fronts.shapes || building.id === "1371864" || !building.faces.length) continue;
  for (const { position: p, index } of cityParts(building, terrain)) {
    for (let t = 0; t < index.length; t += 3) {
      const corners = [0, 1, 2].map((k) => index[t + k]! * 3).map((i) => [p[i]!, p[i + 1]!, p[i + 2]!] as const);
      const heights = corners.map((c) => c[1]);
      const [low, high] = [Math.min(...heights), Math.max(...heights)];
      const [cx, cz] = [0, 2].map((k) => corners.reduce((sum, c) => sum + c[k]!, 0) / 3) as [number, number];
      const ground = terrain.heightAt(cx, cz);
      // The edge of a low shed's roof hangs in the air in front of its wall.
      if (low > ground + 0.7) continue;
      const up = ground + 1.2;
      const cut = corners.flatMap((a, i) => {
        const b = corners[(i + 1) % 3]!;
        if (a[1] <= up === b[1] <= up) return [];
        const s = (up - a[1]) / (b[1] - a[1]);
        return [[a[0] + (b[0] - a[0]) * s, a[2] + (b[2] - a[2]) * s] as const];
      });
      if (cut.length === 2) seen.push({ name: building.id, x1: cut[0]![0], z1: cut[0]![1], x2: cut[1]![0], z2: cut[1]![1], low, high });
    }
  }
}

const CELL = 4;
const cells = new Map<string, Seen[]>();
for (const wall of seen) {
  for (let a = Math.floor(Math.min(wall.x1, wall.x2) / CELL); a <= Math.floor(Math.max(wall.x1, wall.x2) / CELL); a++) {
    for (let b = Math.floor(Math.min(wall.z1, wall.z2) / CELL); b <= Math.floor(Math.max(wall.z1, wall.z2) / CELL); b++) {
      const list = cells.get(`${a},${b}`);
      if (list) list.push(wall);
      else cells.set(`${a},${b}`, [wall]);
    }
  }
}

/** The drawn wall between two points less than a few metres apart, for somebody whose feet are at height y. */
function wallOn(x: number, z: number, toX: number, toZ: number, y: number): Seen | null {
  const [dx, dz] = [toX - x, toZ - z];
  const parts = Math.ceil(Math.hypot(dx, dz) / CELL) + 1;
  for (let i = 0; i <= parts; i++) {
    for (const wall of cells.get(`${Math.floor((x + (dx * i) / parts) / CELL)},${Math.floor((z + (dz * i) / parts) / CELL)}`) ?? []) {
      if (wall.low > y + 1.2 || wall.high < y + 0.7) continue;
      const [ex, ez] = [wall.x2 - wall.x1, wall.z2 - wall.z1];
      const across = dx * ez - dz * ex;
      if (Math.abs(across) < 1e-9) continue;
      const s = ((wall.x1 - x) * ez - (wall.z1 - z) * ex) / across;
      const u = ((wall.x1 - x) * dz - (wall.z1 - z) * dx) / across;
      if (s >= 0 && s <= 1 && u >= 0 && u <= 1) return wall;
    }
  }
  return null;
}

/** Whether a straight way leads from here out from under every roof, past no drawn wall. */
function inTheOpen(x: number, z: number, nx: number, nz: number, y: number): boolean {
  return [0, 0.5, -0.5, 1, -1, 1.4, -1.4].some((turn) => {
    const [dx, dz] = [nx * Math.cos(turn) - nz * Math.sin(turn), nz * Math.cos(turn) + nx * Math.sin(turn)];
    for (let d = 0; d < 15; d += 1.5) {
      if (!roofs.at(x + dx * d, z + dz * d) && floors.floorAt(x + dx * d, z + dz * d, y) === null) return true;
      if (wallOn(x + dx * d, z + dz * d, x + dx * (d + 1.5), z + dz * (d + 1.5), y)) return false;
    }
    return false;
  });
}

const spot = ({ x, y, z }: Pick<Walker, "x" | "y" | "z">) => `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;

/** Metres between two runs, for each depth of snow. EVERY=1 tries every metre of wall and three times as many places, SHARE=3/40 only the third of 40 parts, counted from 0. */
const RUNS = [[0, 30], [0.2, 45]].map(([snow, every]) => [snow!, Number(process.env.EVERY ?? every)] as const);
const [SHARE, SHARES] = (process.env.SHARE ?? "0/1").split("/").map(Number) as [number, number];

test.each(RUNS)("a runner stops at every wall that is drawn, with %s m of snow", async (snow, every) => {
  const { walker, obstacles } = await site(snow);
  // The next wall is mostly near by. What is loaded there stays, or every run would begin with loading it again.
  obstacles.reset = () => {};
  const through: string[] = [];
  const tried = new Map<string, number>();
  let runs = 0;
  for (const [i, { name, x1, z1, x2, z2 }] of seen.entries()) {
    const length = Math.hypot(x2 - x1, z2 - z1);
    if (length < 0.25 || Math.floor((i / seen.length) * SHARES) !== SHARE) continue;
    const count = Math.max(1, Math.round(length));
    for (let k = 0; k < count; k++) {
      const s = (k + 0.5) / count;
      const [wx, wz] = [x1 + (x2 - x1) * s, z1 + (z2 - z1) * s];
      for (const side of [1, -1]) {
        const [nx, nz] = [((z1 - z2) / length) * side, ((x2 - x1) / length) * side];
        const about = `${Math.round(wx / every)},${Math.round(wz / every)},${Math.round(Math.atan2(nx, nz) * 2)}`;
        // Three tries per stretch of wall: not every spot has room for a run-up.
        const tries = tried.get(about) ?? 0;
        if (tries > 2) continue;
        tried.set(about, tries + 1);
        const [x, z] = [wx + nx * 1.4, wz + nz * 1.4];
        const y = terrain.heightAt(x, z);
        if (floors.floorAt(x, z, y) !== null || wallOn(x, z, wx + nx * 0.1, wz + nz * 0.1, y) || !inTheOpen(x, z, nx, nz, y)) continue;
        walker.place(x, z);
        if (walker.indoors || Math.hypot(walker.x - x, walker.z - z) > 0.3) continue;
        tried.set(about, 9);
        runs++;
        const angle = Math.round((Math.atan2(-nx, nz) / (2 * Math.PI)) * 256) & 255;
        for (let t = 0; t < 50; t++) {
          const from = { x: walker.x, y: walker.y, z: walker.z };
          walker.step({ angle, push: 15, pace: 2, jump: runs % 2 === 0 && t === 5 }, { speed: 1, sprint: true });
          if (!wallOn(from.x, from.z, walker.x, walker.z, from.y)) continue;
          through.push(`${name} at ${spot(from)}`);
          break;
        }
      }
    }
  }
  if (process.env.TELL) console.log(`RUNS ${runs}, through ${through.length}`);
  expect(runs).toBeGreaterThan(1500 / SHARES);
  expect(through).toEqual([]);
}, 120_000);

test("outer walls know which of their sides is the inner one", async () => {
  const { obstacles } = await site(0);
  const wrong: string[] = [];
  let looks = 0;
  const check = (name: string, x1: number, z1: number, x2: number, z2: number) => {
    const length = Math.hypot(x2 - x1, z2 - z1);
    const [ox, oz] = [(z2 - z1) / length, (x1 - x2) / length];
    const [x, z] = [(x1 + x2) / 2, (z1 + z2) / 2];
    const y = terrain.heightAt(x, z) + 1;
    obstacles.finish(x, z);
    for (const side of [1, -1]) {
      const hit = obstacles.facade(x + ox * 0.3 * side, y, z + oz * 0.3 * side, -ox * side, -oz * side, 0.4);
      // Another wall may stand in between.
      if (!hit || Math.abs(hit.far - 0.3) > 0.02) continue;
      looks++;
      if (hit.inner !== side < 0) wrong.push(`${name} at ${x.toFixed(1)}, ${z.toFixed(1)} from ${side > 0 ? "outside" : "inside"}`);
    }
  };
  // Where two buildings touch, their walls stand back to back on one line, and the inner side of one is the outer side of the other.
  const backToBack = (x1: number, z1: number, x2: number, z2: number) => fronts.walls.some(([, a1, b1, a2, b2]) => {
    const [ex, ez, mx, mz] = [a2 - a1, b2 - b1, (x1 + x2) / 2 - a1, (z1 + z2) / 2 - b1];
    const length = Math.hypot(ex, ez), along = (mx * ex + mz * ez) / length;
    return (x2 - x1) * ex + (z2 - z1) * ez < 0 && along > 0 && along < length && Math.abs(mx * ez - mz * ex) / length < 0.02;
  });
  fronts.walls.forEach(([shape, x1, z1, x2, z2], i) => i % 40 === 0 && !backToBack(x1, z1, x2, z2) && check(fronts.shapes[shape]!, x1, z1, x2, z2));
  for (const { id, faces } of buildings.filter((b, i) => i % 10 === 0 && !(b.id in fronts.shapes))) {
    for (const face of faces) {
      // An upright face goes round to the left seen from outside: its lowest edge runs from left to right there.
      const at = face.findIndex(([ax, ay, az], k) => {
        const [bx, by, bz] = face[(k + 1) % face.length]!;
        return Math.abs(ay - by) < 0.05 && Math.hypot(ax - bx, az - bz) > 2 && ay < terrain.heightAt(ax, az) + 0.3 && face.every((p) => p[1] > ay - 0.05);
      });
      const [a, b] = [face[at], face[(at + 1) % face.length]];
      if (a && b && face.some((p) => p[1] > a[1] + 2)) check(id, b[0], b[2], a[0], a[2]);
    }
  }
  expect(looks).toBeGreaterThan(200);
  expect(wrong).toEqual([]);
}, 60_000);

/** The game gives up a search early and takes another place. Here every way out counts. */
const THOROUGH = 8000;

/** Walks the way out that is found from here, step by step. True when it ends in a room or far away under the open sky. */
function getsAway({ walker, obstacles, footing }: Pick<Awaited<ReturnType<typeof site>>, "walker" | "obstacles" | "footing">): boolean {
  let start = { x: walker.x, z: walker.z };
  const away = () => walker.indoors || (Math.hypot(walker.x - start.x, walker.z - start.z) > 15 && !footing.coveredAt!(walker.x, walker.y, walker.z));
  // The way can lead over the seat of a garden chair, whose back stops a walker. They go another one from there, just as far.
  for (let tries = 0; tries < 3 && !away(); tries++) {
    start = { x: walker.x, z: walker.z };
    const way = new Search(obstacles, footing, walker.x, walker.z, THOROUGH).wayOut(walker.y) ?? [];
    // A room may begin just behind the last point.
    if (way.length > 1) way.push([2 * way.at(-1)![0] - way.at(-2)![0], 2 * way.at(-1)![1] - way.at(-2)![1]]);
    for (const [x, z] of way) {
      for (let t = 0; t < 600 && !away() && Math.hypot(x - walker.x, z - walker.z) > 0.15; t++) {
        const angle = Math.round((Math.atan2(x - walker.x, walker.z - z) / (2 * Math.PI)) * 256) & 255;
        walker.step({ angle, push: 15, pace: Math.hypot(x - walker.x, z - walker.z) > 2 ? 1 : 0, jump: false }, { speed: 1, sprint: true });
      }
    }
  }
  return away();
}

/** Where the most drawn walls let people through before they were solid. */
const WORST = ["OO", "ENG_CCIT_ICT", "MTH", "EDC", "YA", "BI", "DC", "MH", "EEEL", "AB"];
const doors = places.flatMap(({ id }) => nav.entrances(id));

/** Most places looked at to put somebody down. The page stands still for that long. */
const LOOKS = 1800;

test.each([0, 0.2])("whoever is put down beside a facade stands outside it on the same level, and can walk away, with %s m of snow", async (snow) => {
  const here = await site(snow);
  const { walker, obstacles, footing } = here;
  let looks = 0;
  const blocked = obstacles.blocked.bind(obstacles);
  obstacles.blocked = (...at) => (looks++, blocked(...at));
  const wrong: string[] = [];
  let [tried, behind, moved] = [0, 0, 0];
  const check = (name: string, x: number, z: number, inFront: boolean) => {
    const ground = heightAt(x, z);
    if ([0, 1.3, 2.6].some((up) => floors.floorAt(x, z, ground + up) !== null)) return;
    tried++;
    // Some drawn blocks are thinner than a person or closed on every side: nobody could stay in front of such a wall.
    obstacles.finish(x, z);
    obstacles.indoors = false;
    const stays = inFront && !blocked(x, ground, z) && new Search(obstacles, footing, x, z, THOROUGH).wayOut(ground);
    looks = 0;
    walker.place(x, z);
    const looked = looks;
    walker.step(STAND, { speed: 1, sprint: true });
    const to = { x: walker.x, y: walker.y, z: walker.z };
    const far = Math.hypot(to.x - x, to.z - z);
    if (far > 1) moved++;
    if (!stays) behind++;
    const say = (what: string) => wrong.push(`${name} ${x.toFixed(2)}, ${z.toFixed(2)} to ${spot(to)}: ${what}`);
    const atDoor = doors.some(({ wall }) => Math.hypot(wall[0] - to.x, wall[1] - to.z) < 3);
    if (blocked(to.x, to.y, to.z)) say("in a wall");
    else if (looked > LOOKS) say(`${looked} places looked at`);
    else if (walker.indoors) say("in a room");
    else if (Math.abs(to.y - ground) > 1.2 && !atDoor) say("on another level");
    else if (far > 5 && !atDoor) say("too far away");
    else if (stays && wallOn(x, z, to.x, to.z, to.y)) say("through a wall");
    else if (!getsAway(here)) say("shut in");
  };
  for (const name of WORST) {
    const walls = fronts.walls.filter(([shape, x1, z1, x2, z2]) => fronts.shapes[shape] === name && Math.hypot(x2 - x1, z2 - z1) > 1.5);
    const step = Math.max(1, Math.floor(walls.length / (process.env.EVERY ? 40 : 12)));
    for (let i = 0; i < walls.length; i += step) {
      const [, x1, z1, x2, z2] = walls[i]!;
      const length = Math.hypot(x2 - x1, z2 - z1);
      const [ox, oz] = [(z2 - z1) / length, (x1 - x2) / length];
      const [mx, mz] = [(x1 + x2) / 2, (z1 + z2) / 2];
      for (const out of [0.5, -0.5, -1.2]) {
        const [x, z] = [mx + ox * out, mz + oz * out];
        check(name, x, z, out > 0 && inTheOpen(x, z, ox, oz, terrain.heightAt(x, z)));
      }
    }
  }
  for (const { x, z, node } of doors) check(`path end ${node}`, x, z, false);
  if (process.env.TELL) console.log(`RUNS put down ${tried}, ${behind} behind a wall, ${moved} moved more than 1 m, wrong ${wrong.length}`);
  expect(tried).toBeGreaterThan(300);
  expect(wrong).toEqual([]);
}, 120_000);
