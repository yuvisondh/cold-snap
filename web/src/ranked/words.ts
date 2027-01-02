/**
 * Does an answer fit? Forgives spelling, plurals, small words and accents, and never guesses between two entries.
 * The same steps in the same order as five-doors-test/score.py, which was tried with 1,400 answers; parity.test.ts compares them.
 * Only `inside` is ours alone: score.py cannot ask the player back.
 */
import type { Group } from "./contract";

export interface Entry {
  /** Ours first, then other spellings and languages. */
  names: string[];
  group: Group;
}

/** What is needed to judge an answer. The server and the page (for past rounds) both have it. */
export interface Key {
  answers: Entry[];
  /** Answers people think of that are wrong, each with its spellings. */
  wrong: string[][];
  /** Words that make no difference, such as "paper". */
  drop: string[];
}

export interface Mark {
  state: "right" | "wrong" | "nothing" | "unsure";
  /** Our words for it. With "unsure": the wrong answer it looks like. */
  entry: string | null;
  /** For the person who decides. */
  note: string;
  /** The spelling was corrected, so the player is asked before it counts. */
  guess: boolean;
  /** The text is not known, but this one answer stands in it as whole words. The player may be asked for it, once a door. */
  inside: string | null;
}

const MARKS = /\p{M}/gu;
/** Some marks (vowel signs of Hindi or Thai) stand beside a letter instead of on it. Only the others sort before a high one. */
const sitsOnLetter = (mark: string): boolean => mark === "\u0345" || !`\u0345${mark}`.normalize("NFD").startsWith("\u0345");

export function plain(text: string): string {
  return text.toLowerCase().replaceAll("ı", "i").replaceAll("ø", "o").replaceAll("ł", "l").replaceAll("đ", "d")
    .normalize("NFKD").replace(MARKS, (mark) => (sitsOnLetter(mark) ? "" : mark)).replaceAll("&", " and ")
    .replace(/[’'`´ʼ]/g, "")
    .replace(/(?:[^\p{L}\p{N}\p{M}]|[\uFE00-\uFE0F\u20E3])+/gu, " ").trim() // the second part: what ends an emoji
    .replace(/([a-z])\1{2,}/g, "$1") // sushiii
    .replace(/(^| )([^ ]{2,}) s(?= |$)/g, "$1$2s");
}

function singular(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ch|sh|x|ss)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

const setOf = (words: string): Set<string> => new Set(words.split(" "));
const EMPTY = setOf("the a an lol kkk rn btw honestly probably obviously more haha hahaha lmao maybe please idk some i think guess");
const FILLER = setOf("we can you with it people at from in of on to my your their his her someone good old new big own proper little before after then really just honestly joking wish could would yard one that this some other for by is are they do does have has get exam");
/** Whoever writes one of these may mean the opposite. */
const NEGATION = setOf("not no never without nor neither none nothing cannot cant dont doesnt didnt isnt arent wasnt werent wont wouldnt couldnt shouldnt hasnt havent hadnt aint");
/** An answer is looked for in texts of at most so many words, so that a list of guesses finds nothing. */
const LOOKED_IN = 8;
const NOTHING = new Set(["", ..."idk dk no none nothing dontknow idontknow pass skip na noidea x".split(" ")]);
const words = (text: string): string[] => plain(text).split(" ").filter(Boolean);

/** What two spellings of the same answer have in common. */
export function keyOf(text: string, drop: ReadonlySet<string> = new Set()): string {
  const all = words(text);
  const kept = all.filter((word) => !EMPTY.has(word) && !drop.has(word));
  return (kept.length ? kept : all).map(singular).join("");
}

/** Letters to add, leave out, change or swap; `most` + 1 when it takes more. */
function distance(a: string[], b: string[], most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2]! + 1);
      row.push(cost);
    }
    if (Math.min(...row) > most) return most + 1;
    before = last;
    last = row;
  }
  return last[b.length]!;
}

