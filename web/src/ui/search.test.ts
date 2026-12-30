import { expect, test } from "vitest";
import { search, slips, SPOTS } from "./search";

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

test("a room is found however it is written", () => {
  const ways = [
    "ST 148", "st148", "ST-148", "ST room 148", "st rm148", "room 148 ST", "Science Theatres 148", "science theatres148", "Science Theatres, Room 148",
    "Lecture Theatres 148", "sci theatres 148", "sience theatres 148",
  ];
  for (const query of ways) expect(search(query)[0], query).toMatchObject({ spot: { id: "ST" }, room: "148" });
  for (const query of ["MFH 2370a", "Murray Fraser Hall 2370A", "law 2370a"]) expect(search(query)[0], query).toMatchObject({ spot: { id: "MFH" }, room: "2370A" });
  expect(ids("ST 148"), "a whole code means one place").toEqual(["ST"]);
  expect(search("Engineering Block A 201")[0]).toMatchObject({ spot: { id: "ENA" }, room: "201" });
});

test("every place takes a room, after its code and after its name", () => {
  for (const spot of SPOTS) for (const query of [`${spot.id} 148`, `${spot.name} room 148`]) expect(search(query)[0], query).toMatchObject({ spot: { id: spot.id }, room: "148" });
});

test("the place stays while the number is being typed", () => {
  for (const typed of ["science theatres ", "science theatres 1", "science theatres 14"]) expect(first(typed), typed).toBe("ST");
});

test("a number that belongs to a name is no room", () => {
  for (const query of ["Electrical Switch Station 2", "SW68", "sw 68"]) expect(search(query)[0], query).toMatchObject({ spot: { id: "SW68" }, room: null });
});

test("nonsense and empty text find nothing", () => {
  for (const query of ["", "  -- ", "zzxqw", "(((", "148", "room 148", "zzxqw 148"]) expect(search(query)).toEqual([]);
});

test("nearer places come first when the match is equal", () => {
  expect(search("engineering", { x: -240, z: -164 })[0]!.spot.id).toBe("ENF");
});

test("a swap of two letters counts as one slip", () => {
  expect(slips("rosza", "rozsa")).toBe(1);
  expect(slips("sci", "science")).toBe(0);
});
