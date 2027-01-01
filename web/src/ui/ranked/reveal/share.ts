/** What a finished round looks like in a message: one row for each question, one square for each level up to yours, and its name. No answers. */
import type { Door } from "../../../ranked/contract";
import { LEVELS, levelOf } from "./timeline";

type Done = Pick<Door, "state" | "points" | "gem">;
const DARK = "⬛", LIT = "🟨", GEM = "🌟", NONE = "▫️ No answer";

/** At most five squares, so that a row and its name fit into one line of a message on a phone. */
export function rowFor({ state, points, gem }: Done): string {
  if (state !== "fits") return NONE;
  const level = levelOf(gem ? LEVELS.at(-1)!.from : points);
  return `${DARK.repeat(LEVELS.indexOf(level))}${gem ? GEM : LIT} ${level.name}`;
}
export const shareText = (doors: Done[], points: number, day: string): string =>
  [`Cold Snap, ${day}`, `${points} points`, "", ...doors.filter((door) => door.state !== "out").map(rowFor)].join("\n");
