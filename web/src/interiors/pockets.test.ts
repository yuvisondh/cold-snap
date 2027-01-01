import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { MeshBasicMaterial } from "three/webgpu";
import { site, plan } from "../player/site.testkit";
import { TICK } from "../player/walker";
import { Leaves, stand, type Leaf, type Swing } from "./doors";
import { MODELS, modelsAround } from "./models.testkit";
import type { Door } from "./plan";

/**
 * Nobody is shut in between the open leaf of a door and what stands beside it. Somebody stands there while the door opens, then walks in
 * 32 directions, up to three times 1.5 s. Shut in is who gets 1.2 m away without the leaves, but not with them.
 */
const GRID = 0.1, FREE = 1.2, LEG = 90;
/** The doors with the least room beside an open leaf: building, x, z. */
const DOORS = [["SB", 16.94, -148.96], ["RC", -133.5, 163.06], ["EDT", 229.19, 96.39], ["MFH", 109.04, 103.47], ["PF", 152.28, 52.34]] as const;
const doors = DOORS.map(([place, x, z]) => plan.doors.find((d) => d.place === place && Math.hypot(d.x - x, d.z - z) < 1)!);
const depths = existsSync(MODELS) ? await modelsAround([...doors]) : new Map<Door, { depth: number }>();
interface At { x: number; y: number; z: number; open: number }

test("whoever stands in a pen of leaves is found", async () => {
  expect(shutIn(await site(0), doors[0]!, true)).toHaveLength(1);
}, 300_000);

test("nobody is shut in beside an open door, with 0.2 m of snow", async () => {
  const campus = await site(0.2);
  expect(doors.flatMap((d) => shutIn(campus, d, false).map((place) => `${d.place} ${place}`))).toEqual([]);
}, 300_000);

