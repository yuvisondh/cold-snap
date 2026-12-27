import { Vector2 } from "three/webgpu";

/** Seconds between two marks, and how many there are: together more than the oldest puff's life. */
export const STEP = 2.5;
export const MARKS = 16;

/** The wind's own past: how far it has carried the air during the last seconds. It lets a plume bend where the wind has turned. */
export class Past {
  /** Metres travelled along x and z since each mark. The first is now, the next `age` seconds ago, the others STEP seconds apart. */
  readonly since = Array.from({ length: MARKS }, () => new Vector2());
  age = 0;
  /** Metres travelled since the first frame. */
  readonly total = new Vector2();

  update(dt: number, wind: Vector2): void {
    // Before the first frame the wind blew as it does now.
    if (this.age === 0) this.since.forEach((since, i) => since.copy(wind).multiplyScalar(Math.max(i - 1, 0) * STEP));
    this.age += dt;
    this.total.addScaledVector(wind, dt);
    for (let i = 1; i < MARKS; i++) this.since[i]!.addScaledVector(wind, dt);
    if (this.age <= STEP) return;
    // A new mark, set as long ago as the step has run over.
    this.age -= STEP;
    for (let i = MARKS - 1; i > 1; i--) this.since[i]!.copy(this.since[i - 1]!);
    this.since[1]!.copy(wind).multiplyScalar(this.age);
  }
}
