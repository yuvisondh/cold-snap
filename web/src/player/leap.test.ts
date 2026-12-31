import { BoxGeometry, Mesh } from "three/webgpu";
import { expect, test } from "vitest";
import type { Sex } from "../crowd/library";
import { BONE } from "../crowd/motion";
import { AHEAD, furthest, hips, play, stage, type Key, type Picture, type Screen } from "./feel.testkit";
import { PACE } from "./walker";

/*
 * A jump from every speed and every moment of a stride, on all kinds of ground, beside walls, and with clumsy fingers. The
 * same is asked of all of them: it leaves the ground soon, nothing in the body snaps, no foot goes into the ground, and
 * after it the person goes on as before.
 */

type Way = readonly [number, number];
const ON: Way = [0, 1], BACK: Way = [0, -1], RIGHT: Way = [1, 0];
const along = (x: number, z: number) => x * AHEAD[0] + z * AHEAD[1];
const FEET = [BONE.leftFoot, BONE.rightFoot] as const;
/** The way to the right of somebody who looks ahead. */
const ASIDE: Way = [-AHEAD[1], AHEAD[0]];

/** Runs up at a pace, or stands, and jumps at `at`. */
const jump = (pace: 0 | 1 | 2 | null, at = 3, then: Key[] = []): Key[] => (pace === null ? [{ at, jump: true }, ...then] : [{ at: 0.3, to: ON, pace }, { at, to: ON, pace, jump: true }, ...then]);

interface Jump { waits: number; high: number; far: number; air: number; keeps: number; snap: number; snapAt: string; under: number; underAt: string; split: number; gives: number; bends: number; push: number; lands: number; leads: boolean; spin: number; jumps: number }

/** Metres to both sides of a foot at which the way out of the ground is looked for. */
const OUT = Array.from({ length: 21 }, (_, i) => (i - 10) * 0.02);

/** Measures the first jump after `pressed`. */
function measure(pictures: Picture[], pressed: number, ground: (x: number, z: number) => number = () => 0, soft = 0): Jump | null {
  const off = pictures.findIndex((p) => p.t > pressed && !p.grounded);
  if (off < 0) return null;
  const down = pictures.findIndex((p, i) => i > off && p.grounded);
  const flight = pictures.slice(off, down);
  const joint = (p: Picture, b: number) => [p.x + p.joints[b * 3]!, p.y + p.joints[b * 3 + 1]!, p.z + p.joints[b * 3 + 2]!] as const;
  /** Height of an ankle above the ground, and how far ahead of the body it is. */
  const ankle = (p: Picture, k: number) => {
    const [x, y, z] = joint(p, FEET[k]!), h = (p.heading * Math.PI) / 180;
    return { up: y - ground(x, z), ahead: (x - p.x) * Math.sin(h) - (z - p.z) * Math.cos(h) };
  };
  let [snap, snapAt, under, underAt, spin] = [0, "", 0, "", 0];
  for (let i = Math.max(off - 12, 1); i < Math.min(down + 25, pictures.length); i++) {
    const [p, q] = [pictures[i]!, pictures[i - 1]!];
    for (let b = 0; b < p.joints.length / 3; b++) {
      const [dx, dy, dz] = [0, 1, 2].map((k) => p.joints[b * 3 + k]! - q.joints[b * 3 + k]!) as [number, number, number];
      // When the feet stop at a landing the rest of the body goes on down for a moment. That is no snap.
      const d = Math.hypot(dx, Math.min(Math.abs(dy), Math.abs(dy + p.y - q.y)), dz) / Math.max(p.dt * 60, 1);
      if (d > snap) [snap, snapAt] = [d, `joint ${b} at ${p.t.toFixed(2)}`];
    }
    // The ball of a foot is 5 mm above its sole.
    for (const f of FEET) {
      const [x, y, z] = joint(p, f + 1);
      // The shortest way out, which is sideways at the edge of a step.
      const deep = Math.min(...OUT.map((d) => Math.hypot(d, Math.max(ground(x + AHEAD[0] * d, z + AHEAD[1] * d) + 0.005 - soft - y, 0))));
      if (deep > under) [under, underAt] = [deep, `${f === FEET[0] ? "left" : "right"} at ${p.t.toFixed(2)}${p.grounded ? "" : " in the air"}`];
    }
    if (!p.grounded && !q.grounded) spin = Math.max(spin, Math.abs(((p.heading - q.heading + 540) % 360) - 180) / p.dt);
  }
  const [first, last, before] = [pictures[off]!, pictures[down]!, pictures.findLast((p) => p.t <= pressed)!];
  const usual = Math.min(...pictures.filter((p) => p.t <= pressed && p.t > pressed - 0.4).map((p) => hips(p) - p.y));
  const lowest = (from: number, to: number) => Math.min(...pictures.filter((p) => p.t > from && p.t < to).map((p) => hips(p) - p.y));
  const later = pictures.find((p) => p.t > last.t + 0.25) ?? pictures.at(-1)!;
  const [l, r] = [ankle(last, 0), ankle(last, 1)];
  let jumps = 0;
  // Whoever walks off a ledge later leaves the ground as well, but not upwards.
  pictures.forEach((p, i) => i && !p.grounded && pictures[i - 1]!.grounded && (pictures[i + 2]?.y ?? 0) > p.y + 0.02 && jumps++);
  return {
    waits: first.t - pressed, high: Math.max(...flight.map((p) => p.y)) - before.y, far: Math.hypot(last.x - first.x, last.z - first.z), air: last.t - first.t,
    keeps: before.speed > 0.3 ? later.speed / before.speed : 1, snap, snapAt, under, underAt, spin, jumps,
    split: Math.max(...flight.map((p) => Math.abs(ankle(p, 0).ahead - ankle(p, 1).ahead))),
    bends: usual - lowest(pressed, first.t + 0.03), gives: usual - lowest(last.t, last.t + 0.35),
    push: Math.min(ankle(first, 0).up, ankle(first, 1).up), lands: Math.min(l.up, r.up), leads: (l.up < r.up ? l : r).ahead > -0.1,
  };
}

