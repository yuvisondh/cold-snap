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

export const DATABASE = join(FOLDER, "five-doors.sqlite");
