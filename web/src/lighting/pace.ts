/** Shares of the full width and height that may be drawn, best first. */
const STEPS = [1, 0.85, 0.75, 0.65, 0.55];

/** Watches how long frames take and trades sharpness for speed, slowly enough that nobody sees it switch back and forth. */
export class Pace {
  dt = 1 / 60;
  private last = performance.now();
  private average = 1 / 60;
  private step: number;
  /** Seconds since the last change, and how long to wait before trying to be sharper again. */
  private held = 0;
  private patience = 6;
  /** Whether the last change was to a sharper picture. */
  private rose = false;
  /** While the best size is on trial: how long frames took at the smallest one. */
  private trial = 0;
  /** How long frames take when something other than the graphics chip holds them back, or 0. */
  private capped = 0;
  /** Seconds of pictures so far, and for how long they have been coming much too slowly. */
  private drawn = 0;
  private dragging = 0;

  /**
   * `fixed` for test pictures, which must not change with the speed of the machine. `best` is the first step to use.
   * With smoothing over time, three quarters of the width and height look nearly as good as all of it and cost half.
   */
  constructor(private readonly fixed: boolean, private readonly best: number) {
    this.step = best;
  }

  /** Whether less than 20 pictures a second came for the last 10 seconds, by when the size has gone down as far as it helps. */
  get slow(): boolean {
    return this.dragging > 10;
  }

  scale(quality: "auto" | "high" | "low"): number {
    const now = performance.now();
    this.dt = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    if (quality === "high") return 1;
    if (this.fixed) return STEPS[this.best]!;
    this.average += (this.dt - this.average) * 0.04;
    this.drawn += this.dt;
    // The first seconds are slow on any machine. A hidden page draws nothing, so it does not count.
    this.dragging = this.average < 1 / 20 || this.drawn < 20 ? 0 : this.dragging + this.dt;
    if (quality === "low") return STEPS[STEPS.length - 1]!;
    this.held += this.dt;
    const slow = this.average > 1 / 52;
    if (this.average < this.capped * 0.9) this.capped = 0;
    if (this.trial) {
      if (this.held > 1.5) {
        // Nearly twice the points and no slower: a browser that saves the battery holds the page back, not the chip.
        if (this.average < this.trial * 1.1) this.capped = this.average;
        else this.step = STEPS.length - 1;
        this.trial = this.held = 0;
      }
    } else if (slow && this.held > 1.5 && this.step < STEPS.length - 1 && this.average > this.capped * 1.15) {
      this.step++;
      // It was made sharper a moment ago and that failed, so wait longer next time.
      if (this.rose && this.held < this.patience * 1.5) this.patience = Math.min(this.patience * 2, 60);
      this.rose = false;
      this.held = 0;
    } else if (slow && this.held > this.patience && this.step === STEPS.length - 1) {
      // The smallest size did not help, so see whether the size matters at all.
      this.trial = this.average;
      this.patience = Math.min(this.patience * 2, 60);
      this.step = this.best;
      this.held = 0;
    } else if (this.average < 1 / 58 && this.held > this.patience && this.step > this.best) {
      this.step--;
      this.rose = true;
      this.held = 0;
    }
    return STEPS[this.step]!;
  }
}
