import { existsSync, readdirSync, statSync } from "node:fs";
import { expect, it } from "vitest";
import { appear, picture } from "./pictures";
import { SPOTS } from "./search";

const root = new URL("../../../", import.meta.url), file = (path: string) => new URL(`web/public${path}`, root);

it("has a summer and a snow picture of every place one can choose, and none too many", () => {
  const wanted = [...new Set(SPOTS.flatMap(({ id }) => [false, true].flatMap((dark) => [picture(id, "july", dark), picture(id, "snow", dark)])))];
  expect(wanted.filter((path) => !existsSync(file(path)))).toEqual([]);
  expect(readdirSync(file("/pictures")).filter((name) => !wanted.includes(`/pictures/${name}`))).toEqual([]);
});

it("keeps every picture small enough for a list on a slow line", () => {
  expect(readdirSync(file("/pictures")).filter((name) => statSync(file(`/pictures/${name}`)).size > 45 * 1024)).toEqual([]);
});

it("shows a picture once it is there and says so when it cannot be had, so that no empty frame stands in a card", () => {
  const names = new Set<string>(), image = Object.assign(new EventTarget(), { classList: { add: (name: string) => names.add(name), remove: (name: string) => names.delete(name) } });
  appear(image as unknown as HTMLImageElement);
  expect([...names]).toEqual(["late"]);
  image.dispatchEvent(new Event("error"));
  expect([...names]).toEqual(["late", "missing"]);
  image.dispatchEvent(new Event("load"));
  expect([...names]).toEqual(["late", "there"]);
});
