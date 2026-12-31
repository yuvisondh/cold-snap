import type { Weather } from "../contracts";
import { h, setText } from "./dom";
import { calgary } from "./format";
import { card, over } from "./look/parts";
import { appear, entrance } from "./pictures";
import { isSnowy } from "./words";

/*
 * The first page: the campus from above in this hour's weather, and two ways in. The picture is a prepared one until the 3D
 * campus can show the same view, so there is something to see from the first moment and also where 3D never starts.
 */

/**
 * Where the opening view is taken from: east, south and metres above the ground; then the point it looks at. MacKimmie Tower
 * stands right of the title on a laptop, and between the title and the two ways in on a phone, so no letter lies on a building.
 * After a change stills.mjs has to run again.
 */
export const OPENING = {
  laptop: { at: [104, -104, 26], look: [37.6, 21.7, 30.5] },
  phone: { at: [140, -195, 26], look: [76.9, 27.7, -58.9] },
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
  const line = h("span", { class: "over" }, "Walk around, find your way");
  const explore = card("Explore", entrance("explore", "july"), { class: "card entry first", onclick: press.explore }, line, h("span", { class: "enter", "aria-hidden": "true" }, "Enter"));
  const ranked = card("Ranked", entrance("ranked", "july"), { class: "card entry", onclick: press.ranked }, h("span", { class: "over" }, "Six questions a day"));
  const [campus, round] = [explore, ranked].map((one) => appear(one.firstElementChild as HTMLImageElement));
  const choices = h("div", { class: "choices" }, explore, ranked);
  const name = h("div", { class: "name" }, over("Unofficial student project"), h("h1", { class: "title page" }, "Cold Snap"));
  const pictures = [h("img", { alt: "" }), h("img", { alt: "" })];
  const element = h("div", { class: "greet", role: "group", "aria-label": "Start" }, ...pictures);
  let front = 0, shown = "";
  return {
    element, choices, name,
    /** Shows another picture, faded over the last one as soon as it is there. */
    show(url: string): void {
      if (url === shown) return;
      shown = url;
      const when = url.includes("snow") ? "snow" : "july";
      campus!.src = entrance("explore", when), round!.src = entrance("ranked", when);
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