const show = (name: string, j: Jump) => console.log(`${name.padEnd(34)} waits ${j.waits.toFixed(3)} high ${j.high.toFixed(2)} far ${j.far.toFixed(2)} air ${j.air.toFixed(2)} keeps ${j.keeps.toFixed(2)} snap ${j.snap.toFixed(3)} (${j.snapAt}) under ${j.under.toFixed(3)} (${j.underAt}) split ${j.split.toFixed(2)} bends ${j.bends.toFixed(3)} gives ${j.gives.toFixed(3)} push ${j.push.toFixed(2)} lands ${j.lands.toFixed(2)} ${j.leads ? "leads" : "BEHIND"} spin ${j.spin.toFixed(0)} jumps ${j.jumps}`);

/** Metres that a joint moves in a sixtieth of a second at most. In a sprint without a jump it is 0.17. */
const SNAP = 0.2;
/** What holds for every jump. */
function faults(name: string, j: Jump | null): string[] {
  if (!j) return [`${name}: the press got lost`];
  show(name, j);
  const says: [boolean, string][] = [
    [j.waits > 0.151, `leaves the ground after ${j.waits.toFixed(3)} s`], [j.snap > SNAP, `${j.snapAt} moves ${(j.snap * 100).toFixed(0)} cm in one picture`],
    [j.under > 0.03, `the ${j.underAt.replace(" at", " foot at")} is ${(j.under * 100).toFixed(0)} cm in the ground`], [j.jumps !== 1, `${j.jumps} jumps`],
  ];
  return says.filter(([bad]) => bad).map(([, why]) => `${name}: ${why}`);
}

const PACES = [["standing", null], ["a walk", 0], ["a jog", 1], ["a sprint", 2]] as const;

test.each(["m", "f"] as const)("%s jumps from any speed at any moment of a stride", (sex: Sex) => {
  const wrong: string[] = [];
  const mean: Record<string, { far: number; high: number }> = {};
  for (const [name, pace] of PACES) {
    const all: Jump[] = [];
    for (let k = 0; k < (pace === null ? 1 : 10); k++) {
      const at = 2.5 + k * 0.071, title = `${sex} ${name} +${k}`;
      const j = measure(play(jump(pace, at), at + 1.6, "usual", sex), at);
      wrong.push(...faults(title, j));
      if (!j) continue;
      all.push(j);
      const says: [boolean, string][] = [
        // The leg that pushes is on the ground until then, and the other one is when the person comes down.
        [j.push > 0.2, `both feet are off the ground ${(j.push * 100).toFixed(0)} cm before the push`], [j.lands > 0.2, `lands with the feet ${(j.lands * 100).toFixed(0)} cm up`],
        [!j.leads, "lands on a foot that is behind"], [j.gives < 0.04, `knees give only ${(j.gives * 100).toFixed(0)} cm`], [j.gives > 0.25, `knees give ${(j.gives * 100).toFixed(0)} cm`],
        [j.keeps < 0.9, `goes on with ${(j.keeps * 100).toFixed(0)} % of the speed`], [j.high < 0.38 || j.high > 0.52, `${j.high.toFixed(2)} m high`],
        [pace === null && j.bends < 0.1, `knees bend only ${(j.bends * 100).toFixed(0)} cm`], [pace !== null && j.split < 0.5 + pace * 0.1, `the legs are only ${j.split.toFixed(2)} m apart`],
      ];
      wrong.push(...says.filter(([bad]) => bad).map(([, why]) => `${title}: ${why}`));
    }
    const sum = (key: "far" | "high") => all.reduce((s, j) => s + j[key], 0) / all.length;
    mean[name] = { far: sum("far"), high: sum("high") };
  }
  const list = PACES.map(([name]) => mean[name]!);
  console.log(list.map(({ far, high }) => `${far.toFixed(2)} m far, ${high.toFixed(2)} m high`).join("; "));
  // Who is faster jumps further, and a little higher.
  list.slice(1).forEach((m, i) => (expect(m.far).toBeGreaterThan(list[i]!.far + 0.5), expect(m.high).toBeGreaterThan(list[i]!.high)));
  expect(wrong).toEqual([]);
});

