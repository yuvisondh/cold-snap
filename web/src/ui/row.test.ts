import { beforeAll, expect, test } from "vitest";
import type { Weather } from "../contracts";
import { fakePage, look, type Tag } from "./page.testkit";
import { controls, keys, plate, type Shown } from "./row";

beforeAll(fakePage);

const nothing = () => {};
const acts = { search: nothing, map: nothing, weather: nothing, light: nothing, sound: nothing, full: nothing, pause: nothing };
const SNOW: Weather = { temperature: -9, feelsLike: -14, windSpeed: 3, windFrom: 290, cloudCover: 1, precipitation: "snow", intensity: 0.5, snowDepth: 0.16, wetness: 0 };
const calm: Shown = { open: "", map: false, weather: SNOW, dark: false, sound: 0.6, full: false };
const made = (shown: Partial<Shown> = {}) => {
  const row = controls(acts);
  row.show({ ...calm, ...shown });
  const buttons = (row.element as unknown as Tag).children.flatMap((group) => (group as Tag).children) as Tag[];
  return Object.fromEntries(buttons.map((b) => [b.getAttribute("class")!, b]));
};
const names = (row: Record<string, Tag>) => Object.values(row).map((b) => b.getAttribute("aria-label"));

test("everything people reach for is one press away, each with a name and a word", () => {
  const row = made();
  expect(Object.keys(row)).toEqual(["search", "map", "weather", "light", "sound", "full", "pause"]);
  expect(names(row)).toEqual(["Search", "Map", "Weather, −9°, Snow", "Change to night", "Sound", "Full screen", "Pause"]);
  // The word under an icon is for eyes only: the name says it already.
  for (const button of Object.values(row)) expect(look(button).words).toEqual([]);
});

test("the row says what is open, and what a press would do now", () => {
  const row = made({ open: "weather", map: true, dark: true, sound: 0, full: true });
  expect(row.weather!.getAttribute("aria-expanded")).toBe("true");
  expect(row.search!.getAttribute("aria-expanded")).toBe("false");
  expect([row.map!, row.pause!, row.full!].map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "true"]);
  expect(names(row).slice(3, 5)).toEqual(["Night, change to day", "Sound, off"]);
});

test("one icon at most is gold: the panel that is open, or else the map", () => {
  const gold = (shown: Partial<Shown>) => Object.entries(made(shown)).filter(([, b]) => b.getAttribute("data-now") === "true").map(([id]) => id);
  expect(gold({ dark: true, full: true })).toEqual([]);
  expect(gold({ map: true, dark: true })).toEqual(["map"]);
  expect(gold({ map: true, open: "search", dark: true, full: true })).toEqual(["search"]);
  expect(gold({ map: true, open: "place" })).toEqual(["map"]);
});

test("night is on or it is not, and its word and picture never change", () => {
  const [day, night] = [made(), made({ dark: true })].map((row) => row.light!);
  expect([day!, night!].map((b) => b.getAttribute("data-on"))).toEqual(["false", "true"]);
  expect(day!.textContent).toBe(night!.textContent);
  expect(day!.textContent).toContain("Night");
});

test("before the weather is known its icon stands there without a number", () => {
  expect(made({ weather: null }).weather!.getAttribute("aria-label")).toBe("Weather");
});

test("the keys along the bottom are few and short, on a laptop and in the hand", () => {
  for (const touch of [false, true]) {
    const { controls: pressed, words } = look(keys(touch, nothing));
    // One press leads to the drawing with all of them.
    expect(pressed).toBe(1);
    expect(words.length, words.join(" ")).toBeLessThanOrEqual(12);
  }
  expect(plate(nothing).getAttribute("aria-label")).toBe("Cold Snap, start page");
});
