import type { World } from "../world/world";
import type { Heights } from "./line";

/** At this distance a change of ten centimetres is about one pixel, so nobody sees a wheel settle. */
const REACH = 60;
/** Milliseconds per frame. */
const SHARE = 1.5;
/** After the start or a jump of the camera, streets needs a moment to fetch its exact maps. In milliseconds. */
const SETTLE = 4000;

/**
 * Heights for things on wheels. The City terrain answers for any place. The drawn ground, with its kerbs and dips,
 * is only exact around the camera, so it is only asked there, once it has loaded, and a little in every frame.
 */
export class Ground implements Heights {
  private x = Infinity;
  private z = Infinity;
  private until = 0;
  private from = 0;

  constructor(private readonly world: Pick<World, "terrain" | "heightAt">) {}

  /** Once a frame, with the place of the camera. Until the first call no exact height is asked for. */
  begin(x: number, z: number): void {
    const now = performance.now();
    if (!(Math.hypot(x - this.x, z - this.z) < 30)) this.from = now + SETTLE;
    [this.x, this.z, this.until] = [x, z, now + SHARE];
  }

  rough = (x: number, z: number): number => this.world.terrain.heightAt(x, z);

  exact = (x: number, z: number): number | null => {
    if (!((x - this.x) ** 2 + (z - this.z) ** 2 < REACH ** 2)) return null;
    const now = performance.now();
    return now < this.from || now > this.until ? null : this.world.heightAt(x, z);
  };
}
