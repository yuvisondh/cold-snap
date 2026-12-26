import { expect, test } from "vitest";
import { nearestSpot, search, slips, SPOTS, STATION } from "./search";

const first = (query: string) => search(query)[0]?.spot.id;
const ids = (query: string) => search(query).map((h) => h.spot.id);

test("every place is found by its code and by its full name", () => {
  for (const spot of SPOTS) {
    expect(first(spot.id), spot.id).toBe(spot.id);
    expect(first(spot.name), spot.name).toBe(spot.id);
  }
});

test("nicknames and uses", () => {
  for (const query of ["mac hall", "machall"]) expect(["MH", "MSC"]).toContain(first(query));
  expect(first("library")).toBe("TFDL");
  for (const query of ["c-train", "ctrain", "c train", "train"]) expect(first(query)).toBe("STATION");
  expect(first("oval")).toBe("OO");
  expect(ids("gym")).toEqual(expect.arrayContaining(["KNA", "KNB"]));
  expect(ids("food")).toEqual(expect.arrayContaining(["MSC", "DC", "MH"]));
  expect(first("law")).toBe("MFH");
  expect(ids("business").slice(0, 2).sort()).toEqual(["MTH", "SH"]);
});

test("typos are forgiven", () => {
  expect(first("scurfeild")).toBe("SH");
  expect(first("mackimie tower")).toBe("MT");
  expect(first("libary")).toBe("TFDL");
  expect(first("engneering")).toMatch(/^EN/);
  expect(first("olympic ovel")).toBe("OO");
  expect(first("rosza")).toBe("RC");
});

test("a room number keeps the building and the room", () => {
  expect(search("ICT 121")[0]).toMatchObject({ spot: { id: "ICT" }, room: "121" });
  expect(search("st140")[0]).toMatchObject({ spot: { id: "ST" }, room: "140" });
});

test("nonsense and empty text find nothing", () => {
  for (const query of ["", "  -- ", "zzxqw", "((("]) expect(search(query)).toEqual([]);
});

test("nearer places come first when the match is equal", () => {
  expect(search("engineering", { x: -240, z: -164 })[0]!.spot.id).toBe("ENF");
});

test("a swap of two letters counts as one slip", () => {
  expect(slips("rosza", "rozsa")).toBe(1);
  expect(slips("sci", "science")).toBe(0);
});

test("nearest place", () => {
  expect(nearestSpot(STATION.x + 5, STATION.z)).toBe(STATION);
  expect(nearestSpot(5000, 5000, 100)).toBeNull();
});
