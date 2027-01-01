import { h } from "./dom";
import type { Kind } from "./look/parts";
import type { Spot } from "./search";
import { isDark } from "./sky";
import { now, outside } from "./state";
import { isSnowy } from "./words";

/** Every place has two small pictures from our own campus, taken by qa/pictures.mjs. They load when a list or a card shows them. */
export type Season = "july" | "snow";
export const season = (): Season => { const weather = outside(); return weather && isSnowy(weather) ? "snow" : "july"; };
/** MacKimmie Tower is the one that shows its lit windows after dark. */
const LIT = new Set(["MT"]);
/** The seven wings of the Varsity Courts look alike, so one picture stands for all of them. */
const shared = (id: string): string => (/^VC[A-G]$/.test(id) ? "VC" : id);
export const picture = (id: string, when: Season, dark = false): string => `/pictures/${shared(id)}${dark && LIT.has(id) ? "-night" : ""}-${when}.webp`;
/** The wide ones on the two ways in of the first page: the campus on foot, and the last lights of the evening. */
export const entrance = (way: "explore" | "ranked", when: Season): string => `/start/${way}-${when}.webp`;
/** Shows a picture only once it is there. Until then the plain colour of its card has to do, and a card whose picture cannot be had is plain and dark. */
export function appear(image: HTMLImageElement): HTMLImageElement {
  image.classList.add("late");
  image.addEventListener("load", () => { image.classList.add("there"); image.classList.remove("missing"); });
  image.addEventListener("error", () => { image.classList.add("missing"); image.classList.remove("there"); });
  return image;
}
/** The same as an element. It says nothing that does not stand beside it in words. */
export const shot = (id: string): HTMLImageElement => appear(h("img", { src: picture(id, season(), isDark(now())), alt: "", decoding: "async" }));

const BY_USE: Record<Spot["use"], Kind | undefined> = {
  library: "words", arts: "making", residence: "home", athletics: "body", food: "people", services: "making", academic: "words", transit: undefined,
};
/** What people do in a classroom building differs from one to the next. */
const BY_ID: Record<string, Kind> = {
  BI: "nature", EEEL: "nature", ES: "nature", SA: "nature", SB: "nature", ST: "nature",
  CCIT: "making", ENA: "making", ENB: "making", ENC: "making", END: "making", ENE: "making", ENF: "making", ENG: "making", ICT: "making", MS: "making", TRB: "making",
  CC: "people", CDC: "people", MTH: "people", PF: "people", SH: "people", SS: "people",
};
/** The colour a place has on its card. */
export const kindOf = ({ id, use }: Spot): Kind | undefined => BY_ID[id] ?? BY_USE[use];
