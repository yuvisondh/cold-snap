import { Vector3, type Camera, type PerspectiveCamera } from "three";

/** Slices of the full circle the ground around the camera is cut into. */
export const SECTORS = 24;
const SLICE = (Math.PI * 2) / SECTORS;

/** Slice of the direction from the middle to (x, z). */
export const sectorOf = (x: number, z: number) => (((Math.floor(Math.atan2(z, x) / SLICE) % SECTORS) + SECTORS) % SECTORS);

const axis = new Vector3();

/**
 * First slice and number of slices a camera can see anything of, beyond `hole` metres from the
 * middle (x, z). `slack` is how far, as an angle, a ground cell may reach out of its own slice.
 */
export function sectorsSeen(camera: Camera, x: number, z: number, hole: number, slack: number): [first: number, count: number] {
  const everything: [number, number] = [0, SECTORS];
  if (!(camera as PerspectiveCamera).isPerspectiveCamera) return everything;
  const m = camera.matrixWorld.elements;
  const p = camera.projectionMatrix.elements;
  const off = Math.hypot(m[12]! - x, m[14]! - z);
  if (off >= hole) return everything;
  // Edges of the picture one metre ahead.
  const wide = [-1, 1].map((side) => (side + p[8]!) / p[0]!) as [number, number];
  const high = [-1, 1].map((side) => (side + p[9]!) / p[5]!) as [number, number];
  // Looking down at the feet, or straight up: every direction is in the picture.
  for (const up of [-1, 1]) {
    axis.set(0, up, 0).transformDirection(camera.matrixWorldInverse);
    const [u, v] = [axis.x / -axis.z, axis.y / -axis.z];
    if (axis.z < 0 && u > wide[0] && u < wide[1] && v > high[0] && v < high[1]) return everything;
  }
  const ahead = Math.atan2(-m[10]!, -m[8]!);
  let [from, to] = [0, 0];
  for (const u of wide) {
    for (const v of high) {
      const turn = Math.atan2(m[2]! * u + m[6]! * v - m[10]!, m[0]! * u + m[4]! * v - m[8]!) - ahead;
      const short = turn - Math.round(turn / (Math.PI * 2)) * Math.PI * 2;
      [from, to] = [Math.min(from, short), Math.max(to, short)];
    }
  }
  // The camera is not exactly in the middle, which matters most close by.
  const spare = Math.asin(off / hole) + slack;
  const first = Math.floor((ahead + from - spare) / SLICE);
  const count = Math.floor((ahead + to + spare) / SLICE) - first + 1;
  return count > SECTORS / 2 ? everything : [((first % SECTORS) + SECTORS) % SECTORS, count];
}
