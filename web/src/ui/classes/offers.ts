import { SPOTS } from "../search";

/** Where the classes are kept on the device. Here, because asking for them must not load the rest. */
export const KEY = "cold-snap-classes";
export const hasClasses = (): boolean => { try { return localStorage.getItem(KEY) !== null; } catch { return false; } };

/** Whether what somebody types into the search is about classes: a word for them, a course, or a room as long as no class is kept. */
export function offers(text: string, room: boolean, kept: boolean): boolean {
  const course = /^([a-z]{3,4}) ?\d{3}$/i.exec(text.trim());
  return /^(my )?(class(es)?|time ?table|schedule|courses?)$/i.test(text.trim()) || (!!course && !SPOTS.some(({ id }) => id === course[1]!.toUpperCase())) || (room && !kept);
}
