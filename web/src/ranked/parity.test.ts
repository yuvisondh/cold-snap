/**
 * The rules here and five-doors-test/score.py must agree: the same marks and the same points, on every private list and on
 * the example of the test week. Skipped where the private folder does not hold lists/, score.py and example/.
 * Nothing private is written here, and a failure shows numbers of lines, not answers.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { FOLDER, readLists } from "../../../api/ranked/local";
import { seeded } from "../world/random";
import { marker, pointsFor, type Question } from "./index";

const EXAMPLE = join(FOLDER, "example/answers-example.xlsx");
const ready = ["lists", "score.py", "example/answers-example.xlsx"].every((name) => existsSync(join(FOLDER, name)));

const PYTHON = `
import importlib.util, json, math, os, re, sys
folder, example, out = sys.argv[1:4]
spec = importlib.util.spec_from_file_location("score", os.path.join(folder, "score.py"))
score = importlib.util.module_from_spec(spec); spec.loader.exec_module(score)
score.HERE = folder
lists = score.lists()
asked = json.load(sys.stdin)
marks = {q.id: [score.mark(q, t) for t in asked["texts"][q.id]] for q in lists.values()}
answers = {q.id: {e: [q.est[e], e in q.ai, e in q.gems] for e in q.group} for q in lists.values()}
points = [score.points(*row) for row in asked["points"]]
title = score.read_table(example)[0]
for q in lists.values(): q.head["day"] = "1" if q.head["question"] in title else ""  # on whichever day they stand now
qs = [q for q in lists.values() if q.head.get("day") == "1"]
people, _ = score.read_answers(example, qs)
score.lists = lambda: lists
score.HERE = out
stdout, sys.stdout = sys.stdout, open(os.devnull, "w")
score.day("1", example)
sys.stdout = stdout
result = open(os.path.join(out, "result-day1.txt"), encoding="utf-8").read()
paid = {m.group(1): json.loads(m.group(2)) for m in re.finditer(r"^ *\\d+\\. +\\d+  (.+?)  (\\[.*?\\])", result, re.M)}
json.dump(dict(marks=marks, answers=answers, points=points, day=[q.id for q in qs], people=[dict(answers=[str(a) for a in p["answers"]], points=paid[p["name"]]) for p in people]), sys.stdout)
`;

/** Python needs long for a mistyped answer, so only one name in four is mistyped. 1 compares them all. */
const EVERY = 4;

/** Every name on the list, and what hurried hands make of some. */
function typed(question: Question, random: () => number): string[] {
  const names = [...question.answers.flatMap((answer) => answer.names), ...question.wrong.flat()];
  const pick = (n: number) => Math.floor(random() * n);
  const mistakes = names.filter((_, n) => n % EVERY === 0).map((name) => {
    const letters = [...name], i = pick(letters.length), other = names[pick(names.length)]!;
    switch (pick(9)) {
      case 0: return letters.toSpliced(i, 1).join("");
      case 1: return letters.toSpliced(i, 0, "abcdefghijklmnopqrstuvwxyz"[pick(26)]!).join("");
      case 2: return letters.toSpliced(i, 1, "aeiourstln"[pick(10)]!).join("");
      case 3: return letters.toSpliced(i, 2, letters[i + 1] ?? "", letters[i]!).join("");
      case 4: return `${name.toUpperCase()}S`;
      case 5: return `probably my ${name}, or ${other}`;
      case 6: return `${name} and ${other}`;
      case 7: return `the ${name} that people have`;
      default: return `${letters.slice(0, i).join("")} ${letters.slice(i).join("")}!!`;
    }
  });
  return [...names, ...mistakes, "", "idk", "I don't know", "x", "???", "🙂", "नमस्ते", "مرحبا", "สวัสดี", "你好", "ＨＥＬＬＯ", "½ of it", "Ünïcödé", "ß", "İstanbul"];
}

describe.skipIf(!ready)("score.py and the rules of the game", () => {
  test("give the same marks and the same points", () => {
    const lists = readLists();
    const random = seeded(2027);
    const texts = Object.fromEntries(lists.map((question) => [question.list, typed(question, random)]));
    const points = Array.from({ length: 4000 }, () => {
      const players = Math.floor(random() ** 2 * 500), same = Math.floor(random() ** 3 * (players + 1));
      return [random() ** 3 / 2 + 0.0005, same, players, random() < 0.3, random() < 0.3] as const;
    });
    const out = mkdtempSync(join(tmpdir(), "five-doors-"));
    let theirs: {
      marks: Record<string, [string, string | null, string][]>; answers: Record<string, Record<string, [number, boolean, boolean]>>; points: number[];
      day: string[]; people: { answers: string[]; points: number[] }[];
    };
    try {
      theirs = JSON.parse(execFileSync("python3", ["-B", "-c", PYTHON, FOLDER, EXAMPLE, out], { input: JSON.stringify({ texts, points }), encoding: "utf8", maxBuffer: 1 << 26 }));
    } finally {
      rmSync(out, { recursive: true });
    }

    expect(points.map(([estimate, same, players, ai, gem]) => pointsFor({ estimate, ai, gem }, same, players))).toEqual(theirs.points);

    const different: string[] = [];
    let compared = 0;
    for (const question of lists) {
      const mark = marker(question);
      texts[question.list]!.forEach((text, i) => {
        const { state, entry, note } = mark(text), [state2, entry2, note2] = theirs.marks[question.list]![i]!;
        compared++;
        if (state !== state2 || entry !== entry2 || note !== note2) different.push(`${question.list.slice(0, 2)} text ${i}: ${state}, theirs ${state2}`);
      });
      for (const { names, estimate, ai, gem } of question.answers) {
        const [estimate2, ai2, gem2] = theirs.answers[question.list]![names[0]!]!;
        if (Math.abs(estimate - estimate2) > 1e-12 || ai !== ai2 || gem !== gem2) different.push(`${question.list.slice(0, 2)}: an answer is worth something else`);
      }
      expect(question.answers.length).toBe(Object.keys(theirs.answers[question.list]!).length);
    }
    expect(different).toEqual([]);
    expect(compared).toBeGreaterThan(5000);

    // The example: twenty invented students, five answers each.
    const day = theirs.day.map((id) => lists.find((question) => question.list === id)!);
    const given = theirs.people.map((person) => person.answers.map((text, i) => marker(day[i]!)(text)));
    const mine = given.map((marks) => marks.map(({ state, entry }, i) => {
      if (state !== "right") return 0;
      const same = given.filter((other) => other[i]!.state === "right" && other[i]!.entry === entry).length;
      const players = given.filter((other) => other[i]!.state !== "nothing").length;
      return pointsFor(day[i]!.answers.find((answer) => answer.names[0] === entry)!, same - 1, players - 1);
    }));
    expect(mine).toEqual(theirs.people.map((person) => person.points));
    expect(mine.length).toBe(20);
    expect(lists.length).toBeGreaterThanOrEqual(30);
  }, 60_000);

  test("no real question stands in our files, which everybody can read on GitHub", () => {
    const folders = [import.meta.dirname, join(import.meta.dirname, "../../../api/ranked")];
    const ours = folders.flatMap((folder) => readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8").toLowerCase()));
    const told = readLists().filter(({ list, text }) => ours.some((file) => file.includes(text.toLowerCase()) || file.includes(list.toLowerCase())));
    expect(told.map(({ list }) => list.slice(0, 2))).toEqual([]);
  });
});
