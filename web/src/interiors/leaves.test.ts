import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { MeshBasicMaterial } from "three/webgpu";
import { site, plan } from "../player/site.testkit";
import { PERSON, TICK } from "../player/walker";
import { apart, Leaves, stand, type Swing } from "./doors";
import { MODELS, modelsAround } from "./models.testkit";
import type { Door } from "./plan";

/** Doors where people have stopped before: at the leaf, beside the frame, at a post and at the wall outside. All of them are tried in every run. */
const HARD = ["ICT", "RC", "RT", "SB", "TI"];
/** Two upper doors open into a link without rooms, see player/sills.test.ts. */
const SHUT = (d: Door) => d.place === "SH" && d.y > 1;
const doors = plan.doors.filter((d) => !SHUT(d));
const say = (d: Door) => `${d.place} ${d.x}, ${d.z}`;
/** DOORS=98,110 takes only those rows of the plan. */
const some = doors.filter((d) => !process.env.DOORS || process.env.DOORS.split(",").includes(String(plan.doors.indexOf(d))));
/** How far behind each door its wall stands, where the building models are there. */
let depths: Map<Door, { depth: number }> | null = null;
const world = (d: Door, u: number, o: number) => ({ x: d.x + d.az * u + d.ax * o, z: d.z - d.ax * u + d.az * o });
const seen = (d: Door, x: number, z: number) => [(x - d.x) * d.az - (z - d.z) * d.ax, (x - d.x) * d.ax + (z - d.z) * d.az] as const;

/** The campus with solid leaves, which can be made as thin as air to see what else stands in the way. */
async function campus(snow: number) {
  const deep = (depths ??= existsSync(MODELS) ? await modelsAround(doors) : new Map<Door, { depth: number }>());
  const here = { ...(await site(snow)), solid: true };
  const leaves = new Leaves(plan.doors, new MeshBasicMaterial(), new MeshBasicMaterial());
  (here.obstacles as unknown as { source: { indoor: { doors: Door[]; readonly leaves: typeof leaves.solid } } }).source.indoor = { doors, get leaves() { return here.solid ? leaves.solid : []; } };
  const swings = (leaves as unknown as { swings: Map<Door, Swing> }).swings;
  const swing = (d: Door) => swings.get(d)!;
  const update = (dt: number) => {
    const { x, z, speed } = here.walker;
    leaves.update(dt, { x, z, speed }, [], { x, z }, 75, 45);
    for (const s of swings.values()) s.depth = deep.get(s.door)?.depth ?? 0;
  };
  return Object.assign(here, { leaves, swing, update });
}
const angleTo = (dx: number, dz: number) => Math.round(((Math.atan2(dx, -dz) / (2 * Math.PI) + 1) % 1) * 256) & 255;
type Here = Awaited<ReturnType<typeof campus>>;

/** Whether something solid stands at a place beside a door. Leaves do not count while they are thin as air. */
function taken({ obstacles, footing, heightAt }: Here, d: Door, { x, z }: { x: number; z: number }): boolean {
  obstacles.finish(x, z);
  const floor = footing.floorAt(x, z, d.y);
  obstacles.indoors = floor !== null;
  return obstacles.blocked(x, floor ?? heightAt(x, z), z);
}

/** How far somebody gets from a spot in two straight walks, up to 1.2 m. */
function room({ walker, update }: Here, x: number, y: number, z: number): number {
  let best = 0, end = { x, y, z };
  for (let leg = 0; leg < 2; leg++) {
    const from = end;
    for (let k = 0; k < 16; k++) {
      walker.place(from.x, from.z, 0, from.y);
      for (let t = 0; t < 45; t++) {
        update(TICK);
        walker.step({ angle: k * 16, push: 15, pace: 1, jump: false }, { speed: 1, sprint: true });
        const far = Math.hypot(walker.x - x, walker.z - z);
        if (far > best) [best, end] = [far, { x: walker.x, y: walker.y, z: walker.z }];
        if (best > 1.2) return 1.2;
      }
    }
  }
  return best;
}

