import "./look/look.css";
import "./style.css";
import { hasClasses, offers } from "./classes/offers";
import { h, replace, toggle } from "./dom";
import * as faces from "./faces";
import { choose, showTimes } from "./guide";
import { search, spotById, stairless, type Hit } from "./search";
import { inMap, loading, lost, map, opened, query, reshape, say, sheet, start, trouble, type Face } from "./screen";
import { save, saved, startPoint } from "./state";

/*
 * The page works in two stages. This file draws search, the 2D map and everything built on them at once, then
 * fetches the 3D campus. If 3D never starts, all of that keeps working. index.ts joins the two when 3D is ready.
 */

const address = new URLSearchParams(location.search);
/** Pictures for checks show the campus only, unless ui=1 is in the address. */
const picture = address.has("at") && !address.has("ui");
const with3d = address.get("3d") !== "off";

/** What students look for: books, food, classes, sport and the way home. In the same order every time, so that hands learn it. */
const FIRST: Hit[] = ["TFDL", "MSC", "SS", "SA", "OO", "STATION"].map((id) => ({ spot: spotById(id)!, score: 1, via: null, room: null }));

/** Six places as pictures: always the same ones before a letter is typed, and after that the best matches. */
function finder(): Face {
  const body = document.createElement("div");
  let announced = 0;
  const refresh = () => {
    const text = query().trim(), found = text ? search(text, startPoint()) : FIRST;
    const mine = offers(text, !!found[0]?.room, hasClasses()), flat = stairless(text);
    reshape(() => replace(body, (found.length > 0 || !(mine || flat)) && faces.hits(found, ({ spot, room }) => void choose(spot, room)),
      flat && h("div", { class: "none" }, toggle("No stairs", saved.options.stepFree, (stepFree) => save({ options: { ...saved.options, stepFree } }))),
      mine && h("button", { type: "button", class: "line", onclick: () => void sheet("classes") }, h("b", {}, "My classes"))));
    // Cold and snow make ways longer, so the minutes wait for the weather, though not for long.
    void import("./ambient").then((m) => m.weatherKnown()).then(() => showTimes(body, 0));
    clearTimeout(announced);
    if (!text) return;
    announced = window.setTimeout(() => {
      // Whoever has picked a place by then hears about that one.
      if (opened()?.name === "search") say(flat && !found.length ? "Ways without stairs, a switch" : faces.heard(found));
    }, 600);
  };
  refresh();
  // On the map the field stands at the left already, so it opens there.
  return { name: "search", pill: true, side: inMap() ? undefined : "right", body, refresh };
}

/** The campus is a large download, so it waits until the map is on screen. */
let shown = Promise.resolve();
if (!picture) {
  const linked = spotById(decodeURIComponent(location.hash.slice(1)).toUpperCase());
  start({
    search: finder,
    enter: () => { const [hit] = search(query(), startPoint()); if (hit) void choose(hit.spot, hit.room); },
    pick: (spot) => void choose(spot),
  }, linked ? "map" : "start");
  shown = map.load().then(() => { map.home(); performance.mark("map"); }, () => say("The map did not load. Search and directions still work.", true));
  void document.fonts.ready.then(() => map.draw());
  if (linked) void choose(linked);
  // The trains need the timetable, which can wait until the page is up.
  setTimeout(() => void import("./ambient").then((m) => m.startAmbient()), 300);
}
if (with3d) void shown.then(load3d);

async function load3d(): Promise<void> {
  if (!picture) loading(true);
  // Let the first drawing reach the screen before the heavy download starts.
  await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60)));
  try {
    const { start: startWorld } = await import("../world/app");
    await startWorld(document.getElementById("view") as HTMLCanvasElement, () => {
      if (picture) return;
      lost();
      trouble("3D stopped. The map still works.", "Try again", () => location.reload());
    });
  } catch (error) {
    console.error(error);
    if (picture) return;
    lost();
    if (!opened()) trouble("3D did not start. The map still works.", "Try again", () => location.reload());
  }
}
