import { existsSync, readdirSync, statSync } from "node:fs";
import { expect, it } from "vitest";
import { appear, picture } from "./pictures";
import { SPOTS } from "./search";

const root = new URL("../../../", import.meta.url), file = (path: string) => new URL(`web/public${path}`, root);

/** Places whose pictures are still to be taken. Their cards are plain and dark until then. Whoever adds a picture takes its name off here. */
const NO_SNOW = "AB AD BI CC CCIT CD CDC CHC CHD CHF CHG CR DC EDT ENA ENE ENF ENG ES GL GR GS HP IH KA KNA KNB MF MFH MH MS OL PF PP RC RT RU SB SH SW20 SW68 TRB YA".split(" ");
const NEITHER = "AU CHE CSSH EDC EEEL ENB ENC END HNSC ICT MT MTH ST TI VC".split(" ");

it("has a summer and a snow picture of every place one can choose but the ones named above, and none too many", () => {
  const wanted = [...new Set(SPOTS.flatMap(({ id }) => [false, true].flatMap((dark) => [picture(id, "july", dark), picture(id, "snow", dark)])))];
  const waiting = [...NO_SNOW.map((id) => `/pictures/${id}-snow.webp`), ...NEITHER.flatMap((id) => [`/pictures/${id}-july.webp`, `/pictures/${id}-snow.webp`])];
  expect(wanted.filter((path) => !existsSync(file(path))).toSorted()).toEqual(waiting.toSorted());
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