/** Walks that began with somebody put down too close to an open leaf. */
let close = 0;
/** One walk in a fixed direction towards `u` metres beside the middle of a door. */
interface Run { d: Door; inwards: boolean; slant: number; pace: 0 | 1 | 2; u: number }
const told = ({ d, inwards, slant, pace, u }: Run) => `${plan.doors.indexOf(d)} ${say(d)} ${inwards ? "in" : "out"} at ${slant} degrees, ${u} m beside the middle, pace ${pace}`;

/**
 * Walks it with leaves as solid as on the page. "taken": every place to begin lies in something solid that is no leaf.
 * "stopped": they stop where they get through without leaves. "elsewhere": they stop there without leaves as well.
 */
function run(here: Here, { d, inwards, slant, pace, u }: Run): { end: "through" | "stopped" | "elsewhere" | "taken"; nearest: number; free: number; at: string } {
  const { walker, swing, update } = here;
  const way = inwards ? -1 : 1;
  // The depth of a door is known once somebody was near it.
  const before = world(d, 0, 2.2);
  walker.place(before.x, before.z);
  update(0);
  const wall = -(swing(d)?.depth ?? 0);
  const [du, dout] = [Math.sin((slant * Math.PI) / 180), way * Math.cos((slant * Math.PI) / 180)];
  const angle = angleTo(du * d.az + dout * d.ax, -du * d.ax + dout * d.az);
  const start = (back: number) => world(d, u - du * back, wall - dout * back);
  const go = (solid: boolean, back: number) => {
    here.solid = solid;
    const from = start(back);
    // Twice: the first time the leaves may still stand where the walk before left them.
    for (let k = 0; k < 2; k++) walker.place(from.x, from.z, 0, inwards ? undefined : d.y), update(0);
    // Some doors have a railing a step behind them. Who walks along it has come through as well.
    const past = () => { const [u, o] = seen(d, walker.x, walker.z), m = way * (o - wall); return m > 0.3 && Math.abs(u) > 3 ? 1 : m; };
    const near = () => { const s = swing(d); return Math.min(...([-1, 1] as const).map((side) => apart(stand(side, s.angle, s.inwards, s.depth), ...seen(d, walker.x, walker.z)))); };
    // Somebody can be put down 3 cm too close to a leaf that stands open. That is no walk: it counts once they are clear of it, or if it gets closer.
    const first = near();
    let clear = first >= PERSON.radius, nearest = Infinity;
    for (let t = 0; t < 60 * 8 && past() < 1; t++) {
      update(TICK);
      walker.step({ angle, push: 15, pace, jump: false }, { speed: 1, sprint: true });
      const now = near();
      clear ||= now >= PERSON.radius;
      if (clear || now < first - 0.002) nearest = Math.min(nearest, now);
    }
    if (solid && first < PERSON.radius) close++;
    return { past: past(), nearest };
  };
  here.solid = false;
  const begin = (inwards ? [4.5, 3.6, 2.8] : [2.2, 1.6]).filter((back) => !taken(here, d, start(back)));
  if (!begin.length) return { end: "taken", nearest: Infinity, free: 0, at: "" };
  const back = begin.find((m) => go(false, m).past >= 1), { past, nearest } = go(true, back ?? begin[0]!);
  const { x, y, z } = walker, at = seen(d, x, z).map((v) => v.toFixed(2)).join(", ");
  if (past >= 1) return { end: "through", nearest, free: 1.2, at };
  return { end: back === undefined ? "elsewhere" : "stopped", nearest, free: room(here, x, y, z), at };
}

