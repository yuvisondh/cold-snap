import { existsSync, readdirSync, statSync } from "node:fs";
import { expect, it } from "vitest";
import { picture } from "./pictures";
import { SPOTS } from "./search";

const root = new URL("../../../", import.meta.url), file = (path: string) => new URL(`web/public${path}`, root);

it("has a summer and a snow picture of every place one can choose, and none too many", () => {
  const wanted = SPOTS.flatMap(({ id }) => [picture(id, "july"), picture(id, "snow")]);
  expect(wanted.filter((path) => !existsSync(file(path)))).toEqual([]);
  expect(readdirSync(file("/pictures")).filter((name) => !wanted.includes(`/pictures/${name}`))).toEqual([]);
});

it("keeps every picture small enough for a list on a slow line", () => {
  expect(readdirSync(file("/pictures")).filter((name) => statSync(file(`/pictures/${name}`)).size > 45 * 1024)).toEqual([]);
});
