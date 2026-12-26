import { Matrix4, Quaternion, Vector3, type PerspectiveCamera } from "three/webgpu";
import type { Place, Route } from "../contracts";
import type { Building } from "../world/buildings";
import { ease, smooth } from "./camera";
import type { Roofs } from "./roofs";

export interface Scenery {
  roofs: Roofs;
  buildings: Building[];
  heightAt: (x: number, z: number) => number;
}

/** Where the camera is and what it looks at, at equal steps along the way. */
export interface Plan {
  eye: Vector3[];
  look: Vector3[];
  seconds: number;
}

/** Metres between two points of a planned flight, and how far the camera stays behind the point it shows. */
const SPACING = 5;
const BEHIND = 34;
const UP = new Vector3(0, 1, 0);

/** A calm camera flight along a route, or around a building. */
export class Flight {
  private readonly plan: Plan;
  private readonly fromEye = new Vector3();
  private readonly fromTurn = new Quaternion();
  private readonly turnNow = new Quaternion();
  private readonly arrive: number;
  private time = 0;

  constructor(target: Route | Place, scenery: Scenery, camera: PerspectiveCamera, private readonly calm: boolean) {
    this.plan = calm ? still(target, scenery) : "steps" in target ? alongRoute(target, scenery) : aroundPlace(target, scenery, camera.position);
    this.fromEye.copy(camera.position);
    this.fromTurn.copy(camera.quaternion);
    // Glide there when it is close. A dash across the whole campus would be sickening, so cut instead.
    this.arrive = calm || this.fromEye.distanceTo(this.plan.eye[0]!) > 160 ? 0 : 1.8;
  }

  /** Moves the camera. Returns false when the flight is over. */
  update(dt: number, camera: PerspectiveCamera): boolean {
    const first = this.time === 0;
    this.time += dt;
    const { eye, look, seconds } = this.plan;
    const t = this.time - this.arrive;
    const share = glide(Math.min(Math.max(t / seconds, 0), 1)) * (eye.length - 1);
    const position = between(eye, share);
    const aim = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(position, between(look, share), UP));
    if (t < 0) {
      const k = smooth(this.time / this.arrive);
      const far = this.fromEye.distanceTo(position);
      camera.position.lerpVectors(this.fromEye, position, k);
      camera.position.y += Math.sin(k * Math.PI) * far * 0.12;
      this.turnNow.slerpQuaternions(this.fromTurn, aim, k);
    } else {
      camera.position.copy(position);
      if (first || this.calm) this.turnNow.copy(aim);
      else this.turnNow.slerp(aim, ease(dt, 3.5));
    }
    camera.quaternion.copy(this.turnNow);
    return t < seconds + 1;
  }
}

/** Starts and ends softly, with an even speed in between. */
function glide(t: number): number {
  const ramp = 0.18;
  const top = 1 / (1 - ramp);
  if (t < ramp) return (top * t * t) / (2 * ramp);
  if (t > 1 - ramp) return 1 - (top * (1 - t) * (1 - t)) / (2 * ramp);
  return top * (t - ramp / 2);
}

function between(points: Vector3[], at: number): Vector3 {
  const i = Math.min(Math.floor(at), points.length - 2);
  return points[i]!.clone().lerp(points[i + 1]!, at - i);
}

export function alongRoute(route: Route, { roofs, heightAt }: Scenery): Plan {
  const line = route.steps.flatMap((s) => s.points).map((p) => new Vector3(p.x, 0, p.z));
  const path = average(resample(line), 3);
  const forward = path[Math.min(6, path.length - 1)]!.clone().sub(path[0]!);
  if (forward.lengthSq() === 0) forward.set(0, 0, -1);
  forward.normalize();
  // The camera follows the same line from behind, so extend it backwards.
  const lead = Math.round(BEHIND / SPACING);
  const track = [...Array.from({ length: lead }, (_, i) => path[0]!.clone().addScaledVector(forward, (i - lead) * SPACING)), ...path];
  const height = calmHeights(track.map(({ x, z }) => Math.max(heightAt(x, z) + 20, roofs.highest(x, z, 10) + 11)), 6);
  const eye = path.map((_, i) => track[i]!.clone().setY(height[i]!));
  const look = path.map((_, i) => {
    const { x, z } = path[Math.min(i + 2, path.length - 1)]!;
    return new Vector3(x, heightAt(x, z) + 1, z);
  });
  return { eye, look, seconds: Math.min(Math.max((path.length * SPACING) / 36, 5), 24) };
}

