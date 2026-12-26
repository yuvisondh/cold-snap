import type { Route, RouteOptions } from "../contracts";
import { spotById } from "./search";
type End = string | { x: number; z: number };
export async function loadNav() {
  return { route(from: End, to: End, options: RouteOptions, _height?: (x: number, z: number) => number): Route | null {
    const at = (e: End) => (typeof e === "string" ? spotById(e)! : e);
    const [a, b] = [at(from), at(to)];
    if (options.stepFree && options.preferIndoor) return null;
    const p = (t: number, off = 0) => ({ x: a.x + (b.x - a.x) * t + off, y: 0, z: a.z + (b.z - a.z) * t });
    const steps: Route["steps"] = [
      { kind: "outdoor", text: "Cross the bridge over Crowchild Trail", metres: 180, seconds: 133, points: [p(0), p(0.3)] },
      { kind: "indoor", text: "Go through Biological Sciences", metres: 90, seconds: 66, points: [p(0.3), p(0.5, 10)] },
      { kind: "stairs", text: "Take the stairs", metres: 12, seconds: 20, points: [p(0.5, 10), p(0.53, 10)] },
      { kind: "indoor", text: "Go through Science Theatres and Mathematical Sciences", metres: 210, seconds: 155, points: [p(0.53, 10), p(0.8)] },
      { kind: "outdoor", text: "Walk along the path", metres: 60, seconds: 44, points: [p(0.8), p(1)] },
    ];
    return { metres: 552, seconds: 418, indoorShare: 0.53, steps };
  } };
}
