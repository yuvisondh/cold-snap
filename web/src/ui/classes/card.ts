import { h, iconButton } from "../dom";
import { clock } from "../format";
import { press } from "../look/parts";
import { ending } from "../faces";
import { spotById } from "../search";
import { leaveAt, type Class } from "./classes";

type Run = () => void;
const room = ({ spot, room }: Class): string => `${spot} ${room}`.trim();
const named = (text: string) => h("b", { "data-name": "" }, text);

/** The next class. Draws only; `swap` is there when another one begins at the same time. */
export function card({ at, now, one, seconds, start, go, swap, hush }: {
  at: number; now: number; one: Class; /** Null until the way is known. */ seconds: number | null; /** Null for where the person stands. */ start: string | null;
  go: Run; swap: { to: Class; run: Run } | null; hush: Run;
}): HTMLElement {
  const leave = seconds === null ? null : leaveAt(at, seconds);
  // Only with the way comes what is known of its end.
  const end = seconds !== null && ending(spotById(one.spot)!, one.room || null);
  return h("div", { class: "stack" },
    h("div", { class: "heading" }, h("h2", { class: "title panel", "data-name": "" }, room(one)), h("span", { class: "figure loud" }, clock(at))),
    h("p", {}, one.course ? named(one.course) : h("b", {}, "Your class"), h("br"),
      ...(leave === null ? [] : [now < leave ? `Leave at ${clock(leave).slice(0, -3)} from ` : "Leave now from ", start ? h("span", { "data-name": "" }, start) : "here", "."]),
      end && h("span", { class: "quiet" }, h("br"), end)),
    h("div", { class: "actions" }, press("Go", { onclick: go }),
      swap && h("button", { type: "button", class: "press second", onclick: swap.run }, h("span", {}, "Or ", h("span", { "data-name": "" }, room(swap.to)))),
      iconButton("Not now", "close", { onclick: hush })));
}
