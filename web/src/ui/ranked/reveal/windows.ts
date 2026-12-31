/** Which window is yours, in which order the others go dark, and how bright each one is at a time. Numbers only, no drawing. */
import { at, CROWD, SPREAD, WAVE, YOURS, type Plan } from "./timeline";

/** x and y as shares of the far picture, its size in points, and whether it is on the tower. The first one stands for no window. */
export type Window = readonly [x: number, y: number, size: number, tower: 0 | 1 | number];
/** Windows are kept in a table of this width and height, one point each. */
export const TABLE = 64;

export interface Order {
  yours: number;
  /** The one next door, for the answer an AI gives too. */
  next: number;
  /** A window is on as long as more lights than this are left: 0 is yours, 1 to 15 are single ones, the rest is spread evenly. */
  rank: Float32Array;
  /** From yours, 0 to 1. */
  far: Float32Array;
  /** How far the last window is, on a picture 16 wide and 9 high. */
  most: number;
  /** Which one of a wave goes first, 0 to 1. */
  late: Float32Array;
}

/** Always the same numbers for the same seed, so that a picture can be made again. */
export function dice(seed: number): () => number {
  let a = (seed * 0x9e3779b1) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** `seed`: another one for each question, so that your window is another one each time. */
export function orderOf(windows: readonly Window[], seed: number, ai = false): Order {
  const random = dice(seed), all = windows.map((_, i) => i).slice(1);
  const tower = all.filter((i) => windows[i]![3]), of = tower.length ? tower : all;
  const ys = of.map((i) => windows[i]![1]), xs = of.map((i) => windows[i]![0]);
  const [top, bottom, left, right] = [Math.min(...ys), Math.max(...ys), Math.min(...xs), Math.max(...xs)];
  const place = (i: number) => [(windows[i]![0] - left) / (right - left || 1), (windows[i]![1] - top) / (bottom - top || 1)] as const;
  // Yours is a large one in the middle of the tower: never at its rim, where it would be a thin line.
  const good = of.filter((i) => { const [x, y] = place(i); return x > 0.25 && x < 0.78 && y > 0.12 && y < 0.62; });
  const large = (good.length ? good : of).sort((a, b) => windows[b]![2] - windows[a]![2]);
  const yours = large[Math.floor(random() * Math.min(large.length, 24))]!;
  const between = (a: number, b: number) => Math.hypot((windows[a]![0] - windows[b]![0]) * 16, (windows[a]![1] - windows[b]![1]) * 9);
  const typical = of.map((i) => windows[i]![2]).sort((a, b) => b - a)[Math.floor(of.length / 2)]!;
  const next = of.filter((i) => i !== yours && windows[i]![2] >= typical).sort((a, b) => between(a, yours) - between(b, yours))[0] ?? yours;

  const rank = new Float32Array(windows.length).map(() => 16 + random() * (CROWD - 16));
  // What is no window glows with the crowd.
  rank[0] = 40;
  rank[yours] = 0;
  // The last ones stand apart from each other, where the picture shows them best: some on the tower, some around it.
  const taken = [yours], near = all.filter((i) => windows[i]![2] >= typical * 0.6 && between(i, yours) < 4.2);
  for (let k = 1; k < 16 && taken.length < all.length; k++) {
    const some = Array.from({ length: 14 }, () => near[Math.floor(random() * near.length)]).filter((i) => i !== undefined && !taken.includes(i)) as number[];
    const apart = (i: number) => Math.min(...taken.map((other) => between(i, other)));
    const one = k === 1 && ai && next !== yours ? next : some.sort((a, b) => apart(b) - apart(a))[0];
    if (one === undefined) continue;
    rank[one] = k;
    taken.push(one);
  }
  const most = Math.max(...all.map((i) => between(i, yours)), 1);
  const far = new Float32Array(windows.length).map((_, i) => (i ? Math.sqrt(between(i, yours) / most) : 0.6));
  return { yours, next, rank, far, most, late: new Float32Array(windows.length).map(() => random()) };
}

const ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
/** How long the light of the gem runs until it has reached the last house. */
export const RUN = 1500;
/** Everybody else at home shines this much less than those who said the same. */
export const HOME = 0.5;

/** How bright a window is, 0 to 1. */
export function lamp(plan: Plan, order: Order, window: number, time: number): number {
  const mine = window === order.yours, rank = order.rank[window]!, back = plan.dawn;
  if (plan.calm) return plan.dawn !== null || rank < plan.waves.at(-1)!.lights ? 1 : plan.home !== null ? HOME : 0;
  const on = mine ? ease((time - YOURS) / 120) : ease((time - SPREAD.from - order.far[window]! * (SPREAD.to - SPREAD.from)) / 140);
  const wave = mine ? undefined : plan.waves.find((one) => one.lights <= rank);
  const off = wave ? ease((time - wave.at - order.late[window]! * WAVE.scatter) / WAVE.fade) : 0;
  const again = back === null || mine ? 0 : ease((time - back - 90 - order.far[window]! * RUN) / 160);
  const home = plan.home === null ? 0 : HOME * ease((time - plan.home - order.far[window]! * 420) / 200);
  return Math.max(on * (1 - off), again, home);
}

/** The table for the drawing: red how bright, green whether it is yours, blue whether it is lit in cold light. */
export function lamps(plan: Plan, order: Order, time: number, into: Uint8Array): Uint8Array {
  const { waves } = at(plan, time);
  for (let i = 0; i < order.rank.length; i++) {
    into[i * 4] = Math.round(255 * lamp(plan, order, i, time));
    into[i * 4 + 1] = i === order.yours ? 255 : 0;
    into[i * 4 + 2] = plan.ai && i === order.next && waves >= plan.waves.length - 1 ? 255 : 0;
  }
  return into;
}
