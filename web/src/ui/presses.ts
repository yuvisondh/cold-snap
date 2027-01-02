/** Milliseconds between two taps that still belong together. */
const PAIR = 500;

/**
 * Tells which clicks on the picture lead somebody there. A double click or a double tap whose first press closed
 * something, or lay on a button, is over with that: its second press lands on the picture without being meant for it.
 */
export class Presses {
  private before = { open: true, at: -Infinity };
  private last = this.before;

  /** Every press anywhere. `open` when it is on the picture and nothing lies over that. */
  press(open: boolean, at: number): void {
    [this.before, this.last] = [this.last, { open, at }];
  }

  /** Whether the double click, or the tap, that ends now may walk. */
  walks(double: boolean): boolean {
    const { before, last } = this;
    return last.open && (before.open || (!double && last.at - before.at > PAIR));
  }
}
