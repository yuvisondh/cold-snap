/**
 * What an answer is worth. Twenty imagined students answer first, as we expect of them; then every real answer counts.
 * Each time the crowd halves, it is worth ten more. Kept as facts (who gave what), so an old day can be counted again.
 */
import { RULES, type Group } from "./contract";

/** Written into every day. A change to anything in this file needs a new number, and the old rules kept for the old days. */
export const VERSION = 1;
/** How many imagined students. They hold the points steady on a quiet day and hardly matter on a busy one. */
export const IMAGINED = 20;
/** Of a hundred students, how many answer from each group, shared equally inside it. */
const SHARE: Record<Group, number> = { "first thought": 45, "common": 30, "less common": 18, "rare": 7, "general word": 45 };
/** An answer that a person added later counts as one of forty rare ones. */
export const ADDED = SHARE.rare / 100 / 40;

export interface Worth {
  /** The share of students we expect to say it, 0 to 1. */
  estimate: number;
  /** One that an AI offers when asked for a rare answer. */
  ai: boolean;
  gem: boolean;
}

/** `others`: other players with this answer. `players`: all other players who answered at this door. */
export function pointsFor({ estimate, ai, gem }: Worth, others: number, players: number): number {
  if (gem && others + 1 <= Math.max(3, 0.05 * (players + 1))) return RULES.gem;
  const share = (IMAGINED * estimate + others) / (IMAGINED + players);
  return Math.round(Math.min(ai ? RULES.aiMost : RULES.most, Math.max(RULES.least, 10 * Math.log2(1 / share))));
}

/** Whether an answer would be worth more if no AI offered it. */
export const limited = (answer: Worth, others: number, players: number): boolean =>
  answer.ai && pointsFor({ ...answer, ai: false }, others, players) > pointsFor(answer, others, players);

/** With the finder's floor: a friend who copies an answer cannot take more than a third of what was first shown. */
export const kept = (points: number, first: number): number => Math.max(points, Math.ceil(first * RULES.floor - 1e-9));

/** Before anybody has played. `size`: how many answers the group has. */
export const expected = (group: Group, size: number): number => SHARE[group] / 100 / (group === "general word" ? 3 : size);

/** What our students taught us, for the next time the list is used. */
export const learned = (estimate: number, people: number, players: number): number =>
  (IMAGINED * estimate + people) / (IMAGINED + players);

/** The near miss: of the answers worth more, the one just above; of equal ones, the nearest on the list, because lists keep like with like. */
export function justAbove<T extends { points: number }>(list: T[], mine: number): T | null {
  let best: T | null = null, distance = Infinity;
  list.forEach((other, i) => {
    if (other.points <= list[mine]!.points || (best && other.points > best.points)) return;
    const far = Math.abs(i - mine);
    if (best && other.points === best.points && far >= distance) return;
    best = other;
    distance = far;
  });
  return best;
}

export interface Result { points: number; seconds: number }
/** With the clock, equal points are parted by time, in whole seconds. Never by who played earlier. */
export const better = (a: Result, b: Result, clock: boolean): number => b.points - a.points || (clock ? a.seconds - b.seconds : 0);

/** What a round is worth: the best doors, as many as count. null: a door that was taken out. Of equal ones the earlier count. */
export function summed(doors: (Result | null)[]): Result & { counts: boolean[] } {
  const best = doors.flatMap((door, i) => (door ? [{ ...door, i }] : [])).sort((a, b) => better(a, b, true)).slice(0, RULES.counts);
  const sum = (what: keyof Result) => best.reduce((all, door) => all + door[what], 0);
  return { points: sum("points"), seconds: sum("seconds"), counts: doors.map((door, i) => !!door && best.some((one) => one.i === i)) };
}

/** Best first, with places; equal ones share a place. */
export function ranked<T extends Result>(all: T[], clock: boolean): (T & { place: number })[] {
  const sorted = all.toSorted((a, b) => better(a, b, clock));
  const out: (T & { place: number })[] = [];
  sorted.forEach((one, i) => {
    const last = out[i - 1];
    out.push({ ...one, place: last && better(last, one, clock) === 0 ? last.place : i + 1 });
  });
  return out;
}
