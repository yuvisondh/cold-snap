import { existsSync } from "node:fs";
import { InstancedMesh, Matrix4, Ray, Vector3 } from "three/webgpu";
import { expect, test } from "vitest";
import { floors, heightAt, plan, site } from "../player/site.testkit";
import { paths, places, terrain } from "../player/walkers.testkit";
import { SHADE, whole } from "./build";
import { LEAF, stand } from "./doors";
import { Lines } from "./lines";
import { MODELS, modelsAround, type Face } from "./models.testkit";
import { doorsteps } from "./outside";
import { Edge, heightOf, type Door } from "./plan";
import { CELL, cellOf, Shell } from "./shell";
import type { Sheet } from "./sheet";

/** The corridor under the walk of Professional Faculties: the ground that the map gives there is the walk above it. */
const UNDERGROUND = [92.87, 73.46] as const;

const say = (d: Door) => `${d.place} ${d.x}, ${d.z}`;
const seen = (d: Door, x: number, y: number, z: number) => new Vector3((x - d.x) * d.az - (z - d.z) * d.ax, y - d.y, (x - d.x) * d.ax + (z - d.z) * d.az);

const frames = Array.from({ length: 60 }, () => [0, 0, 1, 1] as const);
const shell = new Shell(plan, floors, { ground: terrain.heightAt.bind(terrain), names: new Map(places.map((p) => [p.id, p.name])), simple: false, slush: () => 0, lines: new Lines(paths) });
shell.sheet = { posters: frames, menus: frames, vending: frames, screens: frames, arrows: { left: frames[0], up: frames[0], right: frames[0] }, exit: frames[0], frog: frames[0], mural: frames[0], name: () => ({ frame: frames[0], wide: 8 }) } as unknown as Sheet;
const made = new Map<string, { what: string; points: [number, number, number][]; index: ArrayLike<number> }[]>();
/** Everything that is drawn indoors within a square of a door, as that door sees it. */
function rooms(d: Door): Face[] {
  const faces: Face[] = [];
  for (const dx of [-CELL, 0, CELL]) for (const dz of [-CELL, 0, CELL]) for (const kind of ["shell", "details"] as const) {
    const name = cellOf(d.x + dx, d.z + dz);
    if (!shell.has(name)) continue;
    let parts = made.get(kind + name);
    if (!parts) made.set(kind + name, (parts = [...whole(shell.make(kind, name))].filter(([family]) => family !== SHADE).map(([family, { position: p, index }]) => ({
      what: `${kind === "shell" ? "room" : "thing"}: ${family}`, index, points: Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!]),
    }))));
    for (const { what, points, index } of parts) for (let t = 0; t < index.length; t += 3) {
      const corners = [0, 1, 2].map((k) => points[index[t + k]!]!);
      if (corners.every(([x, , z]) => Math.hypot(x - d.x, z - d.z) > 6)) continue;
      faces.push({ what, at: corners.map(([x, y, z]) => seen(d, x, y, z)) as Face["at"] });
    }
  }
  return faces;
}

const BOX = [[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]];
/** Steps, rails, posts, benches and all other things of the streets, as boxes. */
function streetThings(d: Door, meshes: InstancedMesh[]): Face[] {
  const matrix = new Matrix4();
  const faces: Face[] = [];
  for (const mesh of meshes) for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    if (Math.hypot(matrix.elements[12] - d.x, matrix.elements[14] - d.z) > 12) continue;
    const corners = Array.from({ length: 8 }, (_, c) => new Vector3((c & 1) - 0.5, ((c >> 1) & 1) - 0.5, (c >> 2) - 0.5).applyMatrix4(matrix));
    for (const face of BOX) faces.push({ what: "thing of the street", at: face.map((k) => seen(d, corners[k]!.x, corners[k]!.y, corners[k]!.z)) as Face["at"] });
  }
  return faces;
}

/** Whether a triangle meets a box around the origin with these half sizes, by separating axes. */
function meets(q: Vector3[], half: Vector3): boolean {
  const apart = (axis: Vector3) => {
    const s = q.map((p) => p.dot(axis));
    const r = half.x * Math.abs(axis.x) + half.y * Math.abs(axis.y) + half.z * Math.abs(axis.z);
    return Math.min(...s) > r || Math.max(...s) < -r;
  };
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
  if (axes.some(apart)) return false;
  const edges = q.map((p, i) => q[(i + 1) % 3]!.clone().sub(p));
  return ![edges[0]!.clone().cross(edges[1]!), ...edges.flatMap((e) => axes.map((a) => a.clone().cross(e)))].some(apart);
}

