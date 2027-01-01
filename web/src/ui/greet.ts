import { h, replace, setText } from "./dom";
import type { Round } from "../ranked";
import type { Season } from "./evening";
import { card, over } from "./look/parts";
import { appear, entrance } from "./pictures";

/*
 * The first page: the campus from above on a golden evening (evening.ts), and two ways in. The picture is a prepared one until the 3D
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

/** The prepared picture of the same view, in the same evening light, with what lies and grows outside now. */
export const still = (season: Season, upright: boolean): string => `/start/${season}-${upright ? "phone" : "laptop"}.webp`;

/** How many questions of today's round are behind this player, of how many. Null before it has begun. */
export function progress(round: Pick<Round, "doors"> | null): { done: number; of: number } | null {
  return round && { done: round.doors.filter(({ state }) => state !== "closed" && state !== "open").length, of: round.doors.length };
}

export function greeting(press: { explore: () => void; ranked: () => void }) {
  const line = h("span", { class: "over" }, "Walk around, find your way");
  const explore = card("Explore", entrance("explore", "july"), { class: "card entry first", onclick: press.explore }, line, h("span", { class: "enter", "aria-hidden": "true" }, "Enter"));
  const ranked = card("Ranked", entrance("ranked", "july"), { class: "card entry", onclick: press.ranked }, h("span", { class: "over" }, "Six questions a day"), h("span", { class: "dots" }));
  const [campus, round] = [explore, ranked].map((one) => appear(one.firstElementChild as HTMLImageElement));
  const choices = h("div", { class: "choices" }, explore, ranked);
  const name = h("div", { class: "name" }, over("Unofficial student project"), h("h1", { class: "title page" }, "Cold Snap"));
  const pictures = [h("img", { alt: "" }), h("img", { alt: "" })];
  const element = h("div", { class: "greet", role: "group", "aria-label": "Start" }, ...pictures);
  let front = 0, shown = "", last: HTMLCanvasElement | null = null;
  return {
    element, choices, name,
    /** Shows another picture, faded over the last one as soon as it is there. */
    show(url: string): void {
      if (url === shown) return;
      shown = url;
      const when = url.includes("snow") ? "snow" : "july";
      campus!.src = entrance("explore", when), round!.src = entrance("ranked", when);
      const next = pictures[front = 1 - front]!, old = pictures[1 - front]!;
      next.src = url;
      void next.decode().catch(() => {}).then(() => { if (shown === url && next.naturalWidth) next.classList.add("on"), old.classList.remove("on"); });
    },
    /**
     * Lies over the campus while its light and its view change: with the last picture of `from`, or with the prepared one, which is
     * also what shows where a browser does not let its last picture be copied. To be called right after the campus has drawn.
     */
    cover(from: HTMLCanvasElement | null): void {
      last?.remove();
      last = from && h("canvas", { width: from.width, height: from.height });
      if (last) last.getContext("2d")!.drawImage(from!, 0, 0), element.append(last);
      element.classList.add("held");
    },
    /** Lets the campus come through, softly. */
    uncover(): void {
      element.classList.remove("held");
      const gone = last;
      setTimeout(() => gone?.remove(), 1500);
    },
    /** One dot for each question of today's round, gold when it is done. None before somebody has begun. */
    round(how: ReturnType<typeof progress>): void {
      const dots = ranked.querySelector<HTMLElement>(".dots")!;
      replace(dots, ...(how ? [...Array.from({ length: how.of }, (_, i) => h("i", { "aria-hidden": "true", "data-done": String(i < how.done) })), h("span", { class: "reader" }, `${how.done} of ${how.of} done`)] : []));
    },
    /** Explore was pressed before the campus was there. */
    waits(on: boolean): void {
      choices.dataset.waits = String(on);
      setText(line, on ? "Still loading" : "Walk around, find your way");
    },
  };
}
