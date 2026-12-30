import "./style.css";
import * as faces from "./faces";
import { choose, showTimes } from "./guide";
import { search, spotById } from "./search";
import { bring, close, inWorld, loading, map, opened, query, reshape, say, sheet, start, trouble, view, type Face } from "./screen";
import { startPoint } from "./state";

/*
 * The page works in two stages. This file draws search, the 2D map and everything built on them at once, then
 * fetches the 3D campus. If 3D never starts, all of that keeps working. index.ts joins the two when 3D is ready.
 */

const address = new URLSearchParams(location.search);
/** Pictures for checks show the campus only, unless ui=1 is in the address. */
const picture = address.has("at") && !address.has("ui");
const with3d = address.get("3d") !== "off";

/** Before a letter is typed: today's race and the next train. After that, the four best places. */
function finder(): Face {
  const body = document.createElement("div");
  let announced = 0;
  const refresh = () => {
    const text = query().trim();
    if (!text) return void import("./ambient").then((m) => { if (!query().trim()) reshape(() => body.replaceChildren(m.openers())); });
    const found = search(text, startPoint());
    reshape(() => body.replaceChildren(faces.hits(found, ({ spot, room }) => void choose(spot, room))));
    showTimes(body);
    clearTimeout(announced);
    announced = window.setTimeout(() => {
      // Whoever has picked a place by then hears about that one.
      if (opened()?.name === "search") say(found.length ? `${found.length} found. First: ${found[0]!.spot.name}` : "Nothing found");
    }, 600);
  };
  refresh();
  return { name: "search", pill: true, body, refresh };
}

/** The campus is a large download, so it waits until the map is on screen. */
let shown = Promise.resolve();
if (!picture) {
  const race = () => import("./race");
  start({
    search: finder,
    enter: () => { const [hit] = search(query(), startPoint(), 1); if (hit) void choose(hit.spot, hit.room); },
    pick: (spot) => void choose(spot),
    escape: () => void race().then((m) => m.askToStop()),
    keys: {
      m: () => { close(); view(inWorld() ? "map" : "world"); }, p: () => void sheet("passport"), t: () => void sheet("trains"),
      n: () => void import("./ambient").then((m) => m.mute()),
      r: () => void race().then((m) => m.openToday()),
    },
  });
  bring("arrive", () => ({ name: "arrive", pill: true, body: faces.arrive(false) }));
  shown = map.load().then(() => { map.home(); performance.mark("map"); }, () => say("The map did not load. Search and directions still work.", true));
  void document.fonts.ready.then(() => map.draw());
  const linked = spotById(decodeURIComponent(location.hash.slice(1)).toUpperCase());
  if (linked) void choose(linked);
  // The race and the trains need the timetable and the save, which can wait until the page is up.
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
      view("map");
      trouble("3D stopped. The map still works.", "Try again", () => location.reload());
    });
  } catch (error) {
    console.error(error);
    if (picture) return;
    loading(false);
    view("map");
    if (!opened()) trouble("3D did not start. The map still works.", "Try again", () => location.reload());
  }
}
