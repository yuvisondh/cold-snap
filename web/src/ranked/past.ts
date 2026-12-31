/** A finished round, as everybody may read it: what the morning shows about one door, where somebody stands, and playing it again. */
import { RULES, type After, type Hint, type PastDoor, type PastRound, type Reply, type Round, type Together } from "./contract";
import { justAbove, summed } from "./points";
import { RankedError, type Play } from "./play";
import { marker } from "./words";

const FREE = RULES.free * 1000;
/** The clock forgives this much of a slow connection. */
export const GRACE = 1000;
/** A yes to "Do you mean ...?" counts from the moment of the question, if it comes within this time. */
export const YES = 6000;
/** When the clock of a door runs out. */
export const endOfClock = (opened: number): number => opened + FREE + RULES.seconds * 1000;
/** Whole seconds, without the free ones. */
export const secondsUsed = (opened: number, at: number): number => Math.max(0, Math.floor((at - opened) / 1000) - RULES.free);

/** Whether a round has a place: as many doors are done as count, or all that were not taken out. */
export const enough = (done: number, left: number): boolean => done >= Math.min(RULES.counts, left);

/** The gem, unless the player had it, and the answer that stood just above the player's. */
export function afterwards({ answers, out }: PastDoor, answer: string | null): After | null {
  if (out) return null;
  const gems = answers.filter((other) => other.gem);
  const gem = gems.some((other) => other.names[0] === answer) ? undefined : (gems.find((other) => other.people > 0) ?? gems[0]);
  const others = answers.filter((other) => !other.gem || other.names[0] === answer);
  const mine = others.findIndex((other) => other.names[0] === answer);
  const beside = mine < 0 ? null : justAbove(others, mine);
  return { gem: gem ? { answer: gem.names[0]!, people: gem.people } : null, beside: beside && { answer: beside.names[0]!, points: beside.points } };
}

export function foundIn(past: PastRound): Together {
  const doors = past.doors.map(({ type, answers }) => ({ type, found: answers.filter((answer) => answer.people > 0).length, of: answers.length }));
  return { found: doors.reduce((sum, door) => sum + door.found, 0), of: doors.reduce((sum, door) => sum + door.of, 0), doors };
}

/** How many did better. */
export const ahead = (results: [points: number, seconds: number][], points: number, seconds: number, clock: boolean): number =>
  results.filter(([sum, time]) => sum > points || (clock && sum === points && time < seconds)).length;

/**
 * Plays a finished round again without the server: the page judges by itself, by the same rules, and nothing is counted.
 * The place at the end is where this player would have stood.
 */