/** What the leaves of a door cut on their way from 5 to 90 degrees. 4 mm are left on all sides. */
function cuts(d: Door, faces: Face[], depth: number): string[] {
  const { wide, high, thick, foot } = LEAF;
  const inwards = d.inwards ?? false;
  const half = new Vector3(wide / 2 - 0.004, high / 2 - 0.004, thick / 2 - 0.004);
  const found = new Set<string>();
  const near = faces.filter(({ at }) => Math.min(...at.map((p) => Math.abs(p.x))) < 9 && Math.min(...at.map((p) => p.x)) < 1.3 && Math.max(...at.map((p) => p.x)) > -1.3 && Math.min(...at.map((p) => p.z)) < 1.4 - depth && Math.max(...at.map((p) => p.z)) > -1.4 - depth);
  for (const side of [-1, 1] as const) for (let k = 1; k <= 18; k++) {
    const { pin, along, through } = stand(side, (k * Math.PI) / 36, inwards, depth);
    const middle = [pin[0] + (along[0] * wide) / 2 + (through[0] * thick * (inwards ? 1 : -1)) / 2, pin[1] + (along[1] * wide) / 2 + (through[1] * thick * (inwards ? 1 : -1)) / 2] as const;
    for (const { what, at } of near) {
      const q = at.map((p) => {
        const [u, o] = [p.x - middle[0], p.z - middle[1]];
        return new Vector3(u * along[0] + o * along[1], p.y - foot - high / 2, u * through[0] + o * through[1]);
      });
      if (meets(q, half)) found.add(`${what} on the ${side < 0 ? "left" : "right"} at ${k * 5} degrees`);
    }
  }
  return [...found];
}

