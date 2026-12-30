import { h } from "./dom";

/** Boxes that only screen readers notice. What comes into the first is read when they have finished their sentence, the second at once. */
export const polite = h("div", { class: "reader", role: "status" });
export const urgent = h("div", { class: "reader", role: "alert" });

/** Milliseconds a line needs in its box before a screen reader has surely taken it up. A guess on the safe side. */
const TAKEN = 1000;
let lines: { text: string; at: number }[] = [];
const waiting = new Map<HTMLElement, ReturnType<typeof setTimeout>>();

/** Read aloud by screen readers. A line that follows closely on another comes after it, not in its place. */
export function say(text: string, urgently = false): void {
  if (urgently) return put(urgent, text);
  const at = Date.now();
  lines = [...lines.filter((l) => Math.abs(at - l.at) < TAKEN && l.text !== text), { text, at }];
  put(polite, lines.map((l, i) => (i + 1 < lines.length && !/[.!?]$/.test(l.text) ? `${l.text}.` : l.text)).join(" "));
}

function put(box: HTMLElement, text: string): void {
  clearTimeout(waiting.get(box));
  // The same text twice in a row is only read again when the box was emptied.
  box.textContent = "";
  waiting.set(box, setTimeout(() => { box.textContent = text; }, 50));
}
