/** Shares of the full width and height that may be drawn, best first. */
const STEPS = [1, 0.85, 0.72, 0.6];

/** Watches how long frames take and trades sharpness for speed, slowly enough that nobody sees it switch back and forth. */
export class Pace {
  dt = 1 / 60;
  private last = performance.now();
  private average = 1 / 60;
  private step = 0;
  /** Seconds since the last change, and how long to wait before trying to be sharper again. */
  private held = 0;
  private patience = 6;

  /** `fixed` for test pictures, which must always be full size. */
  constructor(private readonly fixed: boolean) {}

  scale(quality: "auto" | "high" | "low"): number {
    const now = performance.now();
    this.dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    if (this.fixed || quality === "high") return 1;
    if (quality === "low") return STEPS[STEPS.length - 1]!;
    this.average += (this.dt - this.average) * 0.04;
    this.held += this.dt;
    if (this.average > 1 / 52 && this.held > 1.5 && this.step < STEPS.length - 1) {
      this.step++;
      // It was sharper a moment ago and that failed, so wait longer next time.
      if (this.held < this.patience * 1.5) this.patience = Math.min(this.patience * 2, 60);
      this.held = 0;
    } else if (this.average < 1 / 58 && this.held > this.patience && this.step > 0) {
      this.step--;
      this.held = 0;
    }
    return STEPS[this.step]!;
  }
}