test("no leaf cuts a wall of ours, a step, a rail, a post, the ground or the snow on its way", { timeout: 120000 }, async () => {
  const { obstacles, footing } = await site(0.2);
  const things = obstacles["source"].solids.filter((mesh) => mesh instanceof InstancedMesh).slice(0, 2);
  const wrong: string[] = [];
  for (const d of plan.doors) {
    const found = cuts(d, [...rooms(d), ...streetThings(d, things)], 0);
    if (!d.inwards && Math.hypot(d.x - UNDERGROUND[0], d.z - UNDERGROUND[1]) > 0.2) {
      let [ground, snow] = [-1, -1];
      for (const side of [-1, 1] as const) for (let k = 1; k <= 18; k++) for (let a = 0.1; a <= LEAF.wide; a += 0.1) {
        const { pin, along } = stand(side, (k * Math.PI) / 36, false, 0);
        const [u, o] = [pin[0] + along[0] * a, pin[1] + along[1] * a];
        const [x, z] = [d.x + d.az * u + d.ax * o, d.z - d.ax * u + d.az * o];
        ground = Math.max(ground, heightAt(x, z) - d.y);
        // `footing` has the ploughed heaps in its ground.
        snow = Math.max(snow, heightAt(x, z) + footing.snowAt(x, z) - d.y, footing.heightAt(x, z) - d.y);
      }
      if (ground > LEAF.foot) found.push(`ground, ${ground.toFixed(3)} m above the sill`);
      else if (snow > LEAF.foot) found.push(`snow, ${snow.toFixed(3)} m above the sill`);
    }
    if (found.length) wrong.push(`${say(d)}: ${found.slice(0, 4).join("; ")}`);
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});

test.runIf(existsSync(MODELS))("no leaf cuts its building on its way", { timeout: 120000 }, async () => {
  const wrong: string[] = [];
  for (const [d, { faces, depth }] of await modelsAround(plan.doors)) {
    const found = cuts(d, faces, depth);
    if (found.length) wrong.push(`${say(d)}: ${found.slice(0, 4).join("; ")}`);
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});

test("no wall stands in the way through a door, to its full width", () => {
  const wrong: string[] = [];
  for (const d of plan.doors) for (const [i, x1, z1, x2, z2, kind] of plan.walls) {
    if (kind === Edge.Step || kind === Edge.Header || Math.hypot(x1 - d.x, z1 - d.z) > 60) continue;
    const [a, b] = [seen(d, x1, 0, z1), seen(d, x2, 0, z2)];
    for (let t = 0; t <= 1; t += 0.02 / Math.max(a.distanceTo(b), 0.02)) {
      const p = a.clone().lerp(b, t);
      if (Math.abs(p.x) > 1.1 || p.z < -1 || p.z > 0.5 || Math.abs(heightOf(plan.pieces[i]!, x1 + (x2 - x1) * t, z1 + (z2 - z1) * t) - d.y) > 1) continue;
      wrong.push(`${say(d)}: ${p.x.toFixed(2)} m beside the middle, ${(-p.z).toFixed(2)} m behind the front`);
      break;
    }
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});

test("nothing of the rooms hangs over a doorstep", { timeout: 120000 }, () => {
  const wrong: string[] = [];
  for (const d of plan.doors) {
    const over = rooms(d).filter(({ at: [a, b, c] }) => b.clone().sub(a).cross(c.clone().sub(a)).length() > 1e-4).filter(({ at }) => {
      const [u, y, o] = (["x", "y", "z"] as const).map((k) => at.reduce((sum, p) => sum + p[k] / 3, 0)) as [number, number, number];
      return Math.abs(u) < 1.25 && o > 0.16 && o < 0.7 && y > 0.05 && y < 3.6;
    });
    if (over.length) wrong.push(`${say(d)}: ${[...new Set(over.map((f) => f.what))].join(", ")}`);
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});

/** How far out the building stands at a place beside or above a door, or -Infinity. */
function front(building: Face[], u: number, y: number): number {
  let best = -Infinity;
  for (const { at: [a, b, c] } of building) {
    const side = (p: Vector3, q: Vector3) => (q.x - p.x) * (y - p.y) - (q.y - p.y) * (u - p.x);
    const [i, j, k] = [side(b, c), side(c, a), side(a, b)];
    const all = i + j + k;
    if (Math.abs(all) < 1e-9 || i / all < 0 || j / all < 0 || k / all < 0) continue;
    const o = (i * a.z + j * b.z + k * c.z) / all;
    if (o < 1.5) best = Math.max(best, o);
  }
  return best;
}

// Where the glass above a door stands further in than its frame, the ends of the room show there. The glass of the front hides the rest.
/** Eyes of people on the way to a door and beside it. A corridor of the house next door may run past them behind its own wall. */
const WATCHERS = [1.5, 3, 6].flatMap((o) => [-1.5, 0, 1.5].map((u) => new Vector3(u, 1.7, o)));
/** Whether a wall of the buildings stands between a point and an eye. */
function hidden(building: Face[], p: Vector3, eye: Vector3): boolean {
  const ray = new Ray(p, eye.clone().sub(p).normalize());
  const hit = new Vector3();
  return building.some(({ at }) => ray.intersectTriangle(...at, false, hit) !== null && hit.distanceTo(p) > 0.005 && hit.distanceTo(p) < eye.distanceTo(p));
}

test.runIf(existsSync(MODELS))("nothing of the rooms stands before the front of a building, beside or above a door", { timeout: 120000 }, async () => {
  const wrong: string[] = [];
  for (const [d, { faces }] of await modelsAround(plan.doors)) {
    const building = faces.filter(({ at }) => at.some((p) => p.z > -1.2));
    let [most, where] = [0, ""];
    for (const { what, at } of rooms(d)) {
      // Faces that look into the room are not drawn from outside.
      const n = at[1].clone().sub(at[0]).cross(at[2].clone().sub(at[0])).normalize();
      if (n.z < -0.99) continue;
      for (const p of at) {
        if (p.z < -0.35 || p.z > 1.5 || p.y < 0.08 || p.y > 3.3 || Math.abs(p.x) > 3 || (Math.abs(p.x) < 1.3 && p.y < 2.52)) continue;
        const wall = front(building, p.x, p.y);
        // Beside a door the front can end, and a corridor of ours goes on in another building.
        const past = wall < -1.2 ? 0 : p.z - Math.max(wall, -(d.back ?? 0.15));
        if (past > most && past > 0.03 && WATCHERS.some((eye) => !hidden(building, p, eye))) [most, where] = [past, `${what} at ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`];
      }
    }
    if (most > 0.03) wrong.push(`${say(d)}: ${most.toFixed(3)} m, ${where}`);
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});

/** The steps before all doors as flat triangles. */
const steps = doorsteps(plan.doors, shell.doorsteps()).geometry;
const treads = (() => {
  const [at, index] = [steps.getAttribute("position"), steps.getIndex()!];
  return Array.from({ length: index.count / 3 }, (_, t) => [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(at, index.getX(t * 3 + k))));
})();
const tread = (d: Door) => treads.filter(([p]) => Math.hypot(p!.x - d.x, p!.z - d.z) < 3).map((corners) => corners.map((p) => seen(d, p.x, p.y, p.z)) as Face["at"]);

test("every door has a step that fills the hole of the building model and ends at the frame", () => {
  const wrong: string[] = [];
  for (const d of plan.doors) {
    const flat = tread(d).filter((at) => at.every((p) => Math.abs(p.y) < 0.005));
    const wide = Math.max(...tread(d).filter((at) => at.every((p) => p.y < 0.02)).flat().map((p) => Math.abs(p.x)));
    const area = flat.reduce((sum, [a, b, c]) => sum + Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2, 0);
    if (Math.abs(wide - 1.21) > 0.01) wrong.push(`${say(d)}: ${wide.toFixed(2)} m to the side`);
    if (area < 2 * 1.17 * 0.3) wrong.push(`${say(d)}: only ${area.toFixed(2)} square metres`);
    if (flat.some(([a, b, c]) => b.clone().sub(a).cross(c.clone().sub(a)).y < 0)) wrong.push(`${say(d)}: seen from below`);
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});

test("a doorstep has a front and two sides that reach the ground", () => {
  const wrong: string[] = [];
  const [ray, hit] = [new Ray(), new Vector3()];
  for (const d of plan.doors) {
    const step = tread(d);
    const front = Math.max(...step.filter((at) => at.every((p) => Math.abs(p.y) < 0.005)).flat().map((p) => p.z));
    // Looking at the step from in front and from both sides, just above the ground that lies there.
    const looks = [...[-1.1, -0.6, 0, 0.6, 1.1].map((u) => [u, front, 0, -1] as const), ...[-1, 1].flatMap((side) => [0.3, 0.6].map((o) => [side * 1.21, Math.min(o, front - 0.05), -side, 0] as const))];
    for (const [u, o, du, dz] of looks) {
      const below = Math.hypot(d.x - UNDERGROUND[0], d.z - UNDERGROUND[1]) < 0.2 ? -0.16 : heightAt(d.x + d.az * u + d.ax * o, d.z - d.ax * u + d.az * o) - d.y;
      if (below > -0.02) continue;
      const open = [-0.012, below + 0.004].filter((y) => {
        ray.set(new Vector3(u - du * 0.3, y, o - dz * 0.3), new Vector3(du, 0, dz));
        return !step.some(([a, b, c]) => ray.intersectTriangle(a, b, c, true, hit) && hit.distanceTo(ray.origin) < 0.31);
      });
      if (open.length) { wrong.push(`${say(d)}: open under the step at ${u.toFixed(1)}, ${o.toFixed(2)}, the ground ${(-below * 100).toFixed(0)} cm below`); break; }
    }
  }
  if (wrong.length) console.log(wrong.length, wrong.slice(0, 12).join("\n"));
  expect(wrong).toEqual([]);
});

test("nobody looks into the pier whose foot was cut away beside a door", () => {
  const d = plan.doors.find((o) => o.place === "ST" && Math.hypot(o.x - 163.282, o.z + 152.453) < 0.1)!;
  const step = tread(d);
  const [ray, hit] = [new Ray(), new Vector3()];
  // It hangs 8 cm above the step, 1.21 m to the right of the middle, from the frame to 0.62 m before it.
  for (const eye of [[0.2, 1, 2.3], [0.75, 0.7, 1.5], [-0.6, 1.6, 1.2], [0, 0.3, 1]] as const) for (const o of [0.05, 0.3, 0.55]) for (const y of [0.01, 0.07]) {
    const slot = new Vector3(1.21, y, o);
    ray.origin.fromArray(eye);
    ray.direction.subVectors(slot, ray.origin).normalize();
    const far = step.some(([a, b, c]) => ray.intersectTriangle(a, b, c, true, hit) && hit.distanceTo(slot) < 0.02);
    expect(far, `from ${eye.join(", ")} under the pier at ${o}, ${y} up`).toBe(true);
  }
});

test("daylight, lamps, rain and snow reach a doorstep, and the light of the room does not", { timeout: 120000 }, () => {
  // `sheet` leads to the light of rooms. The first byte of `color` says how much sky and weather comes, 0.2 of 1 indoors.
  expect(steps.hasAttribute("sheet")).toBe(false);
  expect(Math.min(...Array.from({ length: steps.getAttribute("color").count }, (_, i) => steps.getAttribute("color").getX(i)))).toBeGreaterThan(0.8);
  const wrong: string[] = [];
  for (const d of plan.doors) {
    const floor = rooms(d).filter(({ at }) => at.every((p) => Math.abs(p.y) < 0.02) && Math.abs(at.reduce((sum, p) => sum + p.x / 3, 0)) < 1.1 && at.some((p) => p.z > 0.06 && p.z < 0.7 && Math.abs(p.x) < 1.1));
    if (floor.length) wrong.push(`${say(d)}: ${[...new Set(floor.map((f) => f.what))].join(", ")} in the light of the room`);
  }
  if (wrong.length) console.log(wrong.join("\n"));
  expect(wrong).toEqual([]);
});
