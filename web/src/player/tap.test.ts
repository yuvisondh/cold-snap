import { expect, test } from "vitest";
import { heightOf, type Piece } from "../interiors/plan";
import { underOf } from "./footing";
import { Roofs } from "./roofs";
import { floors, plan, site } from "./site.testkit";
import { leads, lying, RING, tapped } from "./tap";
import { buildings } from "./walkers.testkit";

type At = { x: number; y: number; z: number };
const EYE = 1.65;

const within = (ring: number[], x: number, z: number): boolean => {
  let odd = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  }
  return odd;
};
const covers = ({ rings: [outline, ...holes] }: Piece, x: number, z: number) => within(outline!, x, z) && !holes.some((hole) => within(hole, x, z));

/** The middle of every piece of floor that lies on it, with the height there. */
const middles = plan.pieces.flatMap((piece) => {
  const ring = piece.rings[0]!;
  const [x, z] = [0, 1].map((k) => ring.reduce((sum, v, i) => sum + (i % 2 === k ? (v * 2) / ring.length : 0), 0)) as [number, number];
  return covers(piece, x, z) ? [{ piece, x, y: heightOf(piece, x, z), z }] : [];
});

/** The first floor that a look goes through within `far` metres, from the drawing of the floors alone. */
function firstFloor(from: At, way: At, far: number): { piece: Piece; at: At } | null {
  let first: { piece: Piece; at: At } | null = null;
  const [ex, ez] = [from.x + way.x * far, from.z + way.z * far];
  for (const piece of plan.pieces) {
    const ring = piece.rings[0]!;
    const box = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < ring.length; i++) {
      const k = i % 2 ? 2 : 0;
      [box[k], box[k + 1]] = [Math.min(box[k]!, ring[i]!), Math.max(box[k + 1]!, ring[i]!)];
    }
    if (Math.max(from.x, ex) < box[0]! || Math.min(from.x, ex) > box[1]! || Math.max(from.z, ez) < box[2]! || Math.min(from.z, ez) > box[3]!) continue;
    const at = (d: number): At => ({ x: from.x + way.x * d, y: from.y + way.y * d, z: from.z + way.z * d });
    const above = (d: number) => at(d).y - heightOf(piece, at(d).x, at(d).z);
    let [low, high] = [0, far];
    if (above(low) < 0 || above(high) > 0) continue;
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (above(middle) > 0) low = middle;
      else high = middle;
    }
    if (!covers(piece, at(high).x, at(high).z)) continue;
    first = { piece, at: at(high) };
    far = high;
  }
  return first;
}

test("a tap inside leads to the floor or the stairs that one sees, on every storey", async () => {
  const { obstacles, footing, heightAt } = await site(0);
  const under = underOf(footing);
  const wrong: string[] = [];
  const count = { upstairs: 0, level: 0, basement: 0, stairs: 0, lower: 0, wall: 0 };
  for (const { piece, x, y, z } of middles) {
    if (Math.abs((floors.floorAt(x, z, y) ?? Infinity) - y) > 0.01) continue;
    obstacles.finish(x, z);
    obstacles.indoors = true;
    // The own eyes, and the camera behind and above the shoulders.
    for (const [back, high] of [[0, EYE], [2.4, 2.1]] as const) for (let turn = 0; turn < 8; turn++) for (const down of [0.15, 0.35, 0.8]) {
      const [sin, cos] = [Math.sin((turn * Math.PI) / 4), Math.cos((turn * Math.PI) / 4)];
      const from = { x: x - sin * back, y: y + high, z: z + cos * back };
      if (Math.abs((floors.floorAt(from.x, from.z, y) ?? Infinity) - y) > 0.6) continue;
      const way = { x: sin * Math.cos(down), y: -Math.sin(down), z: -cos * Math.cos(down) };
      const far = obstacles.clearance(from.x, from.y, from.z, way.x, way.y, way.z, 60);
      const floor = firstFloor(from, way, Math.min(far, 12));
      const got = tapped(from, way, far, true, under, heightAt);
      let to = floor?.at;
      if (!floor) {
        // A wall or a table stands in the way: the floor at its foot.
        if (far > 12) continue;
        const [fx, fz] = [from.x + way.x * far, from.z + way.z * far];
        const foot = [0, 1.2, 2.4, 3.6].map((lower) => floors.floorAt(fx, fz, from.y + way.y * far - lower)).find((f) => f !== null);
        if (foot == null) continue;
        to = { x: fx, y: foot, z: fz };
      }
      const ground = heightAt(x, z);
      count[!floor ? "wall" : floor.piece.slope ? "stairs" : y - floor.at.y > 1.5 ? "lower" : y > ground + 2 ? "upstairs" : y < ground - 1 ? "basement" : "level"]++;
      if (!got?.room || Math.hypot(got.x - to!.x, got.z - to!.z) > 0.6 || Math.abs(got.y - to!.y) > 0.2) {
        wrong.push(`${piece.place} ${x.toFixed(1)}, ${y.toFixed(2)}, ${z.toFixed(1)}, turn ${turn}, down ${down}, back ${back}: ${[got?.x, got?.y, got?.z].map((v) => v?.toFixed(2))} for ${[to!.x, to!.y, to!.z].map((v) => v.toFixed(2))}, ${!floor ? "wall" : floor.piece.kind}`);
      }
    }
  }
  console.log(JSON.stringify(count), wrong.length);
  for (const [where, least] of [["upstairs", 500], ["basement", 300], ["stairs", 1000], ["wall", 1000], ["lower", 20]] as const) expect(count[where], where).toBeGreaterThan(least);
  expect(wrong).toEqual([]);
}, 60_000);

