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

/** Sets text only when it changed, so screen readers and layout are left alone. */
export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** Drawn on a 24 by 24 grid with one stroke width, like the pictures on road signs. */
const ICONS = {
  arrow: "M12 21V4M5 11l7-7 7 7",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.500 15.500 21 21",
  close: "M5 5l14 14M19 5 5 19",
  back: "M20 12H4M11 5l-7 7 7 7",
  map: "M3 6.500 9 4l6 2.500L21 4v13.500L15 20l-6-2.500L3 20ZM9 4v13.500M15 6.500V20",
  world: "M4 8l8-4.500L20 8v8.500L12 21l-8-4.500ZM4 8l8 4.500L20 8M12 12.500V21",
  menu: "M3 7h10M19 7h2M3 17h2M11 17h10M16 4.500v5M8 14.500v5",
  train: "M6 4h12v12H6ZM6 10.500h12M9 20l1.500-4M15 20l-1.500-4M9 13.300v.1M15 13.300v.1",
  bus: "M4 5h16v12H4ZM4 11.500h16M7.500 17v2.500M16.500 17v2.500M8 14.200v.1M16 14.200v.1",
  stamp: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8 12.200l2.800 2.800 5.200-5.800",
  outdoor: "M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500 12 7l2.500-2.500M9.500 19.500 12 17l2.500 2.500",
  indoor: "M6 21V3.500h12V21M3 21h18M14.500 12v1.500",
  stairs: "M3 20h5v-5h5v-5h5V5h3",
  fly: "M3 18c4 0 5-11 9.500-11S17 14 21 14M17.500 10.500 21 14l-3.500 3.500",
  jump: "M12 3v10M7.500 9 12 13.500 16.500 9M4 19c4-2.500 12-2.500 16 0",
  share: "M12 15V3.500M7.500 8 12 3.500 16.500 8M5 12v8.500h14V12",
  copy: "M9 9h11v11H9ZM5 15H4V4h11v1",
  save: "M12 3.500V15M7.500 10.500 12 15l4.500-4.500M4 20h16",
  plus: "M12 4v16M4 12h16",
  minus: "M4 12h16",
  here: "M12 4.500 18 19l-6-3.500L6 19Z",
  link: "M9 5H4v15h15v-5M13 4h7v7M20 4 11 13",
  flag: "M5 21V4M5 4.500c5-2.500 8 2.500 14 0v9c-6 2.500-9-2.500-14 0",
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
  return h("button", { type: "button", class: "square", title: label, "aria-label": label, ...props }, icon(glyph));
}

let choices = 0;

/** One choice out of a few, as radio buttons drawn like a switch. */
export function choice<T extends string>(legend: string, options: [T, string][], value: T, pick: (value: T) => void): HTMLFieldSetElement {
  const name = `choice-${++choices}`;
  return h("fieldset", { class: "choice" }, h("legend", {}, legend),
    h("div", { class: "segments" }, ...options.map(([id, label]) =>
      h("label", {}, h("input", { type: "radio", name, value: id, checked: id === value, onchange: () => pick(id) }), h("span", {}, label)))));
}

export function toggle(label: string, on: boolean, change: (on: boolean) => void, glyph?: Icon): HTMLButtonElement {
  const element = h("button", { type: "button", class: "toggle", "aria-pressed": on, onclick: () => {
    const next = element.getAttribute("aria-pressed") !== "true";
    element.setAttribute("aria-pressed", String(next));
    change(next);
  } }, glyph ? icon(glyph) : null, h("span", {}, label), h("i", { "aria-hidden": "true" }));
  return element;
}