/** The places beside a door, in metres to its right and out from it, where somebody is shut in. With `pen` only one place, and four leaves round it. */
function shutIn({ walker, obstacles, footing, heightAt }: Awaited<ReturnType<typeof site>>, d: Door, pen: boolean): string[] {
  const world = (u: number, o: number) => ({ x: d.x + d.az * u + d.ax * o, z: d.z - d.ax * u + d.az * o });
  const leaves = new Leaves(plan.doors, new MeshBasicMaterial(), new MeshBasicMaterial()), middle = world(0, 1.6);
  const fence: Leaf[] = pen ? ([[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]] as const).map(([x, z]) => ({ x: middle.x + x, y: d.y - 0.5, z: middle.z + z, ux: z ? 1 : 0, uz: x ? 1 : 0, long: 1.3, high: 3, thick: 0.05 })) : [];
  let solid = true;
  (obstacles as unknown as { source: { indoor: { doors: Door[]; readonly leaves: Leaf[] } } }).source.indoor = { doors: plan.doors, get leaves() { return solid ? [...leaves.solid, ...fence] : []; } };
  const swings = (leaves as unknown as { swings: Map<Door, Swing> }).swings;
  const update = (dt: number) => {
    const { x, z, speed } = walker;
    // A jump of more than 8 m would make the leaves forget where they stand.
    Object.assign((leaves as unknown as { last: object }).last, { x, z });
    leaves.update(dt, { x, z, speed }, [], { x, z }, 75, 45);
    const s = swings.get(d);
    if (s) s.depth = depths.get(d)?.depth ?? 0;
  };
  const front = { ...world(0, 2.2), y: d.y, open: 0 };
  walker.place(front.x, front.z, 0, heightAt(front.x, front.z));
  update(0);
  const swing = swings.get(d)!, wall = stand(1, 0, false, swing.depth).pin[1];
  // Twice: the first time only brings the leaves there, so that nobody is put into the old ones and set beside them.
  const put = (p: At) => {
    for (let k = 0; k < 2; k++) {
      swing.open = p.open;
      walker.place(p.x, p.z, 0, p.y);
      Object.assign(walker as unknown as object, { x: p.x, y: p.y, z: p.z, safe: { x: p.x, y: p.y, z: p.z }, put: { x: p.x, z: p.z } });
      obstacles.indoors = footing.floorAt(p.x, p.z, p.y) !== null;
      update(0);
      obstacles.finish(p.x, p.z);
    }
  };
  const tick = (angle: number, push: number) => { update(TICK); walker.step({ angle, push, pace: 0, jump: false }, { speed: 1, sprint: true }); };
  const from = (p: At) => Math.hypot(walker.x - p.x, walker.z - p.z);
  const getsAway = (p: At) => {
    let ends = [p];
    for (let leg = 0; leg < 3; leg++) {
      const next: { at: At; far: number }[] = [];
      for (const end of ends) for (let angle = 0; angle < 256; angle += 8) {
        put(end);
        for (let t = 0, x = 0, z = 0; t < LEG; t++) {
          tick(angle, 15);
          if (from(p) >= FREE) return true;
          if (t % 15 < 14) continue;
          // Whoever has not moved a centimetre in a quarter of a second stands still for good.
          if (Math.hypot(walker.x - x, walker.z - z) < 0.01) break;
          [x, z] = [walker.x, walker.z];
        }
        next.push({ at: { x: walker.x, y: walker.y, z: walker.z, open: swing.open }, far: from(p) });
      }
      // The next leg starts from the eight places farthest away.
      ends = [];
      for (const { at } of next.sort((a, b) => b.far - a.far)) if (ends.length < 8 && ends.every((e) => Math.hypot(e.x - at.x, e.z - at.z) > 0.08)) ends.push(at);
    }
    return false;
  };
  // Between a wall of the building and a wall of the room nobody ever stands. All that hangs together with the front of the door counts, on a grid of 0.1 m.
  const reached = new Set<string>();
  for (const open of [0, 0.25, 0.5, 0.75, 1]) {
    put({ ...front, y: heightAt(front.x, front.z), open });
    const seen = new Set<string>(), next: [a: number, b: number, y: number][] = [[0, 22, d.y]];
    while (next.length) {
      const [a, b, was] = next.pop()!, q = world(a / 10, b / 10), floor = footing.floorAt(q.x, q.z, was), y = floor ?? heightAt(q.x, q.z);
      if (seen.has(`${a},${b}`) || Math.abs(a) > 34 || b < 0 || b > 34 || Math.abs(y - was) > 0.4) continue;
      seen.add(`${a},${b}`);
      obstacles.indoors = floor !== null;
      if (obstacles.blocked(q.x, y, q.z)) continue;
      reached.add(`${a},${b}`);
      next.push([a + 1, b, y], [a - 1, b, y], [a, b + 1, y], [a, b - 1, y]);
    }
  }
  const held: string[] = [];
  for (let u = -1.7; u < 1.75; u += GRID) for (let o = wall; o < wall + 2.1; o += GRID) {
    // Behind the open leaf: it hangs 1.17 m from the middle, and with a wall farther off than 2 m everybody gets past.
    if (pen ? Math.hypot(u, o - 1.6) > GRID / 2 : Math.abs(u) < 1.15) continue;
    const q = world(u, o), p: At = { ...q, y: footing.floorAt(q.x, q.z, d.y) ?? heightAt(q.x, q.z), open: 0 };
    if (!pen && !reached.has(`${Math.round(u * 10)},${Math.round(o * 10)}`)) continue;
    put(p);
    if (from(p) > 0.03) continue;
    for (let t = 0; t < 72; t++) tick(0, 0);
    const now: At = { x: walker.x, y: walker.y, z: walker.z, open: swing.open };
    if (getsAway(now)) continue;
    solid = false;
    if (getsAway(now)) held.push(`${u.toFixed(1)}/${o.toFixed(1)}`);
    solid = true;
  }
  return held;
}
