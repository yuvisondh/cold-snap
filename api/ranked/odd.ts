/**
 * Entries that a person should look at in the evening, because they are unlikely for somebody alone with a keyboard.
 * Nothing of it is stored, shown to a player or taken from anybody's points: it is worked out when the owner asks, and
 * there is always a harmless reason too. The limits are guesses until real students have played.
 */
import { addDays, learned, type Day } from "../../web/src/ranked";
import { answerOf, scoresOfDay } from "./days";
import type { RoundRow, Store } from "./store";

export type Odd =
  /** Read, thought of and typed faster than a hand can. `seconds` is the fastest one. */
  | { kind: "fast"; name: string; doors: number; answer: string; seconds: number }
  /** Players with the same unlikely answers, at `doors` doors or more, at nearly the same time. */
  | { kind: "alike"; names: string[]; doors: number; minutes: number }
  /** Far more points than in any earlier round. */
  | { kind: "jump"; name: string; points: number; best: number }
  /** One rare answer from many players within an hour. */
  | { kind: "wave"; question: number; answer: string; people: number };

const SECOND = 1000, MINUTE = 60 * SECOND;
/** A second to read, then twelve letters a second: more than the fastest typists. At two doors, once can be luck. */
const FAST = { read: SECOND, letters: 12, doors: 2 };
/** The chance that two strangers agree this often is below one in a hundred thousand. */
const ALIKE = { within: 10 * MINUTE, doors: 3, chance: 1e-5 };
const JUMP = { earlier: 5, days: 30, points: 100 };
/** Rare: at most two in a hundred should say it. */
const WAVE = { within: 60 * MINUTE, people: 10, rare: 0.02, times: 5 };

export async function odd(store: Store, day: Day, now: number): Promise<Odd[]> {
  const row = (await store.day(day))!;
  const rounds = await store.rounds(day);
  const nameOf = async (id: string): Promise<string> => (await store.player(id))?.name ?? "somebody";
  /** The answers that count, with the moment they were typed. */
  const given = (round: RoundRow) => row.questions.map((question, q) => {
    const door = round.doors[q];
    return door?.answer && !question.out ? { entry: answerOf(question, door.answer), answer: door.answer, took: door.ended! - door.opened, at: door.ended! } : null;
  });
  const players = rounds.map((round) => ({ id: round.player, doors: given(round) }));
  const marks: Odd[] = [];

  for (const { id, doors } of players) {
    const fast = doors.filter((door) => door !== null)
      .filter(({ entry, took }) => took < FAST.read + (Math.min(...entry.names.map((name) => name.length)) / FAST.letters) * SECOND)
      .sort((a, b) => a.took - b.took);
    if (fast.length >= FAST.doors) marks.push({ kind: "fast", name: await nameOf(id), doors: fast.length, answer: fast[0]!.answer, seconds: fast[0]!.took / SECOND });
  }

  /** How likely the answer was: our guess, bettered by what people said who were not at the door in the same minutes. */
  const likely = (q: number, { answer, entry, at }: { answer: string; entry: { estimate: number }; at: number }): number => {
    const others = players.flatMap(({ doors }) => doors[q] ?? []).filter((door) => Math.abs(door.at - at) > ALIKE.within);
    return learned(entry.estimate, others.filter((door) => door.answer === answer).length, others.length);
  };
  const tables: { who: Set<number>; doors: number; apart: number }[] = [];
  for (const [i, one] of players.entries()) for (let j = i + 1; j < players.length; j++) {
    const same = one.doors.flatMap((mine, q) => {
      const theirs = players[j]!.doors[q];
      return mine && theirs && mine.answer === theirs.answer && Math.abs(mine.at - theirs.at) <= ALIKE.within ? [{ q, mine, apart: Math.abs(mine.at - theirs.at) }] : [];
    });
    if (same.length < ALIKE.doors || same.reduce((chance, { q, mine }) => chance * likely(q, mine), 1) >= ALIKE.chance) continue;
    const apart = Math.max(...same.map((door) => door.apart));
    // Friends of friends sit at one table, so ten of them are one line and not forty-five.
    const table = tables.find(({ who }) => who.has(i) || who.has(j)) ?? tables[tables.push({ who: new Set(), doors: same.length, apart }) - 1]!;
    table.who.add(i).add(j);
    table.doors = Math.min(table.doors, same.length);
    table.apart = Math.max(table.apart, apart);
  }
  for (const { who, doors, apart } of tables) marks.push({ kind: "alike", names: await Promise.all([...who].map((i) => nameOf(players[i]!.id))), doors, minutes: Math.max(1, Math.ceil(apart / MINUTE)) });

  for (const question of row.questions.keys()) {
    const all = players.flatMap(({ doors }) => doors[question] ?? []).sort((a, b) => a.at - b.at);
    for (const [answer, same] of Map.groupBy(all.filter(({ entry }) => entry.estimate <= WAVE.rare), (door) => door.answer)) {
      let most = 0;
      for (const [i, first] of same.entries()) {
        const during = (doors: typeof all) => doors.filter(({ at }) => at >= first.at && at <= first.at + WAVE.within).length;
        const people = during(same.slice(i));
        if (people >= WAVE.people && people >= WAVE.times * first.entry.estimate * during(all)) most = Math.max(most, people);
      }
      if (most) marks.push({ kind: "wave", question, answer, people: most });
    }
  }

  const earlier = Map.groupBy(await store.scores(addDays(day, -JUMP.days), addDays(day, -1)), (score) => score.player);
  for (const { player, points, clock } of await scoresOfDay(store, row, now)) {
    const before = (earlier.get(player) ?? []).filter((score) => score.clock === clock).map((score) => score.points);
    const best = Math.max(...before);
    if (before.length >= JUMP.earlier && points > best + JUMP.points) marks.push({ kind: "jump", name: await nameOf(player), points, best });
  }
  return marks;
}
