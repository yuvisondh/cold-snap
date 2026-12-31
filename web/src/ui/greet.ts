import type { Weather } from "../contracts";
import { h, setText } from "./dom";
import { calgary } from "./format";
import { isSnowy } from "./words";

/*
 * The first page: the campus from above in this hour's weather, and two ways in. The picture is a prepared one until the 3D
 * campus can show the same view, so there is something to see from the first moment and also where 3D never starts.
 */

/** Where the opening view is taken from: east, south and metres above the ground; then the point it looks at. */
export const OPENING = {
  laptop: { at: [96, -90, 30], look: [-20, 14, 20] },
  phone: { at: [98, -94, 34], look: [18, 18, 20] },
};

/** The prepared picture that comes closest to what it looks like outside. Until the weather is known, the month decides. */
export function still(weather: Weather | null, dark: boolean, time: number, upright: boolean): string {
  const month = calgary(time).getUTCMonth();
  const snow = weather ? isSnowy(weather) : month <= 2 || month >= 10;
  // Without snow the lawns are green in summer only, and rain looks like October.
  const season = snow ? "snow" : month >= 4 && month <= 7 && weather?.precipitation !== "rain" ? "july" : "october";
  return `/start/${season}-${dark ? "night" : "day"}-${upright ? "phone" : "laptop"}.webp`;
}

export function greeting(press: { explore: () => void; ranked: () => void }) {
  const line = h("span", {}, "Walk around, find your way");
  const choice = (name: string, says: HTMLElement, run: () => void, first = false) =>
    h("button", { type: "button", class: `entry${first ? " first" : ""}`, onclick: run }, h("b", {}, name), says);
  const choices = h("div", { class: "choices" }, choice("Explore", line, press.explore, true), choice("Ranked", h("span", {}, "Six questions a day"), press.ranked));
  const pictures = [h("img", { alt: "" }), h("img", { alt: "" })];
  const element = h("div", { class: "greet", role: "group", "aria-label": "Start" }, ...pictures);
  let front = 0, shown = "";
  return {
    element, choices,
    /** Shows another picture, faded over the last one as soon as it is there. */
    show(url: string): void {
      if (url === shown) return;
      shown = url;
      const next = pictures[front = 1 - front]!, last = pictures[1 - front]!;
      next.src = url;
      void next.decode().catch(() => {}).then(() => { if (shown === url && next.naturalWidth) next.classList.add("on"), last.classList.remove("on"); });
    },
    /** Explore was pressed before the campus was there. */
    waits(on: boolean): void {
      choices.dataset.waits = String(on);
      setText(line, on ? "Still loading" : "Walk around, find your way");
    },
  };
}