test.each([0, 0.2])("everybody gets through every door, both ways, at every pace, jumping too, and no leaf touches them, with %f m of snow", async (snow) => {
  const here = await campus(snow);
  const { walker, heightAt, swing, update } = here;
  const wrong: string[] = [];
  /** Metres left after twelve seconds at most, and how near a leaf came. */
  const go = (d: Door, inwards: boolean, y: number | undefined, pace: 0 | 1 | 2, jumps: boolean, frame: number) => {
    const [from, to] = inwards ? [world(d, 0, 4.5), world(d, 0, -1.8)] : [world(d, 0, -1.8), world(d, 0, 4.5)];
    walker.place(from.x, from.z, 0, y);
    update(0);
    let nearest = Infinity;
    const left = () => Math.hypot(to.x - walker.x, to.z - walker.z);
    for (let ticks = 0; left() > 0.5 && ticks < 60 * 12; ticks++) {
      if (ticks % frame === 0) update(TICK * frame);
      walker.step({ angle: angleTo(to.x - walker.x, to.z - walker.z), push: 15, pace, jump: jumps && ticks % 40 === 0 }, { speed: 1, sprint: true });
      const s = swing(d);
      for (const side of [-1, 1] as const) nearest = Math.min(nearest, apart(stand(side, s.angle, s.inwards, s.depth), ...seen(d, walker.x, walker.z)));
    }
    return { left: left(), nearest, y: walker.y };
  };
  for (const d of doors) for (const [pace, jumps] of [[0, false], [1, false], [2, false], [2, true]] as const) for (const frame of [1, 2]) {
    let floor = 0;
    for (const inwards of [true, false]) {
      const from = world(d, 0, 4.5), y = inwards ? heightAt(from.x, from.z) : floor;
      const { left, nearest, y: end } = go(d, inwards, y, pace, jumps, frame);
      if (inwards) floor = end;
      const what = `${say(d)} ${inwards ? "in" : "out"}, pace ${pace}${jumps ? " jumping" : ""}, ${60 / frame} pictures`;
      if (nearest < PERSON.radius) wrong.push(`${what}: a leaf at ${nearest.toFixed(2)} m`);
      if (left <= 0.5) continue;
      // Some doors have a post or a wall a few metres before them.
      here.solid = false;
      const alone = go(d, inwards, y, pace, jumps, frame).left;
      here.solid = true;
      if (left > alone + 0.3) wrong.push(`${what}: ${left.toFixed(1)} m short, ${alone.toFixed(1)} m without leaves`);
    }
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
}, 600_000);

const chosen = some.filter((d, i) => process.env.DOORS || process.env.EVERY || HARD.includes(d.place) || i % 8 === 0);

test.each([0, 0.2])("whoever walks at a door straight or slantwise and keeps the direction gets through it, with %f m of snow", async (snow) => {
  const here = await campus(snow);
  const wrong: string[] = [];
  const count = { through: 0, stopped: 0, elsewhere: 0, taken: 0 };
  close = 0;
  for (const d of chosen) for (const inwards of [true, false]) for (const slant of [0, -30, 30, -45, 45]) for (const pace of [0, 1, 2] as const) {
    const one = { d, inwards, slant, pace, u: 0 }, { end, nearest, free, at } = run(here, one);
    count[end]++;
    if (end === "taken") continue;
    if (end === "stopped") wrong.push(`${told(one)}: stopped at ${at}`);
    if (nearest < PERSON.radius) wrong.push(`${told(one)}: a leaf at ${nearest.toFixed(3)} m`);
    if (free < 1.2) wrong.push(`${told(one)}: held at ${at}, ${free.toFixed(2)} m of room`);
  }
  console.log(`At doors, ${snow} m of snow: ${JSON.stringify(count)}, ${close} put down close to a leaf`);
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
}, 600_000);

test.each([0, 0.2])("whoever walks at a leaf itself is led through or can turn back, with %f m of snow", async (snow) => {
  const here = await campus(snow);
  const wrong: string[] = [];
  const count = { through: 0, stopped: 0, elsewhere: 0, taken: 0 };
  close = 0;
  for (const d of chosen) for (const inwards of [true, false]) {
    // At the doors where people stopped before they come from all sides.
    const all = process.env.EVERY || HARD.includes(d.place);
    for (const slant of all ? [0, -30, 30, -60, 60] : [0]) for (const u of all ? [0, -0.7, 0.7, -0.9, 0.9, -1.1, 1.1] : [-0.7, 0.7, -0.9, 0.9, -1.1, 1.1]) for (const pace of process.env.EVERY ? [1, 2] as const : [2] as const) {
      const one = { d, inwards, slant, pace, u }, { end, nearest, free, at } = run(here, one);
      count[end]++;
      if (end === "taken") continue;
      if (nearest < PERSON.radius) wrong.push(`${told(one)}: a leaf at ${nearest.toFixed(3)} m`);
      if (free < 1.2) wrong.push(`${told(one)}: held at ${at}, ${free.toFixed(2)} m of room`);
      if (process.env.TELL && end === "stopped") console.log(`${told(one)}: stops at ${at}`);
    }
  }
  console.log(`At leaves, ${snow} m of snow: ${JSON.stringify(count)}, ${close} put down close to a leaf`);
  if (wrong.length) console.log(wrong.join("\n"));
  expect(count.through).toBeGreaterThan(count.stopped);
  expect(wrong).toEqual([]);
}, 600_000);

/** The same numbers in every run. */
const lots = (seed: number) => () => ((seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x9e3779b9) | 0) >>> 0) / 4294967296;
/** How many runs at each door, and which of the places beside the doors are tried. EVERY=1 takes ten runs, all places, every door slantwise and at a jog too. */
const [RUNS, EVERY] = process.env.EVERY ? [10, Number(process.env.EVERY)] : [2, 120];

