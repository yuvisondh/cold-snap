/** Small helpers for building the interface with plain DOM. */

export type Child = Node | string | null | undefined | false;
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

const LOW = "M7 15.5h10a3.6 3.6 0 0 0 .5-7.15A5.4 5.4 0 0 0 7.2 8.5 3.6 3.6 0 0 0 7 15.5z";
const HORN = "M4 9.5h3.6L12 5.5v13l-4.4-4H4z";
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
  stairsDown: "M3 5h3v5h5v5h5v5h5",
  lift: "M5 3h14v18H5zM9 10.500l3-3.500 3 3.500M9 13.500l3 3.500 3-3.500",
  tunnel: "M3.500 20v-7.500a8.500 8.500 0 0 1 17 0V20M8.500 20v-7a3.500 3.500 0 0 1 7 0v7",
  bridge: "M2 17h20M4 17a8 7 0 0 1 16 0M8 17v-5.500M12 17v-7M16 17v-5.500",
  search: "M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13ZM15.500 15.500 21 21",
  close: "M6 6l12 12M18 6 6 18",
  map: "M12 21s-7-6-7-11.2A7 7 0 0 1 19 9.8C19 15 12 21 12 21zM12 12.2a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z",
  now: "M12 12V7.5M12 12l3.2 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  summer: "M9.5 5V3M4.9 6.9 3.5 5.5M14.1 6.9l1.4-1.4M3 11.5H1.8M6 13.2A4 4 0 0 1 9.5 7.5 4 4 0 0 1 13 9.6M11 20h7a3.2 3.2 0 0 0 .4-6.4 4.8 4.8 0 0 0-9.2 1A2.8 2.8 0 0 0 11 20z",
  cloud: "M7 19h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 11.1 4 4 0 0 0 7 19z",
  rain: `${LOW}M8.5 18.5 7.7 21M12.5 18.5l-.8 2.5M16.5 18.5l-.8 2.5`,
  snow: `${LOW}M8 19.2v.1M12 18.6v.1M16 19.2v.1M10 21.6v.1M14 21.6v.1`,
  cold: "M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.600 4.600 12 7l2.400-2.400M9.600 19.400 12 17l2.400 2.400",
  more: "M4 8h7M16 8h4M4 16h3M12 16h8M13.500 10.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400zM9.500 18.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400z",
  blizzard: "M3 8h10.5a2.7 2.7 0 1 0-2.6-3.4M3 12h15.5a2.9 2.9 0 1 1-2.8 3.7M3 16h8a2.5 2.5 0 1 1-2.4 3.2",
  chinook: "M3 17c2-2.2 4-2.2 6 0s4 2.2 6 0 4-2.2 6 0M4 12a8.2 8.2 0 0 1 16 0M12 12V8.5M10 10.2l2-2 2 2",
  night: "M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2z",
  day: "M12 16.2a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4zM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
  loud: `${HORN}M15.5 9a4.3 4.3 0 0 1 0 6M18.3 6.3a8 8 0 0 1 0 11.4`,
  soft: `${HORN}M15.5 9a4.3 4.3 0 0 1 0 6`,
  mute: `${HORN}M16 9.8l4.4 4.4M20.4 9.8 16 14.2`,
  full: "M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15",
  pause: "M8.5 5v14M15.5 5v14",
  walk: "M8 21c-2.2-1.2-3.4-3-3.4-5.4V12M8 21h5.5c2 0 3.3-1.2 3.6-3l.8-4.6c.2-1.3-1.3-2-2.1-.9l-1.6 2V5.6a1.6 1.6 0 0 0-3.2 0V11M4 4.5 2 6.5M4 4.5l2 2M4 4.5v5",
  look: "M9 21h5.5c2 0 3.3-1.2 3.6-3l.8-4.6c.2-1.3-1.3-2-2.1-.9l-1.6 2V7.6a1.6 1.6 0 0 0-3.2 0V13M9 21c-2-1-3.2-2.6-3.6-4.6M5 4h14M7 2 5 4l2 2M17 2l2 2-2 2",
  tap: "M9 21h5.5c2 0 3.3-1.2 3.6-3l.8-4.6c.2-1.3-1.3-2-2.1-.9l-1.6 2V9.6a1.6 1.6 0 0 0-3.2 0V14M9 21c-2-1-3.2-2.6-3.6-4.6M9 9.5a4.6 4.6 0 1 1 9.2 0",
  link: "M9 5H4v15h15v-5M13 4h7v7M20 4 11 13",
  opens: "M6 9l6 6 6-6",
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
/** Another picture in the same place. */
export const redraw = (svg: SVGSVGElement, name: Icon): void => svg.firstElementChild!.setAttribute("d", ICONS[name]);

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
