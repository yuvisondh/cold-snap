import assets from "../../../../ASSETS.md?raw";
import { choice, h, toggle } from "../dom";
import type { Panel } from "../shell";
import { save, saved, state } from "../state";

const strip = (text: string) => text.replace(/`|\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();

/** The rows of ASSETS.md, so this page and that file never disagree. */
export function credits(markdown: string): { what: string; source: string; licence: string }[] {
  return markdown.split("\n").filter((line) => line.startsWith("|") && !/^\|\s*(-|Item)/.test(line))
    .map((line) => line.split("|").slice(1, -1).map(strip))
    .filter((cells) => cells.length >= 3)
    .map(([item, source, licence, use]) => ({ what: use || item!, source: source!, licence: licence! }));
}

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

const fold = (title: string, ...content: (Node | string)[]) => h("details", {}, h("summary", {}, title), h("div", {}, ...content));
const keys = (...rows: [string, string][]) => h("dl", { class: "keys" }, ...rows.flatMap(([key, does]) => [h("dt", {}, key), h("dd", {}, does)]));

export function settingsPanel(): Panel {
  const touch = matchMedia("(pointer: coarse)").matches;
  const body = h("div", {},
    choice("Picture quality", [["auto", "Automatic"], ["high", "Best"], ["low", "Fast"]], saved.quality, (quality) => save({ quality })),
    choice("Camera", [["third", "Behind you"], ["first", "Your eyes"]], state.world?.settings.camera ?? saved.camera, (camera) => save({ camera })),
    choice("Signs", [["auto", "Follow daylight"], ["day", "Light"], ["night", "Dark"]], saved.theme, (theme) => save({ theme })),
    slide("Sound", "sound", saved.sound, 0, 1, (v) => (v === 0 ? "Off" : `${Math.round(v * 100)}%`), (sound) => save({ sound })),
    slide("Looking around", "look", saved.lookSpeed, 0.2, 3, (v) => (v < 0.7 ? "Slow" : v < 1.4 ? "Normal" : "Fast"), (lookSpeed) => save({ lookSpeed })),
    h("div", { class: "row" }, toggle("Less movement", saved.reducedMotion, (reducedMotion) => save({ reducedMotion }))),
    fold("Controls",
      touch
        ? keys(["Left thumb", "Walk"], ["Right thumb", "Look around"], ["Tap the ground", "Walk to that spot"], ["Small map", "Tap to open the big map"])
        : keys(["W A S D", "Walk"], ["Shift", "Sprint"], ["Space", "Jump"], ["Drag", "Look around"], ["V", "Change camera"], ["/", "Search"], ["M", "Map or 3D"], ["R", "Race"], ["T", "Trains"], ["P", "Passport"], ["Esc", "Close"])),
    fold("Privacy",
      h("p", {}, "No account, no ads and no tracking. The page never asks where you are."),
      h("p", {}, "Your passport, best times and settings stay in this browser. If you put a race on the leaderboard, your nickname, your time and the path you ran are sent. Clearing this site's data in your browser removes everything kept here."),
      h("p", {}, "Weather comes straight from Open-Meteo and Environment Canada, which see your internet address as any website does.")),
    fold("Credits and data",
      h("p", {}, "Cold Snap is an unofficial student project. It is not run or endorsed by the University of Calgary, the City of Calgary or Calgary Transit."),
      h("ul", { class: "credits" }, ...credits(assets).map((c) => h("li", {}, h("b", {}, c.what), ` ${c.source}. ${c.licence}.`))),
      h("p", { class: "small" }, "Contains information licensed under the Open Government Licence - City of Calgary. Walking paths © OpenStreetMap contributors, ODbL.")));
  return { title: "Settings and help", body };
}
