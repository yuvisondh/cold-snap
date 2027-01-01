import { BoxGeometry, DoubleSide, Group, Mesh, Scene, Vector3, type Object3D, type WebGPURenderer } from "three/webgpu";
import { expect, test } from "vitest";
import type { CampusMap } from "./campus";
import { extent, Shadows } from "./shadows";

const LAPTOP = { radii: [14, 60, 260], ahead: [0.55, 0.35, 0], size: 2048, order: [0, 1, 0, 2, 0, 1, 0, 1], search: 5, taps: 6 };
const PHONE = { radii: [25, 110], ahead: [0.5, 0.2], size: 1024, order: [0, -1, 0, 1, 0, -1], search: 0, taps: 0 };

/** An empty plain with a person looking away from the sun, the way in which its light runs furthest. */
function plain(quality: typeof LAPTOP, height: number) {
  const shadows = new Shadows(quality, {} as CampusMap, true);
  const sun = new Vector3(0, Math.sin(height), Math.cos(height));
  const eye = new Vector3(40, 1.7, -25);
  shadows["follow"](sun);
  shadows["cameras"].forEach((camera, i) => {
    shadows["aimCamera"](camera, i, eye.clone().addScaledVector(new Vector3(0, 0, -1), quality.radii[i]! * quality.ahead[i]!));
    camera.updateProjectionMatrix();
  });
  /** The first cascade that holds a place, chosen by the numbers the shader goes by. */
  const mapFor = (place: Vector3) => quality.radii.findIndex((radius, i) => {
    const box = shadows["boxes"][i]!.value;
    const { side, deep } = extent(radius);
    const depth = place.dot(shadows["away"].value) - box.w;
    return Math.abs(place.dot(shadows["across"].value) - box.x) < side && Math.abs(place.dot(shadows["upward"].value) - box.y) < side && depth > 0 && depth < deep;
  });
  return { shadows, eye, mapFor };
}

for (const [name, quality] of [["laptop", LAPTOP], ["phone", PHONE]] as const) {
  for (const degrees of [5, 10, 16, 60]) {
    test(`${name}, sun at ${degrees} degrees: ground is judged only by a map that was drawn there`, () => {
      const { shadows, eye, mapFor } = plain(quality, (degrees * Math.PI) / 180);
      const widest = quality.radii.at(-1)!;
      const seen = new Set<number>();
      for (let far = 1; far < widest * 12; far *= 1.06) {
        for (let turn = 0; turn < 72; turn++) {
          const place = new Vector3(eye.x + Math.cos((turn * Math.PI) / 36) * far, 0, eye.z + Math.sin((turn * Math.PI) / 36) * far);
          const map = mapFor(place);
          seen.add(map);
          // Near the person there is always a map. The coarse campus map only takes what lies further out.
          if (far < widest * 0.75) expect(map, `${far.toFixed(0)} m away`).toBeGreaterThanOrEqual(0);
          if (map < 0) continue;
          // Between the near and far plane and inside the picture that the camera of this map really takes.
          const { x, y, z } = place.project(shadows["cameras"][map]!);
          expect(Math.max(Math.abs(x), Math.abs(y), Math.abs(z)), `map ${map}, ${far.toFixed(0)} m away`).toBeLessThanOrEqual(1.0001);
        }
      }
      // The walk went past every map.
      expect(seen.size).toBe(quality.radii.length + 1);
    });
  }
}

test("a map drawn before the sun moved on still fits the ground", () => {
  const { shadows, eye } = plain(LAPTOP, 0.3);
  // About six seconds of real sun.
  expect(shadows["follow"](new Vector3(0.0003, Math.sin(0.3003), Math.cos(0.3003)).normalize())).toBe(false);
  LAPTOP.radii.forEach((radius, i) => {
    const box = shadows["boxes"][i]!.value;
    const texel = (radius * 2) / LAPTOP.size;
    const centre = eye.clone().addScaledVector(new Vector3(0, 0, -1), radius * LAPTOP.ahead[i]!);
    for (let turn = 0; turn < 24; turn++) {
      const place = new Vector3(centre.x + Math.cos((turn * Math.PI) / 12) * radius * 0.9, 0, centre.z + Math.sin((turn * Math.PI) / 12) * radius * 0.9);
      // Where the shader looks, against where the camera drew it.
      const drawn = place.clone().project(shadows["cameras"][i]!);
      const across = (place.dot(shadows["across"].value) - box.x) / box.z;
      const upward = (place.dot(shadows["upward"].value) - box.y) / box.z;
      expect((Math.hypot(across - drawn.x, upward - drawn.y) * radius) / texel).toBeLessThan(1);
    }
  });
  // A jump in time does not fit any more.
  expect(shadows["follow"](new Vector3(0, 1, 0))).toBe(true);
});