const PRESSED = 2.6;
const HANDS: Record<string, [Key[], number]> = {
  "a turn to the right, then a jump": [[{ at: 0.3, to: ON, pace: 2 }, { at: 2.45, to: RIGHT, pace: 2 }, { at: PRESSED, to: RIGHT, pace: 2, jump: true }], PRESSED],
  "a turn back, then a jump": [[{ at: 0.3, to: ON, pace: 2 }, { at: 2.45, to: BACK, pace: 2 }, { at: PRESSED, to: BACK, pace: 2, jump: true }], PRESSED],
  "a turn to the right in the air": [jump(2, PRESSED, [{ at: 2.8, to: RIGHT, pace: 2 }]), PRESSED],
  "a turn back in the air": [jump(1, PRESSED, [{ at: 2.8, to: BACK, pace: 1 }]), PRESSED],
  "off and at once a jump": [[{ at: 0.5, to: ON, pace: 2 }, { at: 0.6, to: ON, pace: 2, jump: true }], 0.6],
  "a jump and off together": [[{ at: 0.5, to: ON, pace: 2, jump: true }], 0.5],
  "stops, and jumps while it brakes": [[{ at: 0.3, to: ON, pace: 2 }, { at: 2.5 }, { at: PRESSED, jump: true }], PRESSED],
  "lets go in the air": [jump(2, PRESSED, [{ at: 2.8 }]), PRESSED],
  "off in the air": [[{ at: 0.5, jump: true }, { at: 0.8, to: ON, pace: 2 }], 0.5],
  "keeps the key down": [[{ at: 0.3, to: ON, pace: 1 }, { at: PRESSED, to: ON, pace: 1, jump: true, held: true }], PRESSED],
  "presses twice at once": [jump(1, PRESSED, [{ at: 2.68, to: ON, pace: 1, jump: true }]), PRESSED],
  "presses again in the air": [jump(1, PRESSED, [{ at: 2.95, to: ON, pace: 1, jump: true }]), PRESSED],
};

test.each(["usual", "slow", "slowest"] as Screen[])("a jump survives clumsy fingers and turns on a screen that is %s", (screen) => {
  const wrong: string[] = [];
  for (const [name, [keys, at]] of Object.entries(HANDS)) {
    const pictures = play(keys, at + 2.2, screen);
    const j = measure(pictures, at);
    wrong.push(...faults(`${screen}, ${name}`, j));
    // Nothing to push against in the air: a turn there is slow.
    if (j && j.spin > 260) wrong.push(`${screen}, ${name}: turns ${j.spin.toFixed(0)} degrees a second in the air`);
  }
  for (const [name, pace] of PACES) wrong.push(...faults(`${screen}, ${name}`, measure(play(jump(pace, 2.5), 4.4, screen), 2.5)));
  expect(wrong).toEqual([]);
});

test("a jump that is asked for shortly before a landing follows it at once", () => {
  const wrong: string[] = [];
  const at = 2.6;
  for (const [name, pace] of PACES) for (const early of [0.1, 0.06, 0.02]) {
    const once = play(jump(pace, at), at + 1.2);
    const off = once.findIndex((p) => p.t > at && !p.grounded);
    const lands = once.find((p, i) => i > off && p.grounded)!.t;
    const second = measure(play(jump(pace, at, [{ at: lands - early, ...(pace !== null && { to: ON, pace }), jump: true }]), lands + 2), lands);
    wrong.push(...faults(`${name}, again ${early} s before the landing`, second && { ...second, jumps: second.jumps - 1 }));
  }
  expect(wrong).toEqual([]);
});

