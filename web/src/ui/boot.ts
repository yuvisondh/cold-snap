import "./style.css";
import "./hud.css";
import { liveWeather } from "../weather/live";
import { h } from "./dom";
import { goTo } from "./guide";
import { directionsPanel } from "./panels/directions";
import { enter, placePanel, searchPanel, showPlace } from "./panels/search";
import { spotById } from "./search";
import { layers, map, onQuery, refresh, register, say, showWeather, start, view } from "./shell";
import { state } from "./state";
import { words } from "./words";

/*
 * The page works in two stages. This file draws search, the 2D map and everything built on them at once, then
 * fetches the 3D campus. If 3D never starts, all of that keeps working. index.ts joins the two when 3D is ready.
 */

const query = new URLSearchParams(location.search);
/** Pictures for checks show the campus only, unless ui=1 is in the address. */
const picture = query.has("at") && !query.has("ui");
const with3d = query.get("3d") !== "off";

register("search", searchPanel);
register("place", placePanel);
register("directions", directionsPanel);
register("race", () => import("./panels/race").then((m) => m.racePanel()));
register("result", () => import("./panels/race").then((m) => m.resultPanel()));
register("trains", () => import("./panels/trains").then((m) => m.trainsPanel()));
register("passport", () => import("./panels/passport").then((m) => m.passportPanel()));
register("weather", () => import("./panels/weather").then((m) => m.weatherPanel()));
register("settings", () => import("./panels/settings").then((m) => m.settingsPanel()));

/** The campus is a large download, so it waits until the map is on screen. */
let shown = Promise.resolve();
if (!picture) {
  start(showPlace, enter);
  onQuery(refresh);
  shown = map.load().then(() => { map.home(); performance.mark("map"); }, () => say("The map did not load. Search and directions still work.", true));
  void document.fonts.ready.then(() => map.draw());
  void liveWeather().then(({ weather }) => { if (!state.world) showWeather(weather.temperature, weather.feelsLike, words(weather)); });
  const linked = spotById(decodeURIComponent(location.hash.slice(1)).toUpperCase());
  if (linked) void goTo(linked);
  // Numbers on the tabs need the timetable and the save, which can wait until the page is up.
  setTimeout(() => void import("./tabs").then((m) => m.startTabs()), 300);
}
if (with3d) void shown.then(load3d);

async function load3d(): Promise<void> {
  const note = h("div", { class: "load", role: "status" }, h("span", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")), "Building the 3D campus");
  if (!picture) layers.hud.append(note);
  // Let the first drawing reach the screen before the heavy download starts.
  await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60)));
  const canvas = document.getElementById("view") as HTMLCanvasElement;
  try {
    const { start: startWorld } = await import("../world/app");
    await startWorld(canvas);
    note.remove();
  } catch (error) {
    console.error(error);
    note.replaceChildren("3D did not start on this device. Search, directions and trains still work.",
      h("button", { type: "button", onclick: () => location.reload() }, "Try again"));
    view("map");
  }
}