test.each([0, 0.2])("nobody gets into a leaf or is held by one, however they run and jump about, with %f m of snow", async (snow) => {
  const { walker, heightAt, swing, update } = await campus(snow);
  const wrong: string[] = [];
  let [runs, jumps, least] = [0, 0, Infinity];
  for (const [n, d] of some.entries()) for (let run = 0; run < RUNS; run++) {
    const luck = lots(n * 100 + run + 1);
    const from = world(d, luck() * 5 - 2.5, 0.4 + luck() * 3);
    walker.place(from.x, from.z, 0, heightAt(from.x, from.z));
    update(0);
    const near = () => { const s = swing(d); return Math.min(...([-1, 1] as const).map((side) => apart(stand(side, s.angle, s.inwards, s.depth), ...seen(d, walker.x, walker.z)))); };
    // Put down in a leaf that stands open: that is no walk.
    if (near() < PERSON.radius) continue;
    // Sixty pictures a second, and eight on a slow laptop.
    const frame = run % 2 ? 8 : 1;
    let ticks = 0, nearest = Infinity;
    const go = (angle: number, pace: 0 | 1 | 2, jump: boolean) => {
      if (ticks++ % frame === 0) update(TICK * frame);
      walker.step({ angle, push: 15, pace, jump }, { speed: 1, sprint: true });
      if (Math.abs(walker.y - d.y) < 1.5) nearest = Math.min(nearest, near());
    };
    for (let turn = 0; turn < 12; turn++) {
      // Most ways lead to the leaves and behind them.
      const to = world(d, luck() * 5 - 2.5, luck() * 2.4 - 0.6);
      const pace = Math.floor(luck() * 3) as 0 | 1 | 2, hop = luck() < 0.5 ? Math.floor(luck() * 30) : -1;
      if (hop >= 0) jumps++;
      for (let t = 0; t < 45; t++) go(angleTo(to.x - walker.x, to.z - walker.z), pace, t === hop);
    }
    runs++;
    const { x, z, y } = walker;
    let far = 0;
    for (let k = 0; k < 16 && far < 0.8; k++) {
      if (k) walker.place(x, z, 0, y);
      for (let t = 0; t < 60; t++) go(k * 16, 1, false), (far = Math.max(far, Math.hypot(walker.x - x, walker.z - z)));
    }
    least = Math.min(least, nearest);
    if (nearest < PERSON.radius) wrong.push(`${say(d)}, run ${run}: a leaf at ${nearest.toFixed(3)} m`);
    if (far < 0.8) wrong.push(`${say(d)}, run ${run}: held at ${seen(d, x, z).map((v) => v.toFixed(2)).join(", ")}, ${far.toFixed(2)} m of room`);
  }
  if (process.env.TELL) console.log(`${runs} runs, ${jumps} jumps, nearest ${least.toFixed(3)} m`);
  if (wrong.length) console.log(wrong.join("\n"));
  expect(runs).toBeGreaterThan(some.length);
  expect(wrong).toEqual([]);
}, 600_000);

