/**
 * Five Doors, the daily round: what the page and the server say to each other.
 *
 * GET    /api/ranked/today              -> Today
 * POST   /api/ranked/player   {}        -> Me      makes a player with a built name and signs in (a cookie the page cannot read)
 * POST   /api/ranked/name     {}        -> Me      draws another name
 * POST   /api/ranked/show     {show}    -> Me      "show me on the big board", true or false
 * GET    /api/ranked/me                 -> Kept    everything we store about this player
 * DELETE /api/ranked/me                 -> {}      forgets this player and signs out
 *
 * POST   /api/ranked/round    {clock}   -> Round   starts today's round. Asked again, it gives the same round: there is one a day
 * GET    /api/ranked/round              -> Round   the same, with the points as they stand now
 * POST   /api/ranked/open     {door}    -> Round   shows the question of the next door and starts its clock
 * POST   /api/ranked/answer   {door, text} -> Reply
 * POST   /api/ranked/hint     {door}    -> Hint
 * POST   /api/ranked/pass     {door}    -> Round   goes on without an answer (the only way on when the clock is off)
 *
 * GET    /api/ranked/board              -> Board       made anew every 15 minutes
 * GET    /api/ranked/rounds             -> Rounds      which past rounds can be played, newest first
 * GET    /api/ranked/rounds/2027-01-15  -> PastRound   only after nine the next morning. "latest" works as a day too
 *
 * Bodies are JSON with that content type. Anything but success is a Trouble. The page never sends points, times or dates.
 * Times are milliseconds left at the moment the server answered, because the player's own clock may be wrong.
 */

/** The rules a page may show. The server uses the same ones. */
export const RULES = {
  doors: 5,
  /** Seconds to read before the clock runs. */
  free: 3,
  seconds: 40,
  /** Seconds after opening the door. */
  hintAfter: 20,
  /** Points: the least and the most for a right answer, the most for one an AI offers, and the hidden gem. */
  least: 10,
  most: 90,
  aiMost: 50,
  gem: 100,
  /** What was first shown never falls below this share of itself. */
  floor: 2 / 3,
  /** Until this many have played, the page says that points are estimated. */
  estimatedBelow: 50,
  /** Longest answer, in characters. */
  text: 60,
  boardMinutes: 15,
  /** A week counts the best four days, a term the best eight weeks. */
  bestDays: 4,
  bestWeeks: 8,
} as const;

/** A date in Calgary, such as "2027-01-15". */
export type Day = string;
/** Milliseconds from the moment the server answered. */
export type Left = number;

export interface Me {
  /** Built by us, never typed: "Quiet Otter 42". */
  name: string;
  /** On the big board? null: never asked. The page asks once, after the first finished round. */
  show: boolean | null;
}

export interface Today {
  day: Day;
  /** Today's five buildings (ids of data/campus/places.json), or null on a day without a round, or one that was cancelled before this player began. */
  buildings: string[] | null;
  /** Until midnight in Calgary. A round begun before may be finished after it. */
  closes: Left;
  /** Until the next day with a round begins; null when none is planned yet. Its buildings stay secret. */
  next: Left | null;
  /** null: not signed in. */
  me: Me | null;
  /** This player's round of today, begun or finished. */
  round: Round | null;
  /** This player's round before that. Final from nine in the morning. */
  before: Round | null;
  /** Where this player stands on the week's and the term's board; null without a final day in it. */
  week: Standing | null;
  term: Standing | null;
}

export interface Standing { place: number; players: number; points: number }

/** One player's round, the same shape while it is played, "so far", and when it is final. */
export interface Round {
  day: Day;
  /** false: played without the clock, with a list of its own on the board. */
  clock: boolean;
  /** Always five, in this player's order. The first is the easy one. */
  doors: Door[];
  /** The door that is open now. */
  open: OpenDoor | null;
  finished: boolean;
  /** false: "so far", the points still move. true: from nine the next morning. */
  final: boolean;
  points: number;
  /** Among players with the same clock setting: those on the last board, and this player. null while the round is played. */
  place: { place: number; players: number } | null;
  together: Together | null;
}

export interface Door {
  /** 1 to 5, in this player's order. */
  door: number;
  building: string;
  /** "out": the question was wrong, so this door counts for nobody. It can happen at any time, also days later. */
  state: "closed" | "open" | "fits" | "nothing" | "out";
  /** null until the door has been opened. */
  question: string | null;
  /** In our words, never as typed. */
  answer: string | null;
  points: number;
  /** What the player saw at the moment of answering. */
  first: number;
  /** How many others gave the same answer, and how many others answered at this door. */
  others: number;
  players: number;
  gem: boolean;
  /** An AI offers this answer too, and only that kept it at `aiMost` points. Told for an answered door alone; false when a past round is played again. */
  aiIdea: boolean;
  /** Whole seconds used, without the free ones. */
  seconds: number;
  /** Only in a final round. */
  after: After | null;
}