const BETWEEN = /\s*(?:,|\/|;|!|\. |(?<![\p{L}\p{N}_])(?:or|and)(?![\p{L}\p{N}_])|\()\s*/u;

/** Prepares a list once and gives the function that marks answers against it. */
export function marker(key: Key): (typed: string) => Mark {
  const drop = new Set(key.drop.map(plain));
  const right = new Map<string, string>();
  const wrong = new Map<string, string>();
  const group = new Map(key.answers.map((answer) => [answer.names[0]!, answer.group]));
  for (const { names } of key.answers) {
    for (const name of names) for (const k of [keyOf(name, drop), keyOf(name)]) if (k && !right.has(k)) right.set(k, names[0]!);
  }
  const mistakes = new Map(key.wrong.toReversed().flatMap((names) => names.map((name) => [name, names[0]!] as const))); // the first row with a name wins
  for (const name of key.wrong.flat()) {
    for (const k of [keyOf(name, drop), keyOf(name)]) if (k && !right.has(k)) wrong.set(k, mistakes.get(name)!);
  }
  const letters = (table: Map<string, string>) => [...table].map(([k, entry]) => ({ k: [...k], entry, ok: table === right }));
  const spelled = [...letters(right), ...letters(wrong)];
  const known = (entry: string): boolean => ["first thought", "common"].includes(group.get(entry)!);
  const only = (entries: Iterable<string>): string | null => { const all = new Set(entries); return all.size === 1 ? [...all][0]! : null; };

  interface Span { from: number; to: number }
  interface Found extends Span { k: string; entry: string; ok: boolean }
  const within = (one: Span, other: Span): boolean => one.from >= other.from && one.to <= other.to;
  /** The answers that stand in these words, right or wrong, one word or several together, and where. Empty words around one are no part of it, because an empty word may be an answer itself. */
  function answersIn(all: string[]): Found[] {
    const found: Found[] = [];
    for (let long = 1; long <= all.length; long++) {
      for (let from = 0, to = long; to <= all.length; from++, to++) {
        const k = keyOf(all.slice(from, to).join(" "), drop), entry = right.get(k) ?? wrong.get(k);
        if (entry && [...k].length > 2 && !found.some((other) => other.k === k && within(other, { from, to }))) found.push({ from, to, k, entry, ok: right.has(k) });
      }
    }
    return found;
  }
  /**
   * The one to ask for. Of an answer inside a longer one only the longer counts. With two beside each other, or one that is
   * known to be wrong, nobody can tell what was meant.
   */
  function insideOf(text: string): string | null {
    const all = words(text);
    if (all.length > LOOKED_IN || all.some((word) => NEGATION.has(word))) return null;
    const found = answersIn(all), whole = found.filter((one) => !found.some((other) => other !== one && within(one, other)));
    return whole.every(({ ok }) => ok) ? only(whole.map(({ entry }) => entry)) : null;
  }

  function judge(typed: string): Omit<Mark, "inside"> {
    const text = typed.trim();
    const k = keyOf(text, drop), letter = [...k];
    const is = (state: Mark["state"], entry: string | null = null, note = "", guess = false) => ({ state, entry, note, guess });
    const corrected = (entry: string) => is("right", entry, "spelling corrected", true);

    if (NOTHING.has(plain(text).replaceAll(" ", "")) && !right.has(k)) return is("nothing");
    const exact = right.get(k) ?? right.get(keyOf(text));
    if (exact) return is("right", exact);
    if (wrong.has(k)) return is("wrong", wrong.get(k)!);

    const parts = text.split(BETWEEN).filter((part) => part.trim());
    if (parts.length > 1) {
      const first = judge(parts[0]!);
      if (first.state === "right") return is("right", first.entry, "more than one answer: the first counts", first.guess);
    }

    const most = letter.length <= 4 ? 0 : letter.length <= 8 ? 1 : 2;
    if (most) {
      let least = most;
      let near: typeof spelled = [];
      for (const other of spelled) {
        if (other.k.length <= 3) continue;
        const d = distance(letter, other.k, most);
        if (d < least) near = [];
        if (d <= least) { least = d; near.push(other); }
      }
      const best = new Map(near.map((other) => [`${other.ok} ${other.entry}`, other]));
      if (best.size === 1) {
        const { entry, ok } = near[0]!;
        return ok ? corrected(entry) : is("unsure", entry, "spelling corrected");
      }
      if (best.size) return is("unsure", null, `near: ${[...best.values()].map((other) => other.entry).sort().slice(0, 3).join(" / ")}`);
    }
    const close = (test: (other: string[], entry: string) => boolean) =>
      only(spelled.filter((other) => other.ok && test(other.k, other.entry) && distance(letter, other.k, 1) === 1).map((other) => other.entry));
    if (letter.length === 3 || letter.length === 4) { // one letter left out of a short word: only for the best known answers
      const short = close((other, entry) => other.length === letter.length + 1 && known(entry));
      if (short) return corrected(short);
    }
    if (letter.length > 3 && letter.length < 6) { // two letters in the wrong order: wroms
      const sorted = letter.toSorted().join();
      const swapped = close((other) => other.length === letter.length && other.toSorted().join() === sorted);
      if (swapped) return corrected(swapped);
    }

    const all = words(text);
    const bare = right.get(keyOf(all.filter((word) => !FILLER.has(word)).join(" "), drop));
    if (bare && all.some((word) => FILLER.has(word))) return is("right", bare, "small words left out");
    const inside = new Set(answersIn(all).filter(({ ok }) => ok).map(({ entry }) => entry));
    return is("unsure", null, inside.size ? `has in it: ${[...inside].sort().slice(0, 3).join(" / ")}` : "");
  }

  return (typed) => {
    const mark = judge(typed);
    return { ...mark, inside: mark.state === "unsure" && mark.entry === null ? insideOf(typed) : null };
  };
}
