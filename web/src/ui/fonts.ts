let family = "";

/** The font from style.css, for text drawn on a canvas. */
export function font(px: number, weight = 650): string {
  family ||= getComputedStyle(document.documentElement).getPropertyValue("--text").trim();
  return `${weight} ${px}px ${family || "sans-serif"}`;
}
