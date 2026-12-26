import assets from "../../../../ASSETS.md?raw";
import { credits } from "../credits";
import { choice, h, toggle } from "../dom";
import type { Face } from "../screen";
import { save, saved, state } from "../state";
import { sky } from "./weather";

function slide(label: string, id: string, value: number, min: number, max: number, spoken: (v: number) => string, change: (v: number) => void): HTMLElement {
  const text = h("span", {}, spoken(value));
  const input = h("input", { type: "range", id, min: String(min), max: String(max), step: "0.05", oninput: () => {
    const v = Number(input.value);
    text.textContent = spoken(v);
    input.setAttribute("aria-valuetext", spoken(v));
    change(v);
  } });
  input.value = String(value);
  input.setAttribute("aria-valuetext", spoken(value));
  return h("div", { class: "slide" }, h("span", {}, h("label", { htmlFor: id }, label), text), input);
}

/** One part is open at a time. */
const fold = (title: string, ...content: (Node | string)[]) => h("details", { name: "settings" }, h("summary", {}, title), h("div", { class: "stack" }, ...content));
const keys = (...rows: [string, string][]) => h("dl", { class: "shortcuts" }, ...rows.flatMap(([key, does]) => [h("dt", {}, key), h("dd", {}, does)]));

export function settingsSheet(): Face {
  const touch = matchMedia("(pointer: coarse)").matches;
  const weather = sky();
  const outside = fold("Weather and time", weather.body);
  outside.open = true;
  const body = h("div", {}, outside,
    fold("Picture and sound", choice("Quality", [["auto", "Automatic"], ["high", "Best"], ["low", "Fast"]], saved.quality, (quality) => save({ quality })),
    choice("Camera", [["third", "Behind"], ["first", "Eyes"]], state.world?.settings.camera ?? saved.camera, (camera) => save({ camera })),
    choice("Panels", [["auto", "Daylight"], ["day", "Light"], ["night", "Dark"]], saved.theme, (theme) => save({ theme })),
    slide("Sound", "sound", saved.sound, 0, 1, (v) => (v === 0 ? "Off" : `${Math.round(v * 100)}%`), (sound) => save({ sound })),
    slide("Looking around", "look", saved.lookSpeed, 0.2, 3, (v) => (v < 0.7 ? "Slow" : v < 1.4 ? "Normal" : "Fast"), (lookSpeed) => save({ lookSpeed })),
    toggle("Less movement", saved.reducedMotion, (reducedMotion) => save({ reducedMotion }))),
    fold("Controls",
      touch
        ? keys(["Left thumb", "Walk"], ["Right thumb", "Look around"], ["Tap the ground", "Walk to that spot"])
        : keys(["W A S D", "Walk, or use the arrow keys"], ["Shift", "Sprint"], ["C", "Walk or jog"], ["Space", "Jump"], ["Drag, Q, E", "Look around"], ["Double-click", "Walk to that spot"], ["V", "Change camera"], ["/", "Search"], ["M", "Map"], ["R", "Race"], ["T", "Trains"], ["P", "Passport"], ["N", "Sound on or off"], ["Esc", "Close"])),
    fold("Privacy",
      h("p", {}, "No account, no ads and no tracking. The page never asks where you are."),
      h("p", {}, "Your passport, best times and settings stay in this browser. If you put a race on the leaderboard, your nickname, your time and the path you ran are sent. Clearing this site's data in your browser removes everything kept here."),
      h("p", {}, "Weather comes straight from Open-Meteo and Environment Canada, which see your internet address as any website does.")),
    fold("Credits and data",
      h("p", {}, "Cold Snap is an unofficial student project. It is not run or endorsed by the University of Calgary, the City of Calgary or Calgary Transit."),
      h("p", {}, "Indoor corridors, rooms and furniture are illustrative. Routes follow OpenStreetMap and the university's public list of indoor routes; widths, heights, rooms and materials are our own guesses. This is not a floor plan: do not rely on it in an emergency."),
      h("ul", { class: "credits" }, ...credits(assets).map((c) => h("li", {}, h("b", {}, c.what), ` ${c.source}. ${c.licence}.`))),
      h("p", {}, "Contains information licensed under the Open Government Licence - Canada and the Open Government Licence - City of Calgary. Walking paths © OpenStreetMap contributors, ODbL.")));
  return { name: "settings", title: "Settings", body, tick: weather.tick };
}
