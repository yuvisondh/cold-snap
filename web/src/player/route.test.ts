import { BoxGeometry, Mesh, PerspectiveCamera, Vector3 } from "three/webgpu";
import { describe, expect, test, vi } from "vitest";
import type { Point, Route } from "../contracts";
import { PersonCamera } from "./camera";
import { underOf } from "./footing";
import { Flight, alongRoute, aroundPlace } from "./flight";
import { Follow, routeProgress } from "./route";
import { buildings, campus, nav, places, roofs, terrain } from "./walkers.testkit";
import { seeded } from "../world/random";

// These walk the whole campus, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 120000 });

const at = (x: number, z: number): Point => ({ x, y: 0, z });
const route: Route = {
  metres: 200, seconds: 150, indoorShare: 0.5,
  steps: [
    { kind: "outdoor", text: "Walk east", metres: 100, seconds: 70, points: [at(0, 0), at(60, 0), at(100, 0)] },
    { kind: "indoor", text: "Go through Science B", metres: 60, seconds: 45, points: [at(100, 0), at(100, 60)] },
    { kind: "outdoor", text: "Turn back west", metres: 40, seconds: 35, points: [at(100, 60), at(60, 60)] },
  ],
};

describe("routeProgress", () => {
  test("tells how far along someone is and what comes next", () => {
    const p = routeProgress(structuredClone(route), 80, 3);
    expect(p).toMatchObject({ along: 80, left: 120, step: 0, off: 3, offRoute: false, arrived: false });
    expect(p.next).toEqual({ text: "Go through Science B", metres: 20 });
    expect(p.secondsLeft).toBeCloseTo(14 + 45 + 35);
  });

  test("has no next instruction on the last step and knows the end", () => {
    const mine = structuredClone(route);
    expect(routeProgress(mine, 80, 60)).toMatchObject({ step: 2, next: null, arrived: false });
    expect(routeProgress(mine, 61, 60)).toMatchObject({ arrived: true });
  });

  test("notices when someone leaves the route, and finds them again further on", () => {
    const mine = structuredClone(route);
    expect(routeProgress(mine, 50, 30)).toMatchObject({ offRoute: true });
    expect(routeProgress(mine, 100, 30)).toMatchObject({ step: 1, along: 130, offRoute: false });
  });

  test("does not jump ahead where a route crosses itself", () => {
    const loop: Route = { ...route, steps: [{ kind: "outdoor", text: "", metres: 260, seconds: 1, points: [at(0, 0), at(100, 0), at(100, 40), at(50, 40), at(50, -40)] }] };
    for (let x = 0; x <= 50; x += 5) expect(routeProgress(loop, x, 0.1).along).toBeCloseTo(x);
    expect(routeProgress(loop, 52, 0.1).along).toBeCloseTo(52);
  });

  test("keeps somebody on a bridge apart from the path below it, where the route comes by later", () => {
    const [up, down] = [{ kind: "outdoor", text: "Cross the bridge", metres: 30, seconds: 20, points: [{ ...at(0, 0), y: 10 }, { ...at(30, 0), y: 10 }] }, { kind: "stairs", text: "Take the stairs down", metres: 10, seconds: 20, points: [{ ...at(30, 0), y: 10 }, { ...at(30, 10), y: 4 }] }] as const;
    const back = { kind: "outdoor", text: "Walk back under it", metres: 40, seconds: 30, points: [{ ...at(30, 10), y: 4 }, { ...at(20, 1), y: 4 }, { ...at(0, 1), y: 4 }] } as const;
    const under = { ...route, steps: [up, down, back] } as unknown as Route;
    expect(routeProgress(under, 15, 0.9, 10)).toMatchObject({ step: 0, along: 15 });
    expect(routeProgress(under, 15, 0.2, 4)).toMatchObject({ step: 2 });
    // Ground that is rougher than the line between two points is still the way.
    expect(routeProgress(structuredClone(route), 50, 3, 3.5)).toMatchObject({ step: 0, along: 50, off: 3 });
  });
});

test("flights never enter a building or the ground, and move gently", () => {
  const plans = places.map((p) => aroundPlace(p, { roofs, buildings, heightAt }, { x: 0, z: 0 }));
  for (const [from, to] of [["ST", "ICT"], ["KNB", "TFDL"], ["AB", "MS"], ["STATION", "OO"], ["MF", "EDT"]] as const) {
    plans.push(alongRoute(nav.route(from, to, { preferIndoor: false, stepFree: false }, heightAt)!, { roofs, buildings, heightAt }));
  }
  for (const { eye, seconds } of plans) {
    for (const p of eye) expect(p.y).toBeGreaterThan(Math.max(terrain.heightAt(p.x, p.z) + 8, (roofs.at(p.x, p.z)?.top ?? -Infinity) + 5));
    const length = eye.slice(1).reduce((sum, p, i) => sum + p.distanceTo(eye[i]!), 0);
    expect(length / seconds).toBeLessThan(75);
  }
});