test("a tap outside leads to the ground, also over a tunnel, and through a door to the floor behind it", async () => {
  const { obstacles, footing, heightAt } = await site(0);
  const under = underOf(footing);
  const look = (from: At, to: At): At => {
    const long = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    return { x: (to.x - from.x) / long, y: (to.y - from.y) / long, z: (to.z - from.z) / long };
  };
  const roofs = new Roofs(buildings);
  const wrong: string[] = [];
  const count = { open: 0, tunnel: 0, in: 0, out: 0 };
  // On the lawns and squares, and above the tunnels.
  const spots: (readonly [x: number, z: number, side: number])[] = middles.filter(({ x, y, z }) => heightAt(x, z) > y + 2).flatMap(({ x, z }) => [[x - 5, z, 1], [x + 5, z, -1]] as const);
  for (let x = -300; x < 300; x += 20) for (let z = -300; z < 300; z += 20) spots.push([x, z, 1]);
  for (const [x, z, side] of spots) {
    obstacles.finish(x, z);
    obstacles.indoors = false;
    const from = { x, y: heightAt(x, z) + EYE, z }, to = { x: x + 5 * side, y: heightAt(x + 5 * side, z), z };
    if (roofs.at(x, z) || roofs.at(to.x, z) || floors.floorAt(x, z, from.y - EYE) !== null || floors.floorAt(to.x, z, to.y) !== null) continue;
    const way = look(from, to), long = Math.hypot(to.x - x, to.y - from.y);
    const far = obstacles.clearance(x, from.y, z, way.x, way.y, way.z, 60);
    if (far < long - 0.4) continue;
    count[[2.5, 3.5, 4.5, 5.5].some((down) => floors.floorAt(to.x, z, to.y - down) !== null) ? "tunnel" : "open"]++;
    const got = tapped(from, way, far, false, under, heightAt);
    if (!got || got.room || got.y !== heightAt(got.x, got.z) || Math.hypot(got.x - to.x, got.z - z) > 0.6) wrong.push(`ground ${x}, ${z}: ${JSON.stringify(got)}`);
  }
  for (const { place, x, y, z, ax, az } of plan.doors) {
    const spot = (out: number, high: number): At => ({ x: x + ax * out, y: y + high, z: z + az * out });
    for (const inwards of [true, false]) {
      const [from, to] = inwards ? [spot(3, EYE), spot(-1.5, 0)] : [spot(-2.5, EYE), spot(3, 0)];
      if (inwards) to.y = floors.floorAt(to.x, to.z, y) ?? NaN;
      else to.y = heightAt(to.x, to.z);
      if (!(Math.abs(to.y - y) < 0.3) || (inwards ? floors.floorAt(from.x, from.z, y) !== null : floors.floorAt(from.x, from.z, y) === null || floors.floorAt(to.x, to.z, y) !== null)) continue;
      obstacles.finish(from.x, from.z);
      obstacles.indoors = !inwards;
      const way = look(from, to);
      const far = obstacles.clearance(from.x, from.y, from.z, way.x, way.y, way.z, 60);
      if (far < Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) - 0.4) continue;
      count[inwards ? "in" : "out"]++;
      // A ramp behind the door goes down from a floor that the look may meet first.
      if (inwards) Object.assign(to, firstFloor(from, way, far)?.at);
      // Behind the sunken door of PF the ground of the map lies a storey higher. There a tap leads to the door itself.
      if (inwards && heightAt(x, z) > y + 2) Object.assign(to, spot(0, 0));
      const got = tapped(from, way, far, !inwards, under, heightAt);
      if (!got || (got.room !== inwards && heightAt(x, z) < y + 2) || Math.hypot(got.x - to.x, got.z - to.z) > 0.6 || Math.abs(got.y - to.y) > 0.2) wrong.push(`${place} ${x.toFixed(1)}, ${z.toFixed(1)} ${inwards ? "in" : "out"}: ${JSON.stringify(got)} for ${JSON.stringify(to)}`);
    }
  }
  console.log(JSON.stringify(count), wrong.length);
  expect(count.tunnel).toBeGreaterThan(5);
  expect(Math.min(count.open, count.in, count.out)).toBeGreaterThan(60);
  expect(wrong).toEqual([]);
}, 60_000);