/** Steps of 16 cm on treads of 30 cm, a ledge and a bank, from 3 m ahead of the place where the jump is asked for. */
const steps = (d: number, up: number) => Math.min(Math.max(Math.ceil(d / 0.3), 0), 12) * 0.16 * up;
const GROUNDS: Record<string, { ground?: (d: number) => number; snow?: number; slip?: number; paces?: (0 | 1 | 2)[] }> = {
  "steps up": { ground: (d) => steps(d, 1) }, "steps down": { ground: (d) => steps(d, -1) },
  "a ledge of 1 m": { ground: (d) => (d > 0 ? -1 : 0) }, "a bank up": { ground: (d) => Math.max(d, 0) * 0.35 }, "a bank down": { ground: (d) => Math.max(d, 0) * -0.35 },
  "a curb": { ground: (d) => (d > 0 ? 0.15 : 0) }, "deep snow": { snow: 0.2 }, ice: { slip: 1 },
};

/** Metres from the jump to the edge. EVERY=1 tries all of them. */
const LEADS = process.env.EVERY ? Array.from({ length: 20 }, (_, i) => i / 10) : [0.2, 0.9];

test("a jump lands on steps, banks, snow and ice", async () => {
  const wrong: string[] = [];
  for (const [name, { ground = () => 0, snow = 0, slip = 0 }] of Object.entries(GROUNDS)) for (const pace of [0, 1, 2] as const) for (const lead of LEADS) {
    // The jump begins so far before the edge.
    const speed = PACE[pace]!, at = 2.5;
    let edge = 1e6;
    const heightAt = (x: number, z: number) => ground(along(x, z) - edge);
    const place = await stage({ heightAt, snow, slip });
    const flat = play(jump(pace, at), at + 0.1, "usual", "m", place).findLast((p) => p.t <= at)!;
    edge = along(flat.x, flat.z) + lead + speed * 0.1;
    const pictures = play(jump(pace, at), at + 2, "usual", "m", place);
    wrong.push(...faults(`${name}, ${["walk", "jog", "sprint"][pace]}, ${lead} m`, measure(pictures, at, heightAt, snow ? 0.12 : 0)));
  }
  expect(wrong).toEqual([]);
});

/** A block that is `wide` across the way and `deep` along it, `d` metres ahead and `side` to the right. */
function block(d: number, side: number, wide: number, deep: number, from: number, to: number): Mesh {
  const mesh = new Mesh(new BoxGeometry(wide, to - from, deep));
  mesh.position.set(AHEAD[0] * d - AHEAD[1] * side, (from + to) / 2, AHEAD[1] * d + AHEAD[0] * side);
  mesh.rotation.y = Math.atan2(AHEAD[0], AHEAD[1]);
  mesh.updateMatrixWorld();
  return mesh;
}

test("a jump beside walls, below a ceiling and in a door", async () => {
  const wrong: string[] = [];
  const at = 2.5;
  for (const [name, pace] of PACES) {
    const reach = pace === null ? 0 : along(...(({ x, z }) => [x, z] as const)(play(jump(pace, at), at + 0.1).findLast((p) => p.t <= at)!));
    /** `wall`: metres from the start to its side, and the way there. */
    const places: Record<string, { solids: Mesh[]; wall?: readonly [number, Way]; ceiling?: number }> = {
      "a wall right ahead": { solids: [block(reach + 0.75, 0, 6, 0.5, 0, 4)], wall: [reach + 0.5, AHEAD] },
      "a wall 1.5 m ahead": { solids: [block(reach + 1.75, 0, 6, 0.5, 0, 4)], wall: [reach + 1.5, AHEAD] },
      "a wall on the right": { solids: [block(reach + 5, 0.61, 0.5, 40, 0, 4)], wall: [0.36, ASIDE] },
      "walls on both sides": { solids: [block(reach + 5, 0.7, 0.5, 14, 0, 4), block(reach + 5, -0.7, 0.5, 14, 0, 4)], wall: [0.45, ASIDE] },
      ...(pace === null && { "the back to a wall": { solids: [block(-0.61, 0, 6, 0.5, 0, 4)], wall: [0.36, [-AHEAD[0], -AHEAD[1]]] as const } }),
      "a rail beside": { solids: [block(reach + 5, 0.4, 0.05, 20, 0, 1.05)] },
      "a low ceiling": { solids: [block(reach + 5, 0, 6, 20, 2.05, 2.3)], ceiling: 2.05 },
      "a door": { solids: [block(reach + 1.2, -2.5, 4, 0.3, 0, 3), block(reach + 1.2, 2.5, 4, 0.3, 0, 3), block(reach + 1.2, 0, 1, 0.3, 2.1, 3)] },
    };
    for (const [where, { solids, wall, ceiling }] of Object.entries(places)) {
      const title = `${name}, ${where}`;
      const pictures = play(jump(pace, at), at + 2, "usual", "m", await stage({ solids }));
      wrong.push(...faults(title, measure(pictures, at)));
      let [into, over, which, when] = [0, 0, 0, 0];
      for (const p of pictures) if (p.t > at) for (let b = 0; b < p.joints.length / 3; b++) {
        const deep = wall ? (p.x + p.joints[b * 3]!) * wall[1][0] + (p.z + p.joints[b * 3 + 2]!) * wall[1][1] - wall[0] : 0;
        if (deep > into) [into, which, when] = [deep, b, p.t];
        if (ceiling) over = Math.max(over, p.y + p.joints[b * 3 + 1]! - ceiling);
      }
      if (into > 0.05) wrong.push(`${title}: joint ${which} at ${when.toFixed(2)} is ${(into * 100).toFixed(0)} cm in the wall`);
      if (over > 0) wrong.push(`${title}: a joint is ${(over * 100).toFixed(0)} cm in the ceiling`);
    }
  }
  expect(wrong).toEqual([]);
});

