import { h, replace } from "../dom";
import { choose, secondsTo, startGuide } from "../guide";
import type { Face } from "../screen";
import { spotById, STATION } from "../search";
import { here, state, wishes } from "../state";
import { card } from "./card";
import { kept, next } from "./classes";

/** How long before a class its card comes. */
const AHEAD = 12 * 3_600_000;
/** The class that somebody does not want to hear about now, by its hour. */
let hushed = 0;
/** The next class, if it is time for its card. */
export function soonest(now: number): ReturnType<typeof next> {
  const found = next(kept(), now, 2);
  return found && found.at - now < AHEAD && found.at !== hushed ? found : null;
}

/** The card with what its buttons do. Before somebody has walked they stand where the page put them, so the way begins at the station. */
export function classFace({ at, classes }: NonNullable<ReturnType<typeof next>>, walked: boolean): Face {
  const body = h("div", {});
  let one = classes[0]!, seconds: number | null = null, sought = "", ask = 0;
  const me = () => (walked ? here() : null);
  const go = async () => {
    state.from = me() ? "here" : STATION;
    await choose(spotById(one.spot)!, one.room || null);
    if (state.route) startGuide();
  };
  const draw = () => {
    const to = classes.find((c) => c !== one);
    replace(body, card({ at, now: Date.now(), one, seconds, start: me() ? null : STATION.name, go: () => void go(),
      swap: to ? { to, run: () => { one = to; seconds = null; draw(); look(); } } : null, hush: () => { hushed = at; } }));
  };
  /** Looks for the way again once somebody is a good bit further, or the weather has changed it. */
  const look = () => {
    const from = me(), key = JSON.stringify([one.spot, one.room, from && [Math.round(from.x / 25), Math.round(from.z / 25)], wishes()]);
    if (key === sought) return;
    sought = key;
    const id = ++ask;
    void secondsTo(spotById(one.spot)!, one.room, from ? { x: from.x, y: from.y, z: from.z } : STATION.id).catch(() => null).then((found) => {
      if (id !== ask) return;
      if (found === undefined) sought = "";
      else if (found !== seconds) seconds = found, draw();
    });
  };
  let minute = 0;
  draw();
  look();
  return { name: "class", body, tick() {
    look();
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minute) minute = now, draw();
  } };
}
