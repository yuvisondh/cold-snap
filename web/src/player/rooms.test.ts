import { expect, test } from "vitest";
import { Edge, heightOf } from "../interiors/plan";
import { floors, heightAt, plan, site, walls } from "./site.testkit";
import { nav, places, roofs } from "./walkers.testkit";
import { PACE, PERSON, STAND, type Walker } from "./walker";

/** Indoor walls stop people wherever they come from: outdoors, a door, a staircase, or a jump on the map. */

type Person = Awaited<ReturnType<typeof site>>["walker"];
const FULL = { speed: 1, sprint: true };
const byteOf = (dx: number, dz: number) => Math.round((Math.atan2(dx, -dz) / (2 * Math.PI)) * 256) & 255;
const placeAt = (x: number, z: number, y: number) => plan.pieces[floors.under(x, z, y)]?.place ?? "a tunnel";
const spot = ({ x, y, z }: Pick<Walker, "x" | "y" | "z">) => `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;

/** Sprints one way and tells where the middle of the body went through an indoor wall, or null. */
function sprint(walker: Person, angle: number, ticks: number, jump: (tick: number) => boolean = () => false): string | null {
  for (let t = 0; t < ticks; t++) {
    const { x, y, z } = walker;
    walker.step({ angle, push: 15, pace: 2, jump: jump(t) }, FULL);
    if (walls.between(x, z, walker.x, walker.z, y)) return spot({ x, y, z });
  }
  return null;
}

/** Walks straight from point to point. Returns whether the person got to the last one. */
function goAlong(walker: Person, line: { x: number; z: number }[]): boolean {
  let k = 0;
  for (let t = 0; t < 420 && k < line.length; t++) {
    const [dx, dz] = [line[k]!.x - walker.x, line[k]!.z - walker.z];
    if (Math.hypot(dx, dz) < 0.4) k++;
    else walker.step({ angle: byteOf(dx, dz), push: 15, pace: 1, jump: false }, FULL);
  }
  return k === line.length;
}

/** Whether any way leads from here to a place: half a second in 16 directions, always on from the closest spot so far. */
function findWay(walker: Person, to: { x: number; z: number }): boolean {
  const key = () => `${Math.round(walker.x * 3)},${Math.round(walker.z * 3)}`;
  const here = () => ({ x: walker.x, y: walker.y, z: walker.z, left: Math.hypot(walker.x - to.x, walker.z - to.z) });
  const found = new Set([key()]);
  const todo = [here()];
  while (todo.length && found.size < 2000) {
    const { left, ...from } = todo.sort((a, b) => b.left - a.left).pop()!;
    if (left < 1) return true;
    for (let angle = 0; angle < 256; angle += 16) {
      Object.assign(walker, from, { vx: 0, vy: 0, vz: 0, air: 0, grounded: true });
      walker["lookAround"]();
      for (let t = 0; t < 30; t++) walker.step({ angle, push: 15, pace: 1, jump: false }, FULL);
      if (!found.has(key())) found.add(key()), todo.push(here());
    }
  }
  return false;
}

/** Every straight piece of a path in the open. */
const paths = nav.edges.filter((e) => e.kind === "outdoor" && e.in === undefined).flatMap(({ a, b, pts = [] }) => {
  const line = [[nav.nodes[a]!.x, nav.nodes[a]!.z], ...pts, [nav.nodes[b]!.x, nav.nodes[b]!.z]] as [number, number][];
  return line.slice(1).map((to, i) => [...line[i]!, ...to] as const);
});
const onPath = (x: number, z: number) => paths.some(([x1, z1, x2, z2]) => {
  const [ex, ez] = [x2 - x1, z2 - z1];
  const t = Math.min(Math.max(((x - x1) * ex + (z - z1) * ez) / (ex * ex + ez * ez || 1), 0), 1);
  return Math.hypot(x - x1 - ex * t, z - z1 - ez * t) < 1;
});

/** Snow lifts the feet, and the walls that stop somebody are chosen by the height of the feet. */
test.each([[0, 1.5, 1400], [0.2, 3, 600]])("nobody runs in from outdoors through the wall of a room, with %s m of snow", async (snow, apart, least) => {
  const { walker } = await site(snow);
  const through: string[] = [];
  let runs = 0;
  for (const [i, x1, z1, x2, z2, kind] of plan.walls) {
    const length = Math.hypot(x2 - x1, z2 - z1);
    if (kind === Edge.Step || kind === Edge.Header || length < 0.4) continue;
    const count = Math.max(1, Math.floor(length / apart));
    for (let k = 0; k < count; k++) {
      const s = (k + 0.5) / count;
      const [wx, wz] = [x1 + (x2 - x1) * s, z1 + (z2 - z1) * s];
      const floor = heightOf(plan.pieces[i]!, wx, wz);
      for (const side of [1, -1]) {
        const [ox, oz] = [(-(z2 - z1) / length) * side, ((x2 - x1) / length) * side];
        const at = (out: number) => [wx + ox * out, wz + oz * out] as const;
        const open = (out: number) => floors.floorAt(...at(out), floor) === null;
        if (open(-0.5) || !open(0.5)) continue;
        // Back to where neither a room nor a roof of the City is.
        let out = 0.8;
        while (out < 9 && !(open(out) && open(out + 0.6) && !roofs.at(...at(out)) && !roofs.at(...at(out + 0.6)))) out += 0.4;
        if (out >= 9) continue;
        const [x, z] = at(out + 0.6);
        walker.place(x, z);
        if (walker.indoors || Math.hypot(walker.x - x, walker.z - z) > 0.3 || Math.abs(walker.y - floor) > 1.2) continue;
        runs++;
        const leak = sprint(walker, byteOf(-ox, -oz), 40 + Math.ceil(out * 14), (t) => k % 2 === 1 && t % 30 === 5);
        // The map has a path under the link between ICT and ENA. Whoever takes it is below the room, not in it.
        const below = floor > walker.y + 1.2 && !walker.indoors && onPath(walker.x, walker.z);
        if (leak && !below) through.push(`${placeAt(...at(-0.5), floor)} at ${leak}`);
      }
    }
  }
  if (process.env.TELL) console.log(`RUNS ${snow} m of snow: ${runs}, through ${through.length}`);
  expect(runs).toBeGreaterThan(least);
  expect(through).toEqual([]);
}, 120_000);

test("a door lets people in and out at any angle, and nobody through the wall beside it", async () => {
  const { walker } = await site(0);
  const through: string[] = [];
  const locked: string[] = [];
  let inside = 0;
  for (const [n, d] of plan.doors.entries()) {
    for (const aside of [-0.6, 0, 0.6]) {
      for (const slant of [-25, 0, 25]) {
        const turn = (slant * Math.PI) / 180;
        const [dx, dz] = [-d.ax * Math.cos(turn) + d.az * Math.sin(turn), -d.az * Math.cos(turn) - d.ax * Math.sin(turn)];
        const [x, z] = [d.x + d.az * aside - dx * 3.5, d.z - d.ax * aside - dz * 3.5];
        walker.place(x, z, 0, d.y + 0.4);
        if (Math.hypot(walker.x - x, walker.z - z) > 0.5) continue;
        const from = { x: walker.x, z: walker.z };
        const leak = sprint(walker, byteOf(dx, dz), 110);
        if (leak) through.push(`${d.place} ${n} at ${leak}`);
        if (walker.indoors) inside++;
        const line = [{ x: d.x - d.ax * 0.6, z: d.z - d.az * 0.6 }, { x: d.x + d.ax * 0.6, z: d.z + d.az * 0.6 }, from];
        if (!goAlong(walker, line) && !findWay(walker, from)) locked.push(`${d.place} ${n} at ${spot(walker)}`);
      }
    }
  }
  expect(inside).toBeGreaterThan(1000);
  expect(through).toEqual([]);
  expect(locked).toEqual([]);
}, 120_000);

test("whoever jumps on the way out of a door comes down on the ground before it, not in a basement below", async () => {
  const { walker } = await site(0);
  const sunk: string[] = [];
  let runs = 0;
  for (const [n, d] of plan.doors.entries()) {
    if (floors.floorAt(d.x + d.ax * 1.6, d.z + d.az * 1.6, d.y + 0.2) !== null) continue;
    for (const back of [1, 1.6, 2.2]) for (const pace of [0, 1, 2] as const) for (const slant of [-16, 0, 16]) {
      const [x, z] = [d.x - d.ax * back, d.z - d.az * back];
      walker.place(x, z, 0, d.y);
      if (!walker.indoors || Math.hypot(walker.x - x, walker.z - z) > 0.3) continue;
      runs++;
      let low = Infinity;
      for (let t = 0; t < 110; t++) {
        walker.step({ angle: (byteOf(d.ax, d.az) + slant) & 255, push: 15, pace, jump: t % 48 === 0 }, FULL);
        low = Math.min(low, walker.y - Math.min(heightAt(walker.x, walker.z), d.y));
      }
      if (low < -PERSON.step) sunk.push(`${d.place} ${n}: ${low.toFixed(1)} m`);
    }
  }
  if (process.env.TELL) console.log(`JUMPS out of doors: ${runs}, sunk ${sunk.length}`);
  expect(runs).toBeGreaterThan(2000);
  expect(sunk).toEqual([]);
}, 120_000);

test("somebody put down before the rooms have loaded stands in the room afterwards", async () => {
  const { walker, obstacles, footing } = await site(0);
  let open = false;
  footing.floorAt = (x, z, y) => (open ? floors.floorAt(x, z, y) : null);
  footing.wallBetween = (...at) => (open ? walls.between(...at) : null);
  footing.wallsNear = (...at) => (open ? walls.near(...at) : []);
  const rooms = obstacles["source"].solids.filter((mesh) => mesh.userData.collider === "room");
  const show = (yes: boolean) => {
    open = yes;
    for (const mesh of rooms) mesh.userData.away = !yes;
  };
  const wrong: string[] = [];
  let tried = 0;
  try {
    for (const { id } of places) {
      for (const preferIndoor of [true, false]) {
        // Where the page puts people: the end of a route, on the floor that it leads to.
        const end = id === "TFDL" ? null : nav.route("TFDL", id, { preferIndoor, stepFree: false }, heightAt)?.steps.at(-1)?.points.at(-1);
        if (!end || end.y === undefined || floors.floorAt(end.x, end.z, end.y) === null) continue;
        tried++;
        show(false);
        walker.place(end.x, end.z, 0, end.y);
        for (let t = 0; t < 30; t++) walker.step(STAND, FULL);
        show(true);
        walker.roomsOpened(end);
        // Where the floor lies on the ground, the next step alone finds it.
        walker.step(STAND, FULL);
        if (!walker.indoors) wrong.push(`${id} not in the room at ${spot(walker)}`);
        for (let angle = 0; angle < 256; angle += 64) {
          const leak = sprint(walker, angle, 60);
          if (leak) wrong.push(`${id} through a wall at ${leak}`);
        }
      }
    }
  } finally {
    show(true);
  }
  expect(tried).toBeGreaterThan(20);
  expect(wrong).toEqual([]);
}, 120_000);

test("somebody who jumps on stairs and ramps stays inside, where walls stop them", async () => {
  const { walker, obstacles } = await site(0);
  const through: string[] = [];
  let runs = 0;
  for (const [i, x1, z1, x2, z2, kind] of plan.walls) {
    const piece = plan.pieces[i]!;
    if (kind === Edge.Step || kind === Edge.Header || !piece.slope) continue;
    const length = Math.hypot(x2 - x1, z2 - z1);
    const [ux, uz] = [(x2 - x1) / length, (z2 - z1) / length];
    const count = Math.max(1, Math.round(length / 6));
    for (let k = 0; k < count; k++) {
      const s = ((k + 0.5) / count) * length;
      const [wx, wz] = [x1 + ux * s, z1 + uz * s];
      for (const side of [1, -1]) {
        for (const slant of [0, 0.7, -0.7]) {
          const [dx, dz] = [uz * side * Math.cos(slant) - ux * Math.sin(slant), -ux * side * Math.cos(slant) - uz * Math.sin(slant)];
          // From as far away as there is room for a run-up.
          const free = [1.6, 1, 0.6].some((back) => {
            const [x, z] = [wx - dx * back, wz - dz * back];
            const y = floors.floorAt(x, z, heightOf(piece, wx, wz) + 0.1);
            if (y === null || walls.between(wx - dx * 0.05, wz - dz * 0.05, x, z, y)) return false;
            walker.place(x, z, 0, y);
            return obstacles.indoors && Math.hypot(walker.x - x, walker.z - z) < 0.01;
          });
          if (!free) continue;
          runs++;
          // Off with a jump at full speed.
          [walker.vx, walker.vz] = [dx * PACE[2], dz * PACE[2]];
          let left: string | null = null;
          for (let t = 0; t < 40 && !left; t++) {
            left = sprint(walker, byteOf(dx, dz), 1, () => t === 0);
            if (walker.indoors) continue;
            if (plan.doors.some((d) => Math.hypot(d.x - walker.x, d.z - walker.z) < 3)) break;
            left ??= spot(walker);
          }
          if (left) through.push(`${piece.place ?? "a tunnel"} at ${left}`);
        }
      }
    }
  }
  expect(runs).toBeGreaterThan(500);
  expect(through).toEqual([]);
}, 120_000);

test("the head keeps clear of ceilings and lamps in a jump down the stairs inside", async () => {
  const { walker } = await site(0);
  const wrong: string[] = [];
  let jumps = 0;
  for (const [i, { kind, slope, place }] of plan.pieces.entries()) {
    if (kind !== "stairs") continue;
    const [ax, az, ay, bx, bz] = slope![2] > slope![5] ? slope! : [slope![3], slope![4], slope![5], slope![0], slope![1]];
    const length = Math.hypot(bx - ax, bz - az);
    const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
    for (const pace of [0, 1, 2] as const) for (const at of [0, 12, 24]) {
      walker.place(ax, az, (Math.atan2(dx, -dz) * 180) / Math.PI, ay);
      [walker.vx, walker.vz] = [dx * PACE[pace], dz * PACE[pace]];
      let least = Infinity;
      for (let t = 0; t < at + 50; t++) {
        walker.step({ angle: byteOf(dx, dz), push: 15, pace, jump: t === at }, FULL);
        if (walker.grounded) continue;
        // Over the middle of the body, and over the face of somebody who leans ahead.
        for (const ahead of [0, 0.3]) {
          const turned = (walker.heading * Math.PI) / 180;
          const [x, z] = [walker.x + Math.sin(turned) * ahead, walker.z - Math.cos(turned) * ahead];
          const over = plan.pieces[floors.under(x, z, walker.y)];
          if (over) least = Math.min(least, heightOf(over, x, z) + over.h - walker.y);
        }
      }
      if (least < Infinity) jumps++;
      // Hair ends 1.87 m above the feet at most.
      if (least < 1.9) wrong.push(`${place} ${i}, pace ${pace}, jump at ${at}: ${least.toFixed(2)} m`);
    }
  }
  expect(jumps).toBeGreaterThan(1000);
  expect(wrong).toEqual([]);
}, 120_000);

/** Doors with a step or higher ground a few metres before them, so that a jump from there comes in high. */
const HIGH = ["MFH", "PF", "SB", "SS"];

test("the head passes below the bar of a door in a jump", async () => {
  const { walker, footing } = await site(0);
  const wrong: string[] = [];
  let jumps = 0;
  for (const d of plan.doors) for (const way of [1, -1]) for (const pace of [1, 2] as const) {
    if (!HIGH.includes(d.place)) continue;
    const far = [0, 4.2, 5.5][pace]!;
    const [x, z] = [d.x + d.ax * far * way, d.z + d.az * far * way];
    const angle = byteOf(-d.ax * way, -d.az * way);
    for (let at = 4; at < 90; at += 5) {
      walker.place(x, z, (angle / 256) * 360, footing.floorAt(x, z, d.y) ?? heightAt(x, z));
      let [most, drop] = [-Infinity, 0];
      for (let t = 0; t < at + 50; t++) {
        const { y: from, vy } = walker;
        walker.step({ angle, push: 15, pace, jump: t >= at && t < at + 3 }, FULL);
        const out = (walker.x - d.x) * d.ax + (walker.z - d.z) * d.az + 0.05;
        if (walker.grounded || Math.abs(out) > 1.7) continue;
        drop = Math.max(drop, from - walker.y + Math.min(vy, 0) / 60);
        // The bar is 0.2 m thick and hangs 2.3 m above the sill, see interiors/doors.ts. Runners lean ahead with the head.
        if (out * way > -0.2 && out * way < 0.5) most = Math.max(most, walker.y - d.y);
      }
      if (most > -Infinity) jumps++;
      // Hair ends 1.85 m above the feet in a jump at a jog, and 1.8 m at a sprint. Nobody is pushed down suddenly.
      if (most > [0, 0.45, 0.5][pace]! || drop > 0.06) wrong.push(`${d.place} ${d.x}, ${d.z}, ${way > 0 ? "in" : "out"} at pace ${pace}, jump at ${at}: feet ${most.toFixed(2)} m above the sill, pushed down ${drop.toFixed(3)} m in a tick`);
    }
  }
  expect(jumps).toBeGreaterThan(400);
  expect(wrong).toEqual([]);
}, 120_000);
