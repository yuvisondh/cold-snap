/** Just enough of a page for h() in tests: a tree with text, attributes and classes. */
class Text { constructor(public textContent: string) {} }
export class Tag {
  children: (Tag | Text)[] = [];
  attributes = new Map<string, string>();
  style: Record<string, unknown> = { setProperty: (name: string, value: string) => { this.style[name] = value; } };
  dataset: Record<string, string> = {};
  className = "";
  hidden = false;
  placeholder = "";
  value = "";
  classList = { add: (name: string) => { this.className = `${this.className} ${name}`.trim(); }, toggle: () => {}, remove: () => {} };
  constructor(readonly tagName: string) {}
  append(...parts: (Tag | Text | string)[]) { this.children.push(...parts.map((p) => (typeof p === "string" ? new Text(p) : p))); }
  prepend(...parts: (Tag | Text | string)[]) { this.children.unshift(...parts.map((p) => (typeof p === "string" ? new Text(p) : p))); }
  replaceChildren(...parts: (Tag | Text | string)[]) { this.children = []; this.append(...parts); }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); if (name === "class") this.className = value; }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  listeners: Record<string, () => void> = {};
  addEventListener(name: string, run: () => void) { this.listeners[name] = run; }
  focus() {}
  contains(other: unknown): boolean { return other === this || this.children.some((child) => child instanceof Tag && child.contains(other)); }
  get firstElementChild(): Tag | null { return this.children.find((c) => c instanceof Tag) ?? null; }
  get textContent(): string { return this.children.map((c) => c.textContent).join(""); }
  set textContent(text: string) { this.children = [new Text(text)]; }
}
/** Presses the button with these words. */
export function pressed(part: unknown, words: string): void {
  const find = (tag: Tag): Tag | null => (tag.tagName === "button" && tag.textContent === words ? tag : tag.children.reduce<Tag | null>((found, child) => found ?? (child instanceof Tag ? find(child) : null), null));
  find(part as Tag)!.listeners.click!();
}
export function fakePage(): void {
  Object.assign(globalThis, { document: { createElement: (tag: string) => new Tag(tag), createElementNS: (_: string, tag: string) => new Tag(tag) } });
}

const CONTROLS = ["button", "a", "input", "select", "summary", "textarea"];
/**
 * What someone sees in a part of the page: how many things can be pressed, and the words they have to read.
 * Names of places do not count as words, nor do numbers, nor what only a screen reader says.
 */
export function look(part: unknown, seen = { controls: 0, words: [] as string[] }): { controls: number; words: string[] } {
  const tag = part as Tag;
  if (!(tag instanceof Tag)) {
    seen.words.push(...(tag as Text).textContent.split(/[^\p{L}'’-]+/u).filter((w) => /\p{L}/u.test(w)));
    return seen;
  }
  if (tag.hidden || tag.className.split(" ").includes("reader") || tag.getAttribute("aria-hidden") === "true") return seen;
  if (CONTROLS.includes(tag.tagName)) seen.controls++;
  if (tag.placeholder) seen.words.push(...tag.placeholder.split(" "));
  if (tag.getAttribute("data-name") === null) for (const child of tag.children) look(child, seen);
  return seen;
}
