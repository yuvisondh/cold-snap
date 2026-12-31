/** The picture at a time: the evening while the clock runs, and the camera, the quiet and the light after an answer. Numbers only. */
import { RULES } from "../../../ranked/contract";
import type { Free, Scene } from "./stage";
import { at, CALM, START, YOURS, type Plan } from "./timeline";
import { dice, lamps, RUN, TABLE, type Order } from "./windows";

const ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const between = (from: number, to: number, share: number) => from + (to - from) * share;

/** Where the sun stands with so many seconds left: 0 day, 1 gold, 2 dusk, 3 night. Slow at first, so that calm is calm. */
export function eveningAt(left: number): number {
  const steps = [[RULES.seconds, 0], [30, 0.3], [20, 1], [10, 1.7], [4, 2.15], [0, 3]] as const;
  for (let i = 1; i < steps.length; i++) {
    const [high, a] = steps[i - 1]!, [low, b] = steps[i]!;
    if (left >= low) return between(b, a, Math.min(1, (left - low) / (high - low)));
  }
  return 3;
}

/** A night like any other: a bit more than half of the windows are lit. */
export function usual(count: number, into = new Uint8Array(TABLE * TABLE * 4)): Uint8Array {
  const random = dice(11);
  for (let i = 0; i < count; i++) { into[i * 4] = random() < 0.55 ? 255 : 0; into[i * 4 + 1] = into[i * 4 + 2] = 0; }
  return into;
}

const STILL = { back: 1, focus: 0, lift: 0, hush: 0, dawn: 0, glow: 0, star: 0, ring: 0, yours: 0, lanterns: -1 };
/** How near the camera comes to the last light, and how long it takes: going back says how many, coming close says that it is yours. */
const CLOSE = 0.3, COMING = 1500;
export const clockScene = (left: number | null, free: Free, night: Uint8Array): Scene => {
  const evening = left === null ? 0 : eveningAt(left);
  return { ...STILL, evening: Math.min(2, evening), night: Math.max(0, evening - 2), lamps: night, free };
};

/** The camera goes to the tower while night falls, before the first wave. */
export const PUSH = 820;
/** The last window says hello once: its light goes down to this much and up again. Never out, because then the picture looks broken. */
export const LOW = 0.45;
const wink = (time: number) => (time > 0 && time < 420 ? 1 - (1 - LOW) * ease(time / 90) * (1 - ease((time - 250) / 110)) : 1);

export function revealScene(plan: Plan, order: Order, time: number, start: { evening: number; night: number }, free: Free, table: Uint8Array): Scene {
  const now = at(plan, time), named = time - plan.name, last = plan.level.id === "last", dawn = plan.dawn;
  lamps(plan, order, time, table);
  if (plan.calm) {
    const shown = ease(time / CALM);
    return { evening: start.evening, night: Math.max(start.night, shown), lamps: table, back: last ? CLOSE : plan.back, focus: last ? 1 : 0, lift: 1, hush: dawn === null ? plan.back : 0, dawn: dawn === null ? 0 : 1, glow: 1, star: last ? 0.8 : 0, ring: 0, yours: order.yours, lanterns: -1, free };
  }
  const push = ease(time / PUSH), hush = plan.back * ease((time - START) / Math.max(1, plan.waves.at(-1)!.at + 200 - START));
  if (last && named > 0) table[order.yours * 4]! *= wink(named - 1150);
  const morning = dawn === null ? 0 : ease((time - dawn - 80) / 1700);
  // Going back said how many. Now the camera comes to the one window that is left, on under the name, and never stands quite still.
  const come = last ? ease((time - plan.waves.at(-1)!.at - 260) / COMING) : 0;
  const drift = named > 0 ? (last ? 0.12 : 0.1) * (1 - Math.exp(-named / 6000)) * plan.back : 0;
  const flare = dawn === null ? 0 : ease((time - dawn + 60) / 180) * (1 - ease((time - dawn - 260) / 900));
  return {
    evening: start.evening, night: Math.max(start.night, ease(time / 420)), lamps: table, yours: order.yours, free,
    back: Math.max(0, (time < START ? 1 - push : now.back) * (1 - (1 - CLOSE) * come) - drift), focus: come, lift: push,
    hush: hush * (1 - morning), dawn: morning,
    glow: (0.6 * ease((time - YOURS) / 160) + 0.4 * ease((named + 160) / 400)) * (last && named > 0 ? wink(named - 1150) : 1) * (1 - 0.6 * morning),
    star: last ? ease((named + 160) / 520) * wink(named - 1150) * (0.86 + 0.06 * Math.sin(time / 700)) : flare,
    // The light of the gem runs as far as the windows it has reached.
    ring: dawn === null ? 0 : order.most * Math.max(0, Math.min(1.25, (time - dawn - 90) / RUN)) ** 2,
    lanterns: dawn === null ? -1 : (time - dawn - 420) / 1000,
  };
}
