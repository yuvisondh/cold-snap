const families: Record<string, string> = {};

/** The fonts from style.css, for text drawn on a canvas. */
export function font(px: number, family: "board" | "text" = "board", weight = family === "board" ? 850 : 700): string {
  families[family] ||= getComputedStyle(document.documentElement).getPropertyValue(`--${family}`).trim();
  return `${weight} ${px}px ${families[family] || "sans-serif"}`;
}