test("a straight way leads up and down stairs, but not over the edge of a gallery", () => {
  const land = { floorAt: floors.floorAt, heightAt: () => -50 };
  let [stairs, edges] = [0, 0];
  for (const { slope, kind } of plan.pieces) {
    if (kind !== "stairs" || !slope) continue;
    const [ax, az, ay, bx, bz, by] = slope;
    const [low, high] = [{ x: ax, y: ay, z: az }, { x: bx, y: by, z: bz }];
    if ([low, high].some(({ x, y, z }) => Math.abs((floors.floorAt(x, z, y) ?? Infinity) - y) > 0.3)) continue;
    stairs++;
    expect(leads(low, high, land)).toBe(true);
    expect(leads(high, low, land)).toBe(true);
    // The floor below the upper end is another one.
    if (by - ay > 1.5 && ++edges) expect(leads(high, { x: ax, y: by, z: az }, land)).toBe(false);
  }
  expect(Math.min(stairs, edges)).toBeGreaterThan(20);
});

test("the whole ring shows on stairs: it lies along the flight, just above the treads", () => {
  const wrong: string[] = [];
  let [flights, places, highest] = [0, 0, 0];
  for (const { place, slope, kind } of plan.pieces) {
    if (kind !== "stairs" || !slope) continue;
    const [ax, az, ay, bx, bz, by] = slope;
    // The treads are drawn half a riser above and below the slope, see `steps` in interiors/shell.ts.
    const tread = Math.abs(by - ay) / Math.max(1, Math.round(Math.abs(by - ay) / 0.165)) / 2;
    flights++;
    for (let t = 0; t <= 1; t += 0.1) {
      const [x, z] = [ax + (bx - ax) * t, az + (bz - az) * t], y = floors.floorAt(x, z, ay + (by - ay) * t);
      if (y === null || Math.abs(y - ay - (by - ay) * t) > 0.05) continue;
      places++;
      const { east, south, up } = lying({ x, y, z, room: true }, { floorAt: floors.floorAt, heightAt: () => -50 });
      highest = Math.max(highest, up);
      for (let k = 0; k < 32; k++) for (const r of [RING, RING - 0.08]) {
        const [dx, dz] = [Math.sin((k * Math.PI) / 16) * r, Math.cos((k * Math.PI) / 16) * r];
        const floor = floors.floorAt(x + dx, z + dz, y);
        // Beside the flight there may be a wall, or the edge of a gallery.
        if (floor === null || Math.abs(floor - y) > RING) continue;
        const over = y + up + east * dx + south * dz - floor;
        if (over < tread || over > 0.45) wrong.push(`${place} ${x.toFixed(1)}, ${y.toFixed(2)}, ${z.toFixed(1)}: ${over.toFixed(2)} m above the floor, treads ${tread.toFixed(2)}`);
      }
    }
  }
  console.log(`${flights} flights, ${places} places, at most ${highest.toFixed(2)} m up`);
  expect(places).toBeGreaterThan(500);
  expect(wrong).toEqual([]);
});
