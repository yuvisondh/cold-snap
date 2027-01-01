/**
 * What happens after an answer, as numbers only: every window is a part of the crowd, and each time half of them go dark the answer
 * is worth ten more. Nothing here draws or sounds, so all of it can be tested. Times are milliseconds from the moment of sending.
 */
import { RULES } from "../../../ranked/contract";

export type LevelId = "full" | "company" | "owls" | "last" | "gem";
export interface Level { id: LevelId; name: string; /** Points it begins at. */ from: number }
export const LEVELS: readonly Level[] = [
  { id: "full", name: "Full house", from: RULES.least },
  { id: "company", name: "Good company", from: 30 },
  { id: "owls", name: "Night owls", from: 50 },
  { id: "last", name: "Last light on", from: 80 },
  { id: "gem", name: "Hidden gem", from: RULES.gem },
];
export const levelOf = (points: number): Level => LEVELS.findLast((level) => points >= level.from) ?? LEVELS[0]!;

/** So many windows stand for everybody who answered. */
export const CROWD = 256;
/** Lights that are left when the crowd was halved until an answer is worth this much. Yours stays alone only where the level is called so. */
export const lightsAt = (points: number): number => (levelOf(points).from >= 80 ? 1 : Math.max(2, Math.round(CROWD * 2 ** (-points / 10))));

export interface Given {
  points: number;
  /** Others with this answer, and all others who answered here. */
  others: number;
  players: number;
  gem: boolean;
  /** An AI offers it too, and only that kept the points down. */
  ai: boolean;
  /** A sixth answer that is worth less than the other five. */
  spare?: boolean;
}

/** Your window goes on, then all others, starting next door. */
export const YOURS = 260;
export const SPREAD = { from: 400, to: 860 } as const;
/** The first wave. If the server has not answered by then, everything waits here. */
export const START = 980;
/** From one wave to the next. The first ones run, the last ones hesitate: from there on every light counts. */
const GAPS = [0, 270, 250, 230, 210, 200, 215, 260, 330];
/** How long a wave takes: the lamps of one wave go out one after the other within `scatter`, each in `fade`. */
export const WAVE = { scatter: 110, fade: 130 } as const;
/** Without movement: the last picture comes at once. */
export const CALM = 200;

export interface Wave { at: number; /** What the answer is worth so far. */ points: number; /** Windows that stay on. */ lights: number }
export interface Plan {
  level: Level;
  points: number;
  waves: Wave[];
  /** The gem: light comes back from your window through every house. */
  dawn: number | null;
  /** The name of the level. */
  name: number;
  /** Common ones: the house fills again, and everybody is at home. */
  home: number | null;
  /** Everything stands still; only then does the page go on by itself. */
  end: number;
  /** How far the camera went back, 0 (the tower) to 1 (the whole campus). */
  back: number;
  /** The window next door is lit in cold light. */
  ai: boolean;
  calm: boolean;
  words: { line: string; /** A second, smaller one. */ note: string | null };
}

/** With fewer than this many here, how many said it explains no points: those come from what we expect. */
const COUNTED = 20;
/** How many we expect at each level. */
const EXPECTED: Record<LevelId, string> = { full: "many", company: "some", owls: "a few", last: "hardly anyone", gem: "nobody" };
/** One way to say how many: what we expect while few have played, and from then on only what was counted. */
const COUNT = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const count = (n: number) => COUNT[n] ?? String(n), first = (text: string) => text[0]!.toUpperCase() + text.slice(1);
export function wordsFor(given: Given): Plan["words"] {
  const { points, others, players, gem, ai, spare } = given;
  const all = players + 1, mine = others + 1, each = Math.round(all / mine);
  const much = EXPECTED[levelOf(points).id], more = points < 80 ? ` We expect ${much}.` : "";
  const line = players === 0 ? `You are the first one here.${more}`
    : gem ? (others === 0 ? "You are the first to find it." : `${mine} of ${all} found it.`)
    // Early in the day the points say how many will come. "Good company" beside "nobody" needs that word.
    : others === 0 ? (more && players < RULES.estimatedBelow ? `Nobody else yet.${more}` : "Nobody else so far.")
    : all < COUNTED ? `We expect ${much} to say it.`
    : mine / all >= 0.5 ? "More than half say it."
    : others < 10 ? `${first(count(others))} ${others === 1 ? "other says" : "others say"} it.`
    : `About one in ${count(each)} says it.`;
  // One thing beside it, the one that changes what the points are worth.
  const note = ai ? `An AI says it too, so it stops at ${RULES.aiMost}.`
    : spare ? "Not among your best five."
    : players < RULES.estimatedBelow ? "Estimated." : null;
  return { line, note: levelOf(given.points).id === "full" ? ["Warm in here.", note].filter(Boolean).join(" ") : note };
}

export function planFor(given: Given, calm = false): Plan {
  const { points, gem, ai } = given, level = levelOf(points);
  const counted = gem ? RULES.most : points;
  const waves: Wave[] = [];
  for (let k = 0, at = START; k < Math.ceil(counted / 10); k++) {
    at += GAPS[Math.min(k, GAPS.length - 1)]!;
    const now = Math.min(counted, (k + 1) * 10);
    waves.push({ at, points: now, lights: lightsAt(now) });
  }
  // Two lights: yours, and the one of the AI next door.
  if (ai) waves.at(-1)!.lights = 2;
  const last = waves.at(-1)!, quiet = 130 + (counted / RULES.most) ** 2 * 420;
  const settled = last.at + WAVE.scatter + WAVE.fade;
  const dawn = gem ? settled + 420 : null;
  const back = Math.max(0, Math.min(1, (counted - 20) / 65));
  if (calm) return { level, points, waves, dawn: gem ? 0 : null, home: level.id === "full" ? 0 : null, name: CALM, end: CALM, back, ai, calm, words: wordsFor(given) };
  const name = dawn === null ? Math.round(settled + quiet) : dawn + 700;
  return { level, points, waves, dawn, home: level.id === "full" ? name - 60 : null, name, end: name + (gem ? 1500 : level.id === "last" ? 1300 : 640), back, ai, calm, words: wordsFor(given) };
}

export interface Moment { /** Counted so far; 0 before the first wave. */ points: number; lights: number; /** Waves that have begun. */ waves: number; named: boolean; back: number; done: boolean }
const ease = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** Where everything stands at a time. `Infinity` is the end, and what a tap leads to at once. */
export function at(plan: Plan, time: number): Moment {
  if (plan.calm || time >= plan.end) return { points: plan.points, lights: plan.level.id === "gem" ? CROWD : plan.waves.at(-1)!.lights, waves: plan.waves.length, named: plan.calm ? time >= plan.name : true, back: plan.back, done: time >= plan.end };
  const waves = plan.waves.filter((wave) => wave.at <= time).length, now = plan.waves[waves - 1];
  const named = time >= plan.name;
  const first = plan.waves[1]?.at ?? START, last = plan.waves.at(-1)!.at + 300;
  return {
    points: named ? plan.points : (now?.points ?? 0), lights: now?.lights ?? CROWD, waves, named, done: false,
    // Always on the move while lights go out, so that how far it went is only known at the end.
    back: plan.back * ease((time - first) / Math.max(1, last - first)),
  };
}
/** The time to show, when the server is slower than the beginning: it stands at the first wave until the answer is there. */
export const held = (time: number, answered: number | null): number => (answered === null ? Math.min(time, START - 1) : answered <= START - 1 ? time : Math.max(START - 1, time - answered + START - 1));