export function practice(past: PastRound, clock: boolean, now: () => number = Date.now): Play {
  interface Row { opened: number; offer: { words: string; at: number } | null; /** Asked for an answer inside a longer text. */ asked: boolean; done: boolean; answer: string | null; seconds: number }
  const rows: (Row | null)[] = past.doors.map(() => null);
  const marks = past.doors.map((door) => marker(door));
  const isOver = (row: Row): boolean => row.done || (clock && now() > endOfClock(row.opened) + GRACE);
  const nowOf = (row: Row): number => (clock ? Math.min(now(), endOfClock(row.opened)) : now());
  const isDone = (door: number): boolean => past.doors[door]!.out || (!!rows[door] && isOver(rows[door]));
  const entryOf = (door: number, answer: string) => past.doors[door]!.answers.find((other) => other.names[0] === answer)!;
  const rowOf = (door: number): Row => { const row = rows[door - 1]; if (!row) throw new RankedError("unknown"); return row; };

  function fits(door: number, row: Row, answer: string, when: number): Reply {
    Object.assign(row, { done: true, answer, seconds: secondsUsed(row.opened, when) });
    const { points, people, gem } = entryOf(door - 1, answer);
    return { kind: "fits", answer, points, others: people, players: past.doors[door - 1]!.players, gem, round: view() };
  }

  function view(): Round {
    const { points: sum, seconds, counts } = summed(past.doors.map((door, i) => {
      const row = rows[i];
      return door.out ? null : row?.answer ? { points: entryOf(i, row.answer).points, seconds: row.seconds } : { points: 0, seconds: RULES.seconds };
    }));
    const doors = past.doors.map((door, i) => {
      const row = rows[i], given = row?.answer ? entryOf(i, row.answer) : null, points = given?.points ?? 0;
      return {
        door: i + 1, type: door.type,
        state: door.out ? "out" as const : !row ? "closed" as const : given ? "fits" as const : isOver(row) ? "nothing" as const : "open" as const,
        question: row ? door.question : null, remark: (row && door.remark) ?? null, answer: row?.answer ?? null, points, counts: !!given && counts[i]!, first: points, others: given?.people ?? 0, players: given ? door.players : 0,
        gem: given?.gem ?? false, aiIdea: false, seconds: row?.seconds ?? 0, after: row && isOver(row) ? afterwards(door, row.answer) : null,
      };
    });
    const open = doors.find((door) => door.state === "open"), row = open && rows[open.door - 1]!;
    const finished = rows.every((_, i) => isDone(i));
    const left = past.doors.flatMap((door, i) => (door.out ? [] : [i])), placed = enough(left.filter(isDone).length, left.length);
    const results = clock ? past.results : past.noClock.map((points): [number, number] => [points, 0]);
    return {
      day: past.day, clock, doors, finished, final: true, points: sum,
      open: row ? {
        door: open.door, free: Math.max(0, row.opened + FREE - now()), hint: Math.max(0, row.opened + RULES.hintAfter * 1000 - now()),
        ends: clock ? Math.max(0, endOfClock(row.opened) - now()) : null,
      } : null,
      place: placed && results.length ? { place: ahead(results, sum, seconds, clock) + 1, players: results.length + 1 } : null,
      together: placed ? foundIn(past) : null,
    };
  }

  return {
    async round() { return view(); },
    async open(door) {
      if (!past.doors[door - 1] || rows.some((row, i) => row && i !== door - 1 && !isDone(i))) throw new RankedError("unknown");
      if (!past.doors[door - 1]!.out) rows[door - 1] ??= { opened: now(), offer: null, asked: false, done: false, answer: null, seconds: 0 };
      return view();
    },
    async answer(door, text): Promise<Reply> {
      if ([...text].length > RULES.text) throw new RankedError("form");
      if (past.doors[door - 1]?.out) return { kind: "already", round: view() };
      const row = rowOf(door);
      if (row.done) return { kind: "already", round: view() };
      if (isOver(row)) return { kind: "late", round: view() };
      const when = nowOf(row), { state, entry, guess, inside } = marks[door - 1]!(text);
      if (state === "right" && !guess) return fits(door, row, entry!, when);
      const words = guess ? entry : row.asked && inside !== row.offer?.words ? null : inside;
      row.asked ||= !guess && words !== null;
      row.offer = words === null ? null : { words, at: when };
      return words === null ? { kind: "again" } : { kind: "mean", words };
    },
    async mean(door, yes): Promise<Reply> {
      if (past.doors[door - 1]?.out) return { kind: "already", round: view() };
      const row = rowOf(door), { offer } = row;
      if (row.done) return { kind: "already", round: view() };
      const still = yes && offer !== null && now() <= offer.at + YES;
      if (!still && isOver(row)) return { kind: "late", round: view() };
      if (yes && offer) return fits(door, row, offer.words, still ? offer.at : nowOf(row));
      row.offer = null;
      return { kind: "again" };
    },
    async hint(door): Promise<Hint> {
      const row = rowOf(door);
      if (isOver(row)) throw new RankedError("unknown");
      if (now() < row.opened + RULES.hintAfter * 1000) throw new RankedError("early");
      const best = past.doors[door - 1]!.answers.filter((other) => other.group !== "general word").sort((a, b) => a.points - b.points)[0]!;
      return { letter: [...best.names[0]!][0]!.toUpperCase() };
    },
    async pass(door) {
      if (past.doors[door - 1]?.out) return view();
      const row = rowOf(door);
      if (!isOver(row)) row.done = true;
      return view();
    },
  };
}