export function aroundPlace(place: Place, { roofs, buildings, heightAt }: Scenery, from: { x: number; z: number }): Plan {
  const { x, z, size, ground, top } = extent(place, buildings, heightAt);
  const radius = size * 0.75 + (top - ground) * 0.6 + 28;
  const begin = Math.atan2(from.x - x, from.z - z);
  const eye = Array.from({ length: 41 }, (_, i) => new Vector3(x + Math.sin(begin + i * 0.057) * radius, 0, z + Math.cos(begin + i * 0.057) * radius));
  const height = calmHeights(eye.map((p) => Math.max(ground + (top - ground) * 0.7 + 16, heightAt(p.x, p.z) + 12, roofs.highest(p.x, p.z, 10) + 9)), 5);
  const middle = new Vector3(x, ground + (top - ground) * 0.4, z);
  return { eye: eye.map((p, i) => p.setY(height[i]!)), look: eye.map(() => middle), seconds: 11 };
}

/** One view from above, for people who asked for less motion. */
function still(target: Route | Place, { buildings, heightAt }: Scenery): Plan {
  const { x, z, size } = "steps" in target ? spread(target.steps.flatMap((s) => s.points)) : extent(target, buildings, heightAt);
  const ground = heightAt(x, z);
  const eye = new Vector3(x, ground + 40 + size * 0.75, z + 30 + size * 0.6);
  const look = new Vector3(x, ground, z);
  return { eye: [eye, eye], look: [look, look], seconds: 5 };
}

function spread(points: { x: number; z: number }[]) {
  const xs = points.map((p) => p.x);
  const zs = points.map((p) => p.z);
  const [minX, maxX, minZ, maxZ] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, size: Math.max(maxX - minX, maxZ - minZ) };
}

function extent(place: Place, buildings: Building[], heightAt: Scenery["heightAt"]) {
  const points = buildings.filter((b) => place.shapes.includes(b.id)).flatMap((b) => b.faces.flat());
  const ground = heightAt(place.x, place.z);
  if (!points.length) return { x: place.x, z: place.z, size: 40, ground, top: ground + 12 };
  return { ...spread(points.map(([x, , z]) => ({ x, z }))), ground, top: Math.max(...points.map((p) => p[1])) };
}

function resample(line: Vector3[]): Vector3[] {
  const out = [line[0]!.clone()];
  let carry = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const length = a.distanceTo(b);
    for (let d = SPACING - carry; d <= length; d += SPACING) out.push(a.clone().lerp(b, d / length));
    carry = (carry + length) % SPACING;
  }
  out.push(line.at(-1)!.clone());
  return out;
}

function average(points: Vector3[], reach: number): Vector3[] {
  return points.map((_, i) => {
    // Fewer neighbours near the ends, so the line still starts and stops where it should.
    const r = Math.min(reach, i, points.length - 1 - i);
    const sum = new Vector3();
    for (let k = i - r; k <= i + r; k++) sum.add(points[k]!);
    return sum.divideScalar(r * 2 + 1);
  });
}

/** Takes the highest of the neighbours first and averages afterwards: a gentle climb that never dips into a roof. */
function calmHeights(heights: number[], reach: number): number[] {
  const at = (list: number[], i: number) => list[Math.min(Math.max(i, 0), list.length - 1)]!;
  const window = Array.from({ length: reach * 2 + 1 }, (_, k) => k - reach);
  const highest = heights.map((_, i) => Math.max(...window.map((k) => at(heights, i + k))));
  return highest.map((_, i) => window.reduce((sum, k) => sum + at(highest, i + k), 0) / window.length);
}
