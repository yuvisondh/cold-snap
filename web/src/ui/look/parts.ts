import { h, icon, type Child, type Icon } from "../dom";

/** The shared parts of the look, as elements. What they look like stands in look.css. */

type Props = Parameters<typeof h>[1];
/** The six kinds of buildings, each with its colour. */
export type Kind = "words" | "people" | "home" | "making" | "nature" | "body";

/** Something to press. The gold one is for the one thing that matters on a page, `second` for everything beside it. */
export const press = (label: string, props: Props & { second?: boolean; small?: boolean; glyph?: Icon } = {}): HTMLButtonElement => {
  const { second, small, glyph, ...rest } = props;
  return h("button", { type: "button", class: `press${second ? " second" : ""}${small ? " small" : ""}`, ...rest }, glyph ? icon(glyph) : null, h("span", {}, label));
};

/** The small line over a title: what kind of thing it is, and beside it one fact. */
export const over = (what: string, fact?: string): HTMLElement => h("p", { class: "over" }, h("span", {}, what), fact ? h("i", {}, fact) : null);

/** A picture with its name, what kind of place it is and one fact, such as how far. The picture says nothing the name does not, so it is not read aloud. */
export const card = (name: string, picture: string, props: Props & { kind?: Kind; what?: string; fact?: string } = {}, ...more: Child[]): HTMLButtonElement => {
  const { kind, what, fact, ...rest } = props;
  return h("button", { type: "button", class: "card", "data-kind": kind, ...rest }, h("img", { src: picture, alt: "", loading: "lazy", decoding: "async" }), what ? h("span", { class: "tag" }, what) : null, h("b", { class: "title" }, name), fact ? h("span", { class: "fact" }, fact) : null, ...more);
};

/** One of a few, all on one line. */
export function tabs<T extends string>(label: string, all: [id: T, name: string][], now: T, pick: (id: T) => void): HTMLElement {
  const buttons = all.map(([id, name]) => h("button", { type: "button", "aria-pressed": id === now, onclick: () => {
    for (const one of buttons) one.setAttribute("aria-pressed", String(one === buttons[all.findIndex(([other]) => other === id)]));
    pick(id);
  } }, name));
  return h("div", { class: "tabs", role: "group", "aria-label": label }, ...buttons);
}

/** A key of the keyboard. With a colour it is one that does something, without it only shows the place. */
export const key = (label: string, cap?: "gold" | "arch" | "ice" | "spruce" | "cream"): HTMLElement =>
  h("kbd", { class: cap ? "key used" : "key", style: cap ? `--cap: var(--${cap})` : null }, label);