test("somebody who runs against a wall at an angle goes along it, looks where they go and keeps head and arms out of it", async () => {
  const wrong: string[] = [];
  const [rx, rz] = [-AHEAD[1], AHEAD[0]];
  for (const angle of [15, 30, 45, 60, 75, 90]) for (const side of [1, -1]) for (const pace of [0, 1, 2] as const) for (const jumps of [false, true]) {
    const title = `${angle} degrees ${side > 0 ? "right" : "left"}, pace ${pace}${jumps ? ", with a jump" : ""}`;
    const a = (angle * Math.PI) / 180;
    // Along the wall, and out of it towards the person.
    const [lx, lz] = [AHEAD[0] * Math.cos(a) + rx * Math.sin(a) * side, AHEAD[1] * Math.cos(a) + rz * Math.sin(a) * side];
    const [nx, nz] = [lz * -side, lx * side];
    const far = PACE[pace] * 1.2, [wx, wz] = [AHEAD[0] * far, AHEAD[1] * far];
    const wall = new Mesh(new BoxGeometry(40, 4, 0.5));
    wall.position.set(wx - nx * 0.25, 2, wz - nz * 0.25);
    wall.rotation.y = Math.atan2(-lz, lx);
    wall.updateMatrixWorld();
    const pictures = play([{ at: 0.3, to: ON, pace }, ...(jumps ? [{ at: 2.6, to: ON, pace, jump: true }] : [])], 4.2, "usual", "m", await stage({ solids: [wall] }));
    const least = Math.min(...pictures.map((p) => (p.x - wx) * nx + (p.z - wz) * nz));
    if (least < 0.25 || least > 0.7) wrong.push(`${title}: comes within ${least.toFixed(2)} m of the wall`);
    let [into, which, when] = [0, 0, 0];
    for (const p of pictures) for (let b = 0; b < p.joints.length / 3; b++) {
      const deep = -((p.x + p.joints[b * 3]! - wx) * nx + (p.z + p.joints[b * 3 + 2]! - wz) * nz);
      if (deep > into) [into, which, when] = [deep, b, p.t];
    }
    if (into > 0.03) wrong.push(`${title}: joint ${which} at ${when.toFixed(2)} is ${(into * 100).toFixed(0)} cm in the wall`);
    const { metres, joint, t } = furthest(pictures);
    if (metres > SNAP) wrong.push(`${title}: joint ${joint} snaps ${(metres * 100).toFixed(0)} cm at ${t.toFixed(2)}`);
    const [last, before] = [pictures.at(-1)!, pictures.at(-7)!];
    // Who presses on almost straight into it only shuffles along, and still looks at it.
    if (last.speed < 0.6) continue;
    const way = (Math.atan2(last.x - before.x, before.z - last.z) * 180) / Math.PI;
    const off = Math.abs(((last.heading - way + 540) % 360) - 180);
    if (off > 15) wrong.push(`${title}: faces ${off.toFixed(0)} degrees off the way`);
  }
  expect(wrong).toEqual([]);
}, 60_000);