test("no frame draws more than one large map, and every map soon follows the sun", () => {
  const shadows = new Shadows(LAPTOP, {} as CampusMap, true);
  let into: unknown;
  let drawn: unknown[] = [];
  // Only counts what is drawn into the maps of all things, not the one of walkers.
  const renderer = new Proxy({}, {
    get: (_, name) =>
      name === "setRenderTarget" ? (_target: unknown, layer: number) => (into = layer)
      : name === "render" ? (_scene: unknown, camera: unknown) => (into as number) < LAPTOP.radii.length && drawn.push(camera)
      : () => null,
  }) as WebGPURenderer;
  const eye = new Vector3(40, 1.7, -25);
  const ahead = new Vector3(0, 0, -1);
  const waiting = new Map<unknown, number>();
  let steps = 0;
  for (let frame = 0; frame < 40 * 60; frame++) {
    // The sky turns 15 degrees an hour.
    const height = 0.2 + ((frame / 60) * Math.PI) / 12 / 3600;
    const before = shadows["aim"].clone();
    drawn = [];
    shadows.update(renderer, new Scene(), eye, ahead, new Vector3(0, Math.sin(height), Math.cos(height)), frame === 0);
    if (!frame) continue;
    if (!before.equals(shadows["aim"])) {
      steps++;
      for (const camera of shadows["cameras"]) waiting.set(camera, frame);
    }
    expect(drawn.length).toBeLessThanOrEqual(1);
    for (const camera of drawn) waiting.delete(camera);
    for (const since of waiting.values()) expect(frame - since).toBeLessThan(8);
  }
  expect(steps).toBeGreaterThan(4);
});

for (const [name, quality] of [["laptop", LAPTOP], ["phone", PHONE]] as const) {
  test(`${name}: walkers are drawn every frame in a map of their own, and the nearest map leaves them out`, () => {
    const shadows = new Shadows(quality, {} as CampusMap, true);
    const scene = new Scene();
    const [house, crowd] = [new Group(), new Group()];
    crowd.userData["module"] = "crowd";
    scene.add(house, crowd);
    let layer = -1;
    let drawn = new Map<number, Object3D[]>();
    const renderer = new Proxy({}, {
      get: (_, name) =>
        name === "setRenderTarget" ? (_target: unknown, to: number) => (layer = to)
        : name === "render" ? (all: Scene) => drawn.set(layer, all.children.filter((o) => o.visible))
        : () => null,
    }) as WebGPURenderer;
    const seen = new Set<number>();
    for (let frame = 0; frame < 16; frame++) {
      drawn = new Map();
      shadows.update(renderer, scene, new Vector3(), new Vector3(0, 0, -1), new Vector3(0, 0.5, 0.8).normalize(), frame === 0);
      expect(drawn.get(quality.radii.length)).toEqual([crowd]);
      for (const [map, things] of drawn) {
        seen.add(map);
        if (map < quality.radii.length) expect(things).toEqual(map ? [house, crowd] : [house]);
      }
      expect(crowd.visible).toBe(true);
      expect(scene.children).toEqual([house, crowd]);
    }
    expect(seen.size).toBe(quality.radii.length + 1);
  });
}

test("making a shadow ready draws one triangle and leaves the shape as it was", () => {
  const shadows = new Shadows(PHONE, {} as CampusMap, true);
  const house = new Mesh(new BoxGeometry());
  house.castShadow = true;
  const drawn: number[] = [];
  // Every caster asks the surface for its shadow side right before it is drawn.
  const surface = { get shadowSide() { drawn.push(house.geometry.drawRange.count); return DoubleSide; } };
  let draw: (...all: unknown[]) => void;
  const renderer = new Proxy({}, {
    get: (_, name) =>
      name === "setRenderObjectFunction" ? (to: typeof draw) => (draw = to)
      : name === "render" ? (scene: Scene, camera: unknown) => { for (const o of scene.children as Mesh[]) draw(o, scene, camera, o.geometry, surface); }
      : () => null,
  }) as WebGPURenderer;
  expect(shadows.prepare(renderer, new Scene(), [house])).toEqual([]);
  expect(drawn).toEqual([3]);
  expect(house.geometry.drawRange).toEqual({ start: 0, count: Infinity });
});
