import { h } from "./dom";
import type { Kind } from "./look/parts";
import type { Spot } from "./search";
import { outside } from "./state";
import { isSnowy } from "./words";

/** Every place has two small pictures from our own campus, taken by qa/pictures.mjs. They load when a list or a card shows them. */
export type Season = "july" | "snow";
export const season = (): Season => { const weather = outside(); return weather && isSnowy(weather) ? "snow" : "july"; };
export const picture = (id: string, when: Season = season()): string => `/pictures/${id}-${when}.webp`;
/** The same as an element. What it shows stands beside it in words, and without a connection those have to do. */
export const shot = (id: string): HTMLImageElement => h("img", { src: picture(id), alt: "", decoding: "async", onerror: (e: Event) => (e.currentTarget as Element).remove() });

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
