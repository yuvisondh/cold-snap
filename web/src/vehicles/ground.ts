import type { World } from "../world/world";
import type { Heights } from "./line";

/** At this distance a change of ten centimetres is about one pixel, so nobody sees a wheel settle. */
const REACH = 60;
/** Milliseconds per frame. One new square of streets' detailed ground can take longer, but then it is the only one. */
const SHARE = 1.5;

/**
 * Heights for things on wheels. The City terrain answers at once. The drawn ground, with its kerbs and dips, is slow
 * to ask because streets builds it square by square, so it is only asked near the camera and a little in every frame.
 */
export class Ground implements Heights {
  private x = Infinity;
  private z = Infinity;
  private until = 0;

  constructor(private readonly world: Pick<World, "terrain" | "heightAt">) {}

  /** Once a frame, with the place of the camera. Until the first call no exact height is asked for. */
  begin(x: number, z: number): void {
    [this.x, this.z, this.until] = [x, z, performance.now() + SHARE];
  }

  rough = (x: number, z: number): number => this.world.terrain.heightAt(x, z);

  exact = (x: number, z: number): number | null => {
    if (!((x - this.x) ** 2 + (z - this.z) ** 2 < REACH ** 2) || performance.now() > this.until) return null;
    return this.world.heightAt(x, z);
  };
}
