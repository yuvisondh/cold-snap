/**
 * Reads a question with its list of right answers from a text file that people write by hand:
 *
 *   question: Name a month of the year
 *   type: Words
 *   hint: In any language.
 *   gems: February
 *
 *   [first thought]
 *   January = jan = janvier
 *   [not right]
 *   Easter
 *
 * The real files are private, because the project on GitHub is public.
 */
import { TYPES, type Group, type Type } from "./contract";
import { ADDED, expected, type Worth } from "./points";
import { keyOf, plain, type Entry, type Key } from "./words";

export type Answer = Entry & Worth;
export interface Question extends Key {
  /** The name of its file, such as "s1-month". */
  list: string;
  /** Every building of this type asks it. */
  type: Type;
  text: string;
  /** From the line "hint:", at most REMARK characters for the player, shown under the question. */
  remark?: string;
  /** What counts, in a sentence, and what to do in doubt. */
  counts: string;
  doubt: string;
  /** A word that it may share with five others, one of each type: then they stay together as one day. See planAhead in api/ranked/days.ts. */
  day: string;
  answers: Answer[];
  /** Taken out of its day by a person, because it was wrong. It counts for nobody. */
  out?: boolean;
  /** Texts that a person has refused before. They are not on the list, and nobody is asked about them again. */
  no?: string[];
}

/** What a list has learned from its earlier days. */
export interface Lesson {
  /** Our words for the answer. */
  answer: string;
  estimate: number;
  /** Spellings a person added. */
  names: string[];
}

const GROUPS: Group[] = ["first thought", "common", "less common", "rare", "general word"];
/** One line of a phone. */
const REMARK = 45;
const cut = (text: string | undefined, at: string): string[] => (text ?? "").split(at).map((part) => part.trim()).filter(Boolean);

/** Throws in plain words when the file cannot be played, because a person has to mend it. */
export function readList(list: string, file: string): Question {
  const fail = (what: string): never => { throw new Error(`${list}: ${what}`); };
  const head: Record<string, string> = {};
  const answers = new Map<string, Answer>();
  const wrong: string[][] = [];
  let part = "";
  for (const line of file.replace(/^\uFEFF/, "").split("\n").map((raw) => raw.trim())) {
    if (!line || line.startsWith("#")) continue;
    const title = /^\[(.+)\]$/.exec(line)?.[1];
    if (title) {
      part = title;
      if (part !== "not right" && !GROUPS.includes(part as Group)) fail(`the group [${part}] does not exist`);
      continue;
    }
    if (!part) {
      const colon = line.indexOf(":");
      if (colon < 0) fail(`this line has no colon: ${line}`);
      head[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
      continue;
    }
    const names = line.split(" = ").map((name) => name.trim()).filter(Boolean);
    if (part === "not right") { wrong.push(names); continue; }
    const known = answers.get(names[0]!);
    answers.set(names[0]!, { names: [...(known?.names ?? []), ...names], group: part as Group, estimate: 0, ai: false, gem: false });
  }
  if (!head.question || !head.type) return fail("it needs a line with question: and one with type:");
  if (!Object.hasOwn(TYPES, head.type)) return fail(`the type "${head.type}" does not exist`);
  const long = [...(head.hint ?? "")].length;
  if (long > REMARK) return fail(`the hint has ${long} characters, ${REMARK} are the most`);
  if (!answers.size) return fail("it has no answers");

  const all = [...answers.values()];
  for (const answer of all) answer.estimate = expected(answer.group, all.filter((other) => other.group === answer.group).length);
  for (const gem of cut(head.gems, ";")) {
    const found = answers.get(gem) ?? fail(`the gem "${gem}" is not the first name of a line`);
    found.gem = true;
  }
  const question: Question = {
    list, type: head.type as Type, text: head.question, counts: head.counts ?? "", doubt: head.doubt ?? "", day: head.day ?? "",
    answers: all, wrong, drop: cut(head.drop, ","), ...(head.hint ? { remark: head.hint } : {}),
  };
  const drop = new Set(question.drop.map(plain));
  for (const pick of cut(head["ai picks"], ";")) {
    const found = find(question, keyOf(pick, drop));
    if (found) found.ai = true;
  }
  return question;
}

/** The answer with this key, as the marking would find it. */
function find(question: Question, key: string): Answer | undefined {
  const drop = new Set(question.drop.map(plain));
  return question.answers.find(({ names }) => names.some((name) => key === keyOf(name, drop) || key === keyOf(name)));
}

/** The list as it is after its earlier days: our students' own numbers, and the answers a person added. */
export function taught(question: Question, lessons: Lesson[]): Question {
  const answers = question.answers.map((answer) => ({ ...answer }));
  for (const { answer, estimate, names } of lessons) {
    const known = answers.find((other) => other.names[0] === answer);
    if (known) { known.estimate = estimate; known.names = [...known.names, ...names]; }
    else answers.push({ names: [answer, ...names], group: "rare", estimate, ai: false, gem: false });
  }
  return { ...question, answers };
}

/** A right answer nobody had thought of, or another spelling of one on the list. */
export const added = (question: Question, typed: string, sameAs: string | null): Question =>
  taught(question, sameAs === null
    ? [{ answer: typed, estimate: ADDED, names: [] }]
    : [{ answer: sameAs, estimate: question.answers.find((answer) => answer.names[0] === sameAs)!.estimate, names: [typed] }]);