test("a flight starts at the camera, turns smoothly and ends", () => {
  const camera = new PerspectiveCamera();
  camera.position.set(40, 6, -20);
  const flight = new Flight(places.find((p) => p.id === "TFDL")!, { roofs, buildings, heightAt }, camera, false);
  let turned = 0;
  let moved = 0;
  let frames = 0;
  for (let go = true; go && frames < 3000; frames++) {
    const position = camera.position.clone();
    const direction = camera.quaternion.clone();
    go = flight.update(1 / 60, camera);
    moved = Math.max(moved, camera.position.distanceTo(position) * 60);
    if (frames) turned = Math.max(turned, (camera.quaternion.angleTo(direction) * 180 * 60) / Math.PI);
  }
  expect(frames).toBeLessThan(60 * 16);
  expect(moved).toBeLessThan(140);
  expect(turned).toBeLessThan(130);
});

test("the camera stays out of walls and the ground wherever a person stands", async () => {
  const { walker, obstacles, footing } = await campus();
  const view = new PersonCamera(new PerspectiveCamera(), () => obstacles, underOf(footing));
  const camera = view["camera"];
  let close = 0;
  let tried = 0;
  for (let i = 0; i < nav.nodes.length; i += 9) {
    const { x, z } = nav.nodes[i]!;
    if (Math.abs(x) > 480 || Math.abs(z) > 480) continue;
    walker.place(x, z, (i * 47) % 360);
    view.snap(walker);
    for (let k = 0; k < 40; k++) view.update(1 / 60, walker, { turn: 0.02, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
    const { x: cx, y: cy, z: cz } = camera.position;
    expect(cy).toBeGreaterThan(terrain.heightAt(cx, cz) + 0.1);
    // Straight from the head to the camera, nothing solid in between.
    const [dx, dy, dz] = [cx - walker.x, cy - walker.y - 1.5, cz - walker.z];
    const length = Math.hypot(dx, dy, dz);
    expect(obstacles.clearance(walker.x, walker.y + 1.5, walker.z, dx / length, dy / length, dz / length, length)).toBeGreaterThan(length - 0.45);
    tried++;
    if (length < 1) close++;
  }
  expect(tried).toBeGreaterThan(150);
  expect(close / tried).toBeLessThan(0.05);
});

test("the camera follows through a door in both directions and always sees the person", async () => {
  const { walker, obstacles, footing } = await campus();
  const camera = new PerspectiveCamera();
  const view = new PersonCamera(camera, () => obstacles, underOf(footing));
  // The south door of MacEwan Student Centre.
  const door = nav.entrances("MSC").find((d) => d.facing === 152)!;
  const out = [Math.sin((door.facing * Math.PI) / 180), -Math.cos((door.facing * Math.PI) / 180)] as const;
  for (const [start, heading] of [[6, door.facing + 180], [-4, door.facing]] as const) {
    walker.place(door.wall[0] + out[0] * start, door.wall[1] + out[1] * start, heading);
    view.snap(walker);
    const was = walker.indoors;
    let hidden = 0;
    for (let i = 0; i < 60 * 4; i++) {
      walker.step({ angle: Math.round(((heading % 360) / 360) * 256) & 255, push: 15, pace: 1, jump: false }, { speed: 1, sprint: true });
      view.update(1 / 60, walker, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
      if (!view.seesPerson) hidden++;
    }
    expect(walker.indoors).toBe(!was);
    expect(hidden).toBe(0);
  }
});

test.each([0, -0.004])("a frame of %s seconds leaves the camera where it was", async (odd) => {
  const { walker, obstacles, footing } = await campus({ bare: true, heightAt: () => 0 });
  const camera = new PerspectiveCamera(54, 16 / 9, 0.1, 100);
  const view = new PersonCamera(camera, () => obstacles, underOf(footing));
  const frame = (dt: number, turn = 0) => {
    view.update(dt, walker, { turn, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
    return camera.position.toArray();
  };
  walker.place(0, 0, 0);
  view.snap(walker);
  const settled = frame(1 / 60);
  view.snap(walker);
  // The very first frame, and one in the middle of a turn.
  frame(odd);
  const after = frame(1 / 60);
  after.forEach((v, i) => expect(v).toBeCloseTo(settled[i]!, 2));
  frame(odd, 0.3);
  for (let i = 0; i < 30; i++) expect(frame(1 / 60).every(Number.isFinite)).toBe(true);
  expect(view.seesPerson).toBe(true);
});

test.each([1 / 30, 1 / 60])("the camera never jumps, however the ground behind it changes, at %s s a frame", async (dt) => {
  const { walker, obstacles } = await campus({ bare: true, heightAt: () => 0 });
  const camera = new PerspectiveCamera(54, 16 / 9, 0.1, 100);
  const random = seeded(7);
  let top = 0;
  const view = new PersonCamera(camera, () => obstacles, () => ({ top, room: false }));
  walker.place(0, 0, 0);
  const person = { x: walker.x, y: walker.y, z: walker.z, heading: 0, speed: 5.8, stride: 0, leanSide: 0 };
  view.snap(person);
  /** From the person to the camera, to the right, up and back as the view sees it. */
  const place = () => {
    const [x, z, cos, sin] = [camera.position.x - person.x, camera.position.z - person.z, Math.cos(view.yaw), Math.sin(view.yaw)];
    return new Vector3(x * cos + z * sin, camera.position.y - person.y, z * cos - x * sin);
  };
  let last: Vector3 | null = null;
  let most = 0;
  for (let i = 0; i < 4000; i++) {
    // Hills that come and go, some long enough for the camera to arrive, and turns of the mouse on top.
    if (random() < 0.15) top = random() * 3 - 0.6;
    person.z -= person.speed * dt;
    view.update(dt, person, { turn: random() < 0.2 ? random() - 0.5 : 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
    const now = place();
    if (last) most = Math.max(most, now.distanceTo(last));
    last = now;
  }
  expect(most).toBeLessThan(15.5 * dt);
  // Once the view is free, the camera is back in its place soon.
  top = 0;
  for (let t = 0; t < 1.2; t += dt) view.update(dt, person, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
  expect(place().length()).toBeGreaterThan(3.4);
});

test("with a wall right behind the person the camera rises and looks down at them", async () => {
  const wall = new Mesh(new BoxGeometry(12, 6, 0.4));
  wall.position.set(0, 3, 0.7);
  const { walker, obstacles, footing } = await campus({ bare: true, heightAt: () => 0, solids: [wall] });
  const camera = new PerspectiveCamera(54, 16 / 9, 0.1, 100);
  const view = new PersonCamera(camera, () => obstacles, underOf(footing));
  walker.place(0, 0, 0);
  view.snap(walker);
  for (let i = 0; i < 60; i++) {
    view.update(1 / 60, walker, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: false, calm: false, guided: false });
    expect(view.seesPerson).toBe(true);
  }
  expect(camera.position.z).toBeLessThan(0.5);
  expect(camera.position.y).toBeGreaterThan(2.3);
  // Their head and shoulders are in the picture.
  camera.updateMatrixWorld();
  for (const y of [1.3, 1.7]) {
    const seen = new Vector3(0, y, 0).project(camera);
    expect(Math.abs(seen.x)).toBeLessThan(1);
    expect(Math.abs(seen.y)).toBeLessThan(1);
  }
});

test("with less motion the view does not sway, roll or fly", async () => {
  const { walker, obstacles, footing } = await campus({ bare: true, heightAt: () => 0 });
  const camera = new PerspectiveCamera();
  const view = new PersonCamera(camera, () => obstacles, underOf(footing));
  walker.place(0, 0, 90);
  view.snap(walker);
  const heights = new Set<string>();
  const lenses = new Set<number>();
  for (let i = 0; i < 240; i++) {
    walker.step({ angle: 64, push: 15, pace: 2, jump: false }, { speed: 1, sprint: true });
    view.update(1 / 60, walker, { turn: 0, tilt: 0, zoom: 1 }, { firstPerson: true, calm: true, guided: false });
    if (i > 5) heights.add(camera.position.y.toFixed(3)), lenses.add(camera.fov);
    expect(camera.rotation.z).toBeCloseTo(0);
  }
  expect(walker.speed).toBeGreaterThan(5);
  expect(heights.size).toBe(1);
  expect(lenses.size).toBe(1);

  const flight = new Flight(places.find((p) => p.id === "TFDL")!, { roofs, buildings, heightAt }, camera, true);
  flight.update(1 / 60, camera);
  const still = camera.position.clone();
  for (let i = 0; i < 60; i++) flight.update(1 / 60, camera);
  expect(camera.position.distanceTo(still)).toBeLessThan(0.01);
});

test("indoors a follower keeps to its line round a corner, at a walk and at a jog", async () => {
  // Back on the other side of a thin wall, as at the head of some stairs. The ways keep 0.42 m from walls.
  const wall = new Mesh(new BoxGeometry(9, 3, 0.1).translate(4.5, 1.5, 0));
  const { walker } = await campus({ bare: true, heightAt: () => 0, solids: [wall] });
  const way = [at(4, -0.47), at(0, -0.47), at(-0.42, 0), at(0, 0.47), at(5, 0.47)];
  for (const [pace, seconds] of [[0, 7.5], [1, 4]] as const) {
    const follow = new Follow(way, pace);
    walker.place(4, -0.47, 270);
    let [ticks, off] = [0, 0];
    for (let input = follow.next(walker.x, walker.z, 0, true); input && ticks < 3600; input = follow.next(walker.x, walker.z, 0, true), ticks++) {
      walker.step(input, { speed: 1, sprint: true });
      off = Math.max(off, Math.min(...way.slice(1).map((b, i) => beside(way[i]!, b, walker))));
    }
    expect(ticks / 60).toBeLessThan(seconds);
    expect(off).toBeLessThan(0.3);
  }
});

test("somebody sent to a point that they cannot reach comes to rest, and the follower tells that from being there", async () => {
  const wall = new Mesh(new BoxGeometry(40, 3, 0.3).translate(0, 1.5, 0));
  const { walker } = await campus({ bare: true, heightAt: () => 0, solids: [wall] });
  for (const [to, stuck] of [[-4, true], [1, false]] as const) {
    const follow = new Follow([at(0, 8), at(0, to)]);
    walker.place(0, 8, 0);
    let ticks = 0;
    for (let input = follow.next(walker.x, walker.z, 0); input; input = follow.next(walker.x, walker.z, 0), ticks++) walker.step(input, { speed: 1, sprint: true });
    expect(ticks / 60).toBeLessThan(stuck ? 20 : 5);
    expect(follow.stuck).toBe(stuck);
  }
});

test.each([[0, 4.3], [0.03, 4.3], [3.5, 4.3], [3.5, 3.25]])("a follower waits for a lift whose doors are %s m further on, %s m higher up", (off, y) => {
  const follow = new Follow([at(0, 0), at(5, 0), { x: 5 + off, y, z: 0 }, { x: 5 + off, y, z: 8 }]);
  for (let x = 0; x < 4.8; x += 0.05) follow.next(x, 0, 0);
  expect(follow.waiting).toBe(true);
});

test("a follower goes on to the lift although it passes right below its end", () => {
  // The room's door lies upstairs, right above the last metre before the lift.
  const follow = new Follow([at(0, 0), at(5, 0), { x: 5, y: 4.3, z: 0 }, { x: 4, y: 4.3, z: 0.2 }]);
  for (let x = 0; x < 4.9; x += 0.05) expect(follow.next(x, 0, 0)).not.toBeNull();
  expect(follow.waiting).toBe(true);
  follow.next(5, 0, 4.3);
  expect(follow.next(4.1, 0.2, 4.3)).toBeNull();
});

test("a follower goes on where the way passes under its own end", () => {
  // Up a stair and back over the hall it came through: the door lies right above the middle of the hall.
  const way = [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 16, y: 4, z: 0 }, { x: 16, y: 4, z: 2 }, { x: 5, y: 4, z: 0.3 }];
  const follow = new Follow(way);
  expect(follow.next(4, 0, 0)).not.toBeNull();
  expect(follow.next(5, 0, 0)).not.toBeNull();
});

test("a follower gives up when both the way on and the way back are closed", () => {
  const follow = new Follow([{ x: 0, z: 0 }, { x: 0, z: -40 }]);
  let ticks = 0;
  // Walks ten metres, is then moved aside and held there.
  for (let z = 0; z > -10; z -= 3.8 / 60) expect(follow.next(0, z)).not.toBeNull();
  while (follow.next(3, -10) && ticks < 60 * 300) ticks++;
  expect(ticks).toBeLessThan(60 * 120);
});

/** Metres from p to the stretch between a and b. */
function beside(a: Point, b: Point, p: { x: number; z: number }): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
}

function heightAt(x: number, z: number): number {
  return terrain.heightAt(x, z);
}
