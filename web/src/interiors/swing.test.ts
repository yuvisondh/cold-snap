import { expect, test } from "vitest";
import { apart, Leaves, stand, Swing } from "./doors";
import type { Door } from "./plan";
import { MeshBasicMaterial } from "three/webgpu";

/** A door at the origin that looks north: u is -x, o is -z. */
const door: Door = { place: "A", kind: "yes", x: 0, y: 0, z: 0, ax: 0, az: -1 };
const FRAME = 1 / 60;
const NOBODY: { x: number; z: number }[] = [];

/** Walks on a straight line and answers how near a leaf came, and how far the door was open at the sill. */
function walk(from: [u: number, o: number], to: [u: number, o: number], speed: number, frame = FRAME) {
  const leaves = new Leaves([door], new MeshBasicMaterial(), new MeshBasicMaterial());
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const swing = () => (leaves as unknown as { swings: Map<Door, Swing> }).swings.get(door)!;
  let [nearest, open, before] = [Infinity, -1, from[1]];
  for (let gone = 0; gone <= length; gone += speed * frame) {
    const [u, o] = [0, 1].map((k) => from[k]! + ((to[k]! - from[k]!) * gone) / length) as [number, number];
    leaves.update(frame, { x: -u, z: -o, speed }, NOBODY, { x: 0, z: 0 }, 75, 45);
    const { angle, inwards, open: now } = swing();
    for (const side of [-1, 1] as const) nearest = Math.min(nearest, apart(stand(side, angle, inwards, 0), u, o));
    if (Math.sign(o) !== Math.sign(before)) open = now;
    before = o;
  }
  return { nearest, open };
}

test("a leaf turns out of its frame and never goes past its own hole", () => {
  for (const inwards of [false, true]) for (const side of [-1, 1] as const) for (let angle = 0; angle <= Math.PI / 2 + 1e-9; angle += Math.PI / 36) {
    const { pin, along, through } = stand(side, angle, inwards, 0);
    for (const a of [0, 1.16]) for (const t of inwards ? [0, 0.045] : [0, -0.045]) expect(Math.abs(pin[0] + along[0] * a + through[0] * t)).toBeLessThan(1.17);
    if (angle > 0.1) expect(Math.sign(pin[1] + along[1] * 1.16)).toBe(inwards ? -1 : 1);
  }
});

test("nobody touches a leaf on the way in or out, walking, running or sprinting, at 60, 30 and 15 pictures a second", () => {
  const close: string[] = [];
  for (const speed of [1.6, 3.8, 5.8]) for (const frame of [1 / 60, 1 / 30, 1 / 15]) for (const u of [-0.75, -0.4, 0, 0.4, 0.75]) for (const way of [1, -1]) {
    const { nearest, open } = walk([u, 9 * way], [u, -9 * way], speed, frame);
    if (nearest < 0.34 || open < 0.99) close.push(`${speed} m/s, ${Math.round(1 / frame)} pictures, ${u} m beside the middle, ${way > 0 ? "in" : "out"}: ${nearest.toFixed(2)} m, open ${open.toFixed(2)}`);
  }
  expect(close).toEqual([]);
});

test("a leaf waits for somebody who stands in its way", () => {
  const swing = new Swing(door);
  for (let i = 0; i < 300; i++) swing.move(FRAME, true, [{ x: 0.3, z: -0.6 }]);
  expect(swing.open).toBeLessThan(0.7);
  expect(Math.min(...([-1, 1] as const).map((side) => apart(stand(side, swing.angle, false, 0), -0.3, 0.6)))).toBeGreaterThan(0.33);
  for (let i = 0; i < 300; i++) swing.move(FRAME, true, [{ x: 0, z: -4 }]);
  expect(swing.open).toBe(1);
});

test("a shutting leaf waits while anybody stands in its sweep, the visitor or one of the crowd", () => {
  for (const u of [-1, -0.6, 0, 0.6, 1]) for (const o of [0.2, 0.7, 1.1, -0.5]) for (const visitor of [true, false]) {
    const leaves = new Leaves([door], new MeshBasicMaterial(), new MeshBasicMaterial());
    const spot = { x: -u, z: -o, speed: 0 };
    const away = { x: 0, z: 9, speed: 0 };
    // Placed there by a jump, so the door stands open at once, unless its open leaf would stand in them: leaves are solid.
    for (let i = 0; i < 400; i++) leaves.update(FRAME, visitor ? spot : away, visitor ? NOBODY : [spot], { x: 0, z: 9 }, 75, 45);
    const { open, angle } = (leaves as unknown as { swings: Map<Door, Swing> }).swings.get(door)!;
    const from = (turned: number) => Math.min(...([-1, 1] as const).map((side) => apart(stand(side, turned, false, 0), u, o)));
    if (Math.abs(u) === 1 && o > 0.5) expect(from(angle)).toBeGreaterThan(0.33);
    else expect(open).toBe(1);
  }
  const swing = new Swing(door);
  swing.open = 1;
  for (let i = 0; i < 400; i++) swing.move(FRAME, false, [{ x: 0.5, z: -0.7 }]);
  expect(swing.open).toBeGreaterThan(0.3);
});

test("a door shuts slowly behind the last one, and opens for people of the crowd", () => {
  const leaves = new Leaves([door], new MeshBasicMaterial(), new MeshBasicMaterial());
  const swing = () => (leaves as unknown as { swings: Map<Door, Swing> }).swings.get(door)!;
  const far = { x: 0, z: 7, speed: 0 };
  const run = (seconds: number, others: { x: number; z: number }[]) => { for (let t = 0; t < seconds; t += FRAME) leaves.update(FRAME, far, others, { x: 0, z: 9 }, 75, 45); };
  run(1, NOBODY);
  expect(swing().open).toBe(0);
  run(1, [{ x: 0, z: -1.9 }]);
  expect(swing().open).toBe(1);
  run(1.2, NOBODY);
  expect(swing().open).toBeGreaterThan(0.4);
  run(1.5, NOBODY);
  expect(swing().open).toBe(0);
});

test("the leaves beside the visitor are told as solid pieces, where they are drawn", () => {
  const next: Door = { ...door, x: 40 };
  const leaves = new Leaves([door, next], new MeshBasicMaterial(), new MeshBasicMaterial());
  const list = leaves.solid;
  const go = (x: number, z: number, seconds: number) => { for (let t = 0; t < seconds; t += FRAME) leaves.update(FRAME, { x, z, speed: 0 }, NOBODY, { x: 0, z: 0 }, 75, 45); };
  expect(list).toEqual([]);
  go(0, -5, 0.1);
  expect(list).toHaveLength(2);
  // Shut, they fill the hole between the posts. u is -x and o is -z here.
  for (const [k, side] of [-1, 1].entries()) {
    expect(list[k]!.x).toBeCloseTo(-side * (1.165 - 0.58), 3);
    expect(list[k]!.z).toBeCloseTo(-0.05, 3);
    expect(Math.abs(list[k]!.ux)).toBeCloseTo(1, 6);
  }
  go(0, -5, 0.1);
  go(0, -2.6, 2);
  // Open, they stand beside the way and reach straight out from the wall.
  for (const [k, side] of [-1, 1].entries()) {
    expect(list[k]!.x).toBeCloseTo(-side * (1.165 - 0.0225), 3);
    expect(list[k]!.z).toBeCloseTo(-0.05 - 0.0225 - 0.58, 3);
    expect(list[k]!.uz).toBeCloseTo(-1, 6);
  }
  go(0, -7, 0.1);
  expect(leaves.solid).toBe(list);
  expect(list).toEqual([]);
});
