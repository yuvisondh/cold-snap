import { button, h, icon, iconButton, replace } from "../dom";
import { minutes } from "../format";
import { factOf, servicesOf } from "../facts";
import { goTo, lookAt } from "../guide";
import { search, SPOTS, USE_NAMES, type Hit, type Spot } from "../search";
import { clearQuery, close, map, open, query, say, type Panel } from "../shell";
import { here, startPoint, state } from "../state";

const code = (spot: Spot) => h("span", { class: spot.use === "transit" ? "code transit" : "code", "aria-hidden": "true" }, spot.use === "transit" ? "C" : spot.id);

/** Straight line plus a third, at walking pace. Good enough until a real route is asked for. */
const roughWalk = (spot: Spot): string => {
  const from = startPoint();
  const metres = Math.hypot(spot.x - from.x, spot.z - from.z) * 1.33;
  return metres < 25 ? "You are here" : `About ${minutes(metres / 1.35).toLowerCase()} on foot${here() ? "" : " from the station"}`;
};

/** The two things anyone can do with a place. */
export function actions(spot: Spot, room: string | null = null): HTMLElement {
  return h("div", { class: "row" },
    button("Take me there", { class: "go grow", "aria-label": `Take me there: ${spot.name}`, onclick: () => { clearQuery(); void goTo(spot, room); } }),
    // Races finish at a building's walls, so the station can only be a start.
    spot.use !== "transit" && button("Race it", { class: "plain race-go grow", "aria-label": `Race it: ${spot.name}`, onclick: () => {
      clearQuery();
      void import("./race").then((m) => m.offerRace(spot));
    } }, "flag"));
}

function row({ spot, via, room }: Hit): HTMLElement {
  const about = [room ? `Room ${room} is in this building` : via ? `Also called ${via}` : USE_NAMES[spot.use], roughWalk(spot)];
  return h("li", { class: "hit" }, code(spot),
    h("div", {}, h("h3", {}, spot.name), h("p", { class: "small mute" }, `${about.join(". ")}.`)),
    actions(spot, room));
}

const QUICK = ["Food", "Library", "Gym", "C-Train", "Residence", "Parking"];

export function searchPanel(): Panel {
  const list = h("ul", { class: "hits" });
  const top = h("div", {});
  let announced = 0;
  const refresh = () => {
    const text = query().trim();
    const from = startPoint();
    if (!text) {
      const far = (s: Spot) => Math.hypot(s.x - from.x, s.z - from.z);
      const near = SPOTS.filter((s) => s.use !== "transit" && s.use !== "services").sort((a, b) => far(a) - far(b)).slice(0, 5);
      replace(top, h("div", { class: "chips" }, ...QUICK.map((word) => button(word, { onclick: () => fill(word) }))));
      replace(list, h("li", {}, h("h3", {}, here() ? "Close to you" : "Close to the station")), ...near.map((spot) => row({ spot, score: 1, via: null, room: null })));
      return;
    }
    const hits = search(text, from);
    replace(top, hits.length ? null : h("p", {}, `Nothing on campus matches “${text}”. Try a building code such as ICT, or a word such as food or gym.`));
    replace(list, ...hits.map(row));
    clearTimeout(announced);
    announced = window.setTimeout(() => say(hits.length ? `${hits.length} found. First: ${hits[0]!.spot.name}` : "Nothing found"), 600);
  };
  const fill = (words: string) => {
    const input = document.getElementById("where") as HTMLInputElement;
    input.value = words;
    input.dispatchEvent(new Event("input"));
    input.focus();
  };
  refresh();
  return { title: "Places on campus", body: h("div", {}, top, list, button("Close search", { class: "plain phone-only", onclick: () => close() })), refresh };
}

/** Enter takes the first result. */
export function enter(): void {
  const hit = search(query(), startPoint(), 1)[0];
  if (!hit) return;
  clearQuery();
  void goTo(hit.spot, hit.room);
}

let shown: Spot | null = null;
/** A place tapped on the map or in the passport. */
export function showPlace(spot: Spot): void {
  shown = spot;
  map.state.selected = spot;
  map.draw();
  void open("place");
}

export async function placePanel(): Promise<Panel> {
  const spot = shown!;
  const [{ stampOf }, fact, services] = await Promise.all([import("../saves"), factOf(spot.id), servicesOf(spot.id)]);
  const stamp = stampOf(spot.id);
  const about = [USE_NAMES[spot.use], roughWalk(spot), spot.also.length ? `Also called ${spot.also.join(", ")}` : ""];
  const body = h("div", {},
    h("p", { class: "mute" }, `${about.filter(Boolean).join(". ")}.`),
    actions(spot),
    services.length > 0 && h("p", {}, h("b", {}, "Inside: "), services.map((s) => s.name).join(", ")),
    fact && h("p", {}, fact.text, " ", h("a", { href: fact.source, target: "_blank", rel: "noreferrer" }, "Source")),
    state.world && button("See it from the air", { class: "plain", onclick: () => lookAt(spot) }, "fly"),
    stamp && h("p", { class: "small mute row" }, icon("stamp"), `In your passport since ${stamp}`));
  const head = h("div", { class: "sign head" },
    h("div", {}, h("span", { class: "digits id" }, spot.use === "transit" ? "C-Train" : spot.id), h("h2", {}, spot.name)),
    iconButton("Close", "close", { onclick: () => close() }));
  return { title: spot.name, head, body };
}
