/**
 * The game on this computer. The question lists are private and lie outside git, in <folder>/lists; what is played is
 * kept in <folder>/five-doors.sqlite. The folder is data/private/game, or the one that FIVE_DOORS_DATA names.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readList, type Question } from "../../web/src/ranked";

export const FOLDER = process.env.FIVE_DOORS_DATA ?? join(import.meta.dirname, "../../data/private/game");
export const hasLists = (): boolean => existsSync(join(FOLDER, "lists"));

export const readLists = (folder = join(FOLDER, "lists")): Question[] =>
  readdirSync(folder).filter((name) => name.endsWith(".txt")).sort().map((name) => readList(name.slice(0, -4), readFileSync(join(folder, name), "utf8")));

/** <folder>/not-together.txt: numbers of lists that never share a day, at most one of a line. It may be missing. */
export function readApart(folder = FOLDER): number[][] {
  const file = join(folder, "not-together.txt");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#")).map((line) => {
    if (!/^\d+(\s+\d+)+$/.test(line)) throw new Error(`not-together.txt: "${line}" is no line of list numbers`);
    return line.split(/\s+/).map(Number);
  });
}

export const DATABASE = join(FOLDER, "five-doors.sqlite");
