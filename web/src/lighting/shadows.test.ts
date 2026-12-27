import { Vector3 } from "three/webgpu";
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
