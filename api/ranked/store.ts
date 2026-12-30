/**
 * Where the daily round is kept. Two makers: `memory.ts` for tests and trying out, `sqlite.ts` for one computer. The
 * hosting step writes a third one; every method here is one short transaction, so it fits a database behind the network.
 *
 * Kept are facts (who answered what, how many did), never points alone, so an old day can be counted again.
 * No address, no place, no device. A door's result never carries a player.
 */
import type { Day, Lesson, Question } from "../../web/src/ranked";

export interface PlayerRow {
  id: string;
  /** What the sign-in knows this person by. On this computer a random number; later a scrambled mail address. */
  person: string;
  name: string;
  show: boolean | null;
  since: Day;
  last: Day;
}

/** The questions of a day, one of each type, by the names of their lists, as they stood when the day was planned. */
export interface DayRow { day: Day; questions: Question[]; final: boolean }

export interface DoorRow {
  opened: number;
  /** How often something was sent. */
  tries: number;
  /** Something real was typed, so this player counts at this door. */
  counted: boolean;
  /** "Do you mean ...?", and when it was asked. */
  offer: { words: string; at: number } | null;
  /** It was asked for an answer that stood inside a longer text. That comes once a door. */
  asked: boolean;
  /** When the door was answered or passed; null while it is open, and when only the clock ended it. */
  ended: number | null;
  answer: string | null;
  seconds: number;
  /** The points shown at the moment of answering. */
  first: number | null;
}

export interface RoundRow {
  id: string;
  player: string;
  day: Day;
  clock: boolean;
  /** Which of the day's questions stands behind this player's first, second ... door. */
  order: number[];
  started: number;
  /** By question, as many as the day has; null until the door is opened. */
  doors: (DoorRow | null)[];
}

/** One answer that was refused, waiting for a person. Forgotten after a week. */
export interface Refused { round: string; question: number; text: string; note: string; at: number; seconds: number }

/** What was given at one door: how many players answered there, and how many gave each answer. */
export interface Tally { players: number; people: Map<string, number> }

/**
 * A finished round of a day that is final. Every door is kept, by question, so that a wrong question can be taken out
 * long after the round itself is forgotten. `points` and `seconds` are the sums of the best ones, as many as count.
 */
export interface ScoreRow { day: Day; player: string; clock: boolean; doors: [points: number, seconds: number][]; points: number; seconds: number }

/** What a list keeps for its next day. `no`: a text that a person refused, so nobody is asked again. */
export type LessonRow = Partial<Lesson> & { answer: string; no?: boolean };

export interface Store {
  // Players
  /** false: the name is taken. */
  addPlayer(row: PlayerRow): Promise<boolean>;
  player(id: string): Promise<PlayerRow | null>;
  playerOf(person: string): Promise<PlayerRow | null>;
  /** false: the name is taken, and nothing has changed. */
  changePlayer(id: string, change: Partial<Pick<PlayerRow, "name" | "show" | "last">>): Promise<boolean>;
  /** The names of those who asked to be shown. */
  shown(ids: string[]): Promise<Map<string, string>>;
  /** Player, sessions, rounds and refused answers go; scores stay without an owner. Counts of answers stay: they name nobody. */
  forget(id: string): Promise<void>;
  addSession(token: string, player: string, until: number): Promise<void>;
  /** The player behind a token that is still valid. */
  session(token: string, now: number): Promise<string | null>;

  // Days
  /** false: that day is planned already. */
  addDay(row: DayRow): Promise<boolean>;
  day(day: Day): Promise<DayRow | null>;
  /** Days that are not final, oldest first: yesterday until nine, today, and the ones ahead. */
  pending(): Promise<Day[]>;
  /** The newest day with a round before this one. */
  dayBefore(day: Day): Promise<Day | null>;
  /** Which lists were used when. */
  used(): Promise<{ list: string; day: Day }[]>;
  replaceQuestion(day: Day, question: number, to: Question): Promise<void>;
  /** Two days that nobody has played change their questions with each other, in one step. */
  exchange(one: Day, two: Day): Promise<void>;

  // Rounds
  /** Keeps the first round of a player and day, and gives the one that is kept. */
  begin(row: RoundRow): Promise<RoundRow>;
  round(player: string, day: Day): Promise<RoundRow | null>;
  roundsOf(player: string): Promise<RoundRow[]>;
  rounds(day: Day): Promise<RoundRow[]>;
  /**
   * The first opening counts. Nothing happens if a door that is not among the `known` ones was opened too: another page was
   * faster, and two questions must never be open at once.
   */
  open(round: string, question: number, at: number, known: number[]): Promise<void>;
  /**
   * Something was sent that does not count (yet). `real`: the player counts at this door from now on. An offer that comes
   * `once` stands only if the door was not `asked` before, or if the same words are on offer now; looked at and written in one
   * step, because many texts may arrive at the same moment. Gives whether there is an offer now.
   */
  attempt(round: string, question: number, what: { real: boolean; offer: DoorRow["offer"]; once: boolean; refused: Omit<Refused, "round" | "question"> | null }): Promise<boolean>;
  /**
   * Ends a door, once. With an answer it is counted in the same step, and the counts at that moment come back, this
   * player included. null: the door had ended before, and nothing has changed.
   * `offered`: a yes to the "Do you mean ...?" of that moment, so the text it was asked for needs no person any more.
   */
  end(round: string, question: number, how: { at: number; answer: string | null; seconds: number; offered?: number }): Promise<{ people: number; players: number } | null>;
  setFirst(round: string, question: number, points: number): Promise<void>;
  /** Counts for some answers of a day, in the order asked. */
  counts(day: Day, picks: { question: number; answer: string }[]): Promise<{ people: number; players: number }[]>;
  tally(day: Day): Promise<Tally[]>;

  // The morning
  refused(day: Day): Promise<Refused[]>;
  /** Forgets one text at one door, once a person has decided. */
  decided(day: Day, question: number, texts: string[]): Promise<void>;
  /** Gives a round another answer at a door and moves the counts with it. */
  regive(round: string, question: number, how: { answer: string; at: number; seconds: number }): Promise<void>;
  lessons(list: string): Promise<LessonRow[]>;
  teach(list: string, rows: LessonRow[]): Promise<void>;
  /** Replaces the scores of a day, closes it, and drops what is older than we promised. */
  finish(day: Day, scores: ScoreRow[], keep: { rounds: Day; refused: Day; scores: Day; pastRounds: number; now: number }): Promise<void>;
  /** From one day to another, both included. */
  scores(from: Day, to: Day): Promise<ScoreRow[]>;
  scoresOf(player: string): Promise<ScoreRow[]>;

  // Files made from the rows above. "round/<day>" is what everybody may read; "board", "standings" and "told" (what the evening has said once) hold more than the page gets
  file(name: string): Promise<string | null>;
  putFile(name: string, text: string): Promise<void>;
  /** Names of the files that begin so, last in the alphabet first. */
  files(prefix: string): Promise<string[]>;

  /** Counts one try under a key and gives how many there were in that time. */
  count(key: string, seconds: number, now: number): Promise<number>;
}
