/** Small helpers for building the interface with plain DOM. */

type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Makes an element. `on…` props are listeners, known properties are set, everything else is an attribute. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value as EventListener);
    else if (key.includes("-")) element.setAttribute(key, String(value));
    else if (key in element && key !== "list") (element as unknown as Record<string, unknown>)[key] = value;
    else if (value !== false) element.setAttribute(key, String(value));
  }
  put(element, ...children);
  return element;
}

function put(parent: Element, ...children: Child[]): void {
  parent.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
}

export function replace(parent: Element, ...children: Child[]): void {
  parent.replaceChildren();
  put(parent, ...children);
}

/** The size of the window, kept because asking for it can lay out the whole page. */
export const room = { width: 0, height: 0 };
if (typeof window !== "undefined") {
  const measure = () => { room.width = innerWidth; room.height = innerHeight; };
  measure();
  addEventListener("resize", measure);
}

/** Sets text only when it changed, so screen readers and layout are left alone. */
export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** Drawn on a 24 by 24 grid with one thin line. */
const ICONS = {
  arrow: "M12 20V4M6 10l6-6 6 6",
  down: "M12 4v16M6 14l6 6 6-6",
  left: "M18.500 20v-6a5 5 0 0 0-5-5H5M9.500 4.500 5 9l4.500 4.500",
  right: "M5.500 20v-6a5 5 0 0 1 5-5H19M14.500 4.500 19 9l-4.500 4.500",
  back: "M6 20V9.500a5 5 0 0 1 10 0V17M12 13l4 4 4-4",
  enter: "M11 4h8v16h-8M3 12h11M10 8l4 4-4 4",
  leave: "M13 4H5v16h8M10 12h11M17 8l4 4-4 4",
  stairs: "M3 20h5v-5h5v-5h5V5h3",
  tunnel: "M3.500 20v-7.500a8.500 8.500 0 0 1 17 0V20M8.500 20v-7a3.500 3.500 0 0 1 7 0v7",
  bridge: "M2 17h20M4 17a8 7 0 0 1 16 0M8 17v-5.500M12 17v-7M16 17v-5.500",
  search: "M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13ZM15.500 15.500 21 21",
  close: "M6 6l12 12M18 6 6 18",
  menu: "M4 9h16M4 15h16",
  campus: "M4 8l8-4.500L20 8v8.500L12 21l-8-4.500ZM4 8l8 4.500L20 8M12 12.500V21",
  link: "M9 5H4v15h15v-5M13 4h7v7M20 4 11 13",
  flag: "M5 21V4M5 4.500c5-2.500 8 2.500 14 0v9c-6 2.500-9-2.500-14 0",
  done: "M5 12.500l4.500 4.500L19 7.500",
} as const;
export type Icon = keyof typeof ICONS;

export function icon(name: Icon): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

export function button(label: string, props: Props = {}, glyph?: Icon): HTMLButtonElement {
  return h("button", { type: "button", ...props }, glyph ? icon(glyph) : null, h("span", {}, label));
}

/** A button that shows only a picture; the label is read aloud and shown on hover. */
export function iconButton(label: string, glyph: Icon, props: Props = {}): HTMLButtonElement {
  return h("button", { type: "button", class: "round", title: label, "aria-label": label, ...props }, icon(glyph));
}

let choices = 0;

/** One choice out of a few, as radio buttons drawn like a switch. */
export function choice<T extends string>(legend: string, options: [T, string][], value: T, pick: (value: T) => void): HTMLFieldSetElement {
  const name = `choice-${++choices}`;
  return h("fieldset", { class: "choice" }, h("legend", {}, legend),
    h("div", { class: "segments" }, ...options.map(([id, label]) =>
      h("label", {}, h("input", { type: "radio", name, value: id, checked: id === value, onchange: () => pick(id) }), h("span", {}, label)))));
}

/** Something for later: one word until it is opened. Of those with the same group, one is open at a time.
 * What was opened moves into view, which matters on a phone held sideways. */
export const fold = (title: string, group: string, ...content: Child[]): HTMLDetailsElement =>
  h("details", { name: group, ontoggle: (e: Event) => (e.currentTarget as HTMLDetailsElement).open && (e.currentTarget as HTMLElement).scrollIntoView({ block: "nearest" }) },
    h("summary", {}, title), h("div", { class: "stack" }, ...content));

export function toggle(label: string, on: boolean, change: (on: boolean) => void): HTMLButtonElement {
  const element = h("button", { type: "button", class: "toggle", "aria-pressed": on, onclick: () => {
    const next = element.getAttribute("aria-pressed") !== "true";
    element.setAttribute("aria-pressed", String(next));
    change(next);
  } }, h("span", {}, label), h("i", { "aria-hidden": "true" }));
  return element;
}
