const strip = (text: string) => text.replace(/`|\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();

/** The rows of ASSETS.md, so this page and that file never disagree. */
export function credits(markdown: string): { what: string; source: string; licence: string }[] {
  return markdown.split("\n").filter((line) => line.startsWith("|") && !/^\|\s*(-|Item)/.test(line))
    .map((line) => line.split("|").slice(1, -1).map(strip))
    .filter((cells) => cells.length >= 3)
    .map(([item, source, licence, use]) => ({ what: use || item!, source: source!, licence: licence! }));
}