test.each([0, 0.2])("a leaf waits for whoever stands in its way, pushes nobody and lets everybody out again, with %f m of snow", async (snow) => {
  const here = await campus(snow);
  const { walker, obstacles, footing, heightAt, swing, update } = here;
  const wrong: string[] = [];
  let [place, tried, waits] = [0, 0, 0];
  for (const d of some) {
    const start = world(d, 0, 2.2);
    walker.place(start.x, start.z, 0, heightAt(start.x, start.z));
    update(0);
    const s = swing(d), pins = ([-1, 1] as const).map((side) => stand(side, 0, s.inwards, s.depth).pin);
    const near = () => Math.min(...([-1, 1] as const).map((side) => apart(stand(side, s.angle, s.inwards, s.depth), ...seen(d, walker.x, walker.z))));
    // The door opens for the visitor. Here it also shuts, as if it had not seen them.
    let shut = false;
    const move = s.move.bind(s);
    s.move = (dt, _, people) => move(dt, !shut, people);
    for (let i = -28; i <= 28; i++) for (let k = -2; k <= 18; k++) {
      const [u, o] = [i / 10, pins[0]![1] + ((s.inwards ? -1 : 1) * k) / 10];
      if (!pins.some((p) => Math.hypot(u - p[0], o - p[1]) < 1.7) || place++ % EVERY) continue;
      const p = world(d, u, o);
      // They come while the door is shut.
      walker.place(start.x, start.z, 0, heightAt(start.x, start.z));
      s.open = 0;
      update(0);
      obstacles.finish(p.x, p.z);
      const floor = footing.floorAt(p.x, p.z, d.y), y = floor ?? heightAt(p.x, p.z);
      obstacles.indoors = floor !== null;
      if (Math.abs(y - d.y) > 0.6 || obstacles.blocked(p.x, y, p.z)) continue;
      walker.place(p.x, p.z, 0, y);
      const at = { x: walker.x, y: walker.y, z: walker.z };
      if (Math.hypot(at.x - p.x, at.z - p.z) > 0.05 || near() < PERSON.radius) continue;
      tried++;
      let nearest = Infinity;
      const wait = (solid: boolean, frame: number) => {
        here.solid = solid;
        s.open = 0;
        update(0);
        walker.place(at.x, at.z, 0, at.y);
        let moved = 0;
        for (shut of [false, true, false]) for (let t = 0; t < (shut ? 160 : 60); t++) {
          if (t % frame === 0) update(TICK * frame);
          walker.step({ angle: 0, push: 0, pace: 1, jump: false }, { speed: 1, sprint: true });
          if (solid) nearest = Math.min(nearest, near());
          moved = Math.max(moved, Math.hypot(walker.x - at.x, walker.z - at.z));
        }
        return moved;
      };
      // People who stand against a wall step a few centimetres away from it.
      const alone = wait(false, 1), moved = Math.max(wait(true, 8), wait(true, 1));
      if (s.open < 1) waits++;
      const what = `${say(d)}, at ${u.toFixed(1)}, ${o.toFixed(1)}`;
      if (nearest < PERSON.radius) wrong.push(`${what}: a leaf at ${nearest.toFixed(3)} m`);
      if (moved > alone + 0.01) wrong.push(`${what}: moved ${moved.toFixed(2)} m, ${alone.toFixed(2)} without leaves`);
      const open = s.open, far = room(here, at.x, at.y, at.z);
      if (far >= 1.2) continue;
      here.solid = false;
      const without = room(here, at.x, at.y, at.z);
      here.solid = true;
      if (far < without - 0.1) wrong.push(`${what}: held, ${far.toFixed(2)} m of room, ${without.toFixed(2)} without leaves, ${open.toFixed(2)} open`);
    }
    // A jump of more than 8 m makes new doors. Then the leaf that was watched here would not be the one that stands there.
    if (swing(d) !== s) wrong.push(`${say(d)}: the door was made anew in between`);
    delete (s as Partial<Swing>).move;
  }
  if (process.env.TELL) console.log(`${tried} places, the leaf waits at ${waits}`);
  if (wrong.length) console.log(wrong.join("\n"));
  expect(waits).toBeGreaterThan(tried / 5);
  expect(wrong).toEqual([]);
}, 600_000);
