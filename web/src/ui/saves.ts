import { openPassport, openSave } from "../game";
import { day } from "./format";

/** What the visitor has done, kept in this browser by the game module. */
export const save = openSave();
export const passport = openPassport(save);

export function stampOf(placeId: string): string | null {
  const stamp = save.stamps.find((s) => s.placeId === placeId);
  return stamp ? day(stamp.at) : null;
}