/** What the morning shows about one door. */
export interface After {
  /** The gem and how many found it. null: there was none, or this player found it. */
  gem: { answer: string; people: number } | null;
  /** The near miss: the answer that stood just above this player's. */
  beside: { answer: string; points: number } | null;
}

export interface OpenDoor {
  door: number;
  /** Until the free seconds are over; 0 when they are. */
  free: Left;
  /** Until the clock runs out; null without the clock. */
  ends: Left | null;
  /** Until a hint may be asked for; 0 when it may. */
  hint: Left;
}

export type Reply =
  /** It counts, and the door is done. */
  | { kind: "fits"; answer: string; points: number; others: number; players: number; gem: boolean; round: Round }
  /** Not on the list. Try another, as often as the clock allows. */
  | { kind: "again" }
  /** "Do you mean ...?" Yes: send these words as the answer. The clock stood still for a yes. */
  | { kind: "mean"; words: string }
  /** The clock had run out. */
  | { kind: "late"; round: Round }
  /** This door was done before; the first right answer stands. Also when an answer arrives twice, or the door was taken out. */
  | { kind: "already"; round: Round };

/** The first letter of a common answer. */
export interface Hint { letter: string }

/** How much of the lists the campus has found. */
export interface Together {
  found: number;
  of: number;
  /** In the order of `Today.buildings`. */
  doors: { building: string; found: number; of: number }[];
}

export interface Line {
  /** Equal points and equal seconds share a place. */
  place: number;
  /** null: a player who did not ask to be shown. */
  name: string | null;
  points: number;
}

export interface Board {
  /** Changes with every new board; the same number means nothing to redraw. */
  version: number;
  /** Until the next one is made. */
  next: Left;
  /** null on a day without a round. */
  today: DayBoard | null;
  /** The last round that somebody played, usually yesterday's. Final from nine in the morning. */
  before: (DayBoard & { final: boolean; /** One answer for each door that nobody found; empty until final. */ nobody: string[] }) | null;
  /** Best four of the five days, counted from final days. null before the first one. */
  week: LongBoard | null;
  /** Best eight weeks since `from`. A new term begins in January, May and September. */
  term: LongBoard | null;
}

export interface LongBoard { from: Day; lines: Line[]; noClock: Line[] }

export interface DayBoard {
  day: Day;
  /** The first ten with the clock. Same points: less time is better. */
  lines: Line[];
  /** The first ten without the clock. Same points share a place. */
  noClock: Line[];
  players: number;
  together: Together;
  /** Buildings whose question was wrong. The day was counted again without them, and the board says so. */
  out: string[];
}

export interface Rounds { days: Day[] }

/** Groups of the lists: how likely an answer is before anybody has played. */
export type Group = "first thought" | "common" | "less common" | "rare" | "general word";

/** A finished round with its lists, so that the page can play it by itself. */
export interface PastRound {
  day: Day;
  /** true: our own made-up round, shown until the first real one is final. */
  sample: boolean;
  players: number;
  doors: PastDoor[];
  /** Points and seconds of everybody with the clock, best first; points of everybody without. No names. */
  results: [points: number, seconds: number][];
  noClock: number[];
}

export interface PastDoor {
  building: string;
  question: string;
  /** What counted, in a sentence. */
  counts: string;
  players: number;
  answers: PastAnswer[];
  /** Answers people think of that are wrong. */
  wrong: string[][];
  /** Words that make no difference, such as "paper". */
  drop: string[];
  nobody: string | null;
  /** The question was wrong and counts for nobody. Its list is empty. */
  out: boolean;
}

export interface PastAnswer {
  /** Ours first, then other spellings and languages. */
  names: string[];
  group: Group;
  points: number;
  people: number;
  gem: boolean;
}

export interface Kept {
  me: Me;
  /** First and last day here. */
  since: Day;
  last: Day;
  /** Rounds of the last 30 days, and the points of the last year. */
  rounds: Round[];
  points: { day: Day; points: number }[];
}

export type Code =
  /** Made by the page itself: no answer came. */
  | "offline"
  /** The game is not running, or something broke. */
  | "resting"
  /** No round today, or the day is over. */
  | "closed"
  | "signedout"
  /** Too many tries in a short time. */
  | "slow"
  /** A hint before its time. */
  | "early"
  /** No such door, day or address, or a door that cannot be opened yet. */
  | "unknown"
  /** The request was not in the right form, or the answer was too long. */
  | "form";

export interface Trouble { error: Code }
