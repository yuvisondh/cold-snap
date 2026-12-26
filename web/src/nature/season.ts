const DAY = 86_400_000;

const ramp = (from: number, to: number, value: number) => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * How far long prairie grass has turned to straw. Dated photos of Swann Mall show it green on 14 September and half
 * straw on 8 October; that it greens up again from mid May to mid June is a guess.
 */
export function straw(time: number): number {
  const day = (time - Date.UTC(new Date(time).getUTCFullYear(), 0, 1)) / DAY;
  return ramp(258, 304, day) + 1 - ramp(130, 161, day);
}
