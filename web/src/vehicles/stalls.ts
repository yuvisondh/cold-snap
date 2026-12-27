import { seeded } from "../world/random";
import type { World } from "../world/world";
import { carSize } from "./car";
import { dress, type Parked } from "./fleet";
import type { Ground } from "./ground";

/** Every stall always gets the same car, or none. */
export const taken = (i: number) => seeded(i * 7919 + 3)() < 0.46;

export function parkedCar(world: Pick<World, "terrain">, stall: World["stalls"][number], i: number): Parked {
  const random = seeded(i * 7919 + 3);
  random();
  const { kind, paint } = dress(random, 0.004);
  const { length, back, wheelbase } = carSize(kind);
  // One in four backs in, and nobody parks perfectly straight.
  const heading = ((stall.heading + (random() < 0.25 ? 180 : 0) + (random() - 0.5) * 5) * Math.PI) / 180;
  const [dx, dz] = [Math.sin(heading), -Math.cos(heading)];
  const shift = back - length / 2 + (random() - 0.5) * 0.4;
  const aside = (random() - 0.5) * 0.24;
  const [bx, bz] = [stall.x + dx * shift - dz * aside, stall.z + dz * shift + dx * aside];
  const y = world.terrain.heightAt(bx, bz);
  return { key: `p${i}`, kind, paint, stood: null, settled: false, back: { x: bx, y, z: bz, dx, dz }, rise: (world.terrain.heightAt(bx + dx * wheelbase, bz + dz * wheelbase) - y) / wheelbase, tilt: 0 };
}

/** Where a parked car's wheels touch the ground: rear left, rear right, front left, front right. */
export function treads({ kind, back: { x, z, dx, dz } }: Pick<Parked, "kind" | "back">): [x: number, z: number][] {
  const { wheelbase } = carSize(kind);
  const side = halfTrack(kind);
  return [0, wheelbase].flatMap((ahead) => [side, -side].map((left): [number, number] => [x + dx * ahead + dz * left, z + dz * ahead - dx * left]));
}
export const halfTrack = (kind: Parked["kind"]) => carSize(kind).width * 0.475 - 0.11;

/** Puts a parked car with all four wheels on the exact ground as soon as that is known. */
export function settle(car: Parked, ground: Pick<Ground, "exact">): void {
  if (car.settled) return;
  const heights = treads(car).map(([x, z]) => ground.exact(x, z));
  if (heights.includes(null)) return;
  const [rl, rr, fl, fr] = heights as [number, number, number, number];
  car.back.y = (rl + rr) / 2;
  car.rise = (fl + fr - rl - rr) / 2 / carSize(car.kind).wheelbase;
  car.tilt = (rl + fl - rr - fr) / 4 / halfTrack(car.kind);
  car.settled = true;
  car.stood = null;
}
