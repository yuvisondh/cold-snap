import { afterEach, expect, test } from "vitest";
import { goalOf, rooms, search, slips, SPOTS, spotById, stairless } from "./search";

/** Invented rooms. */
const know = (...ids: string[]) => { rooms.known = new Map(ids.map((id) => [id, { floor: "1" }])); };
afterEach(() => know());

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

test("a room that we know comes first, however it is written and as soon as its number begins", () => {
  know("KNB 9926", "KNB 9926A", "KNB 993", "KNA 9910", "SH 9926");
  const found = (query: string) => search(query).map(({ spot, room }) => `${spot.id} ${room}`);
  for (const query of ["KNB 9926", "knb9926", "Kinesiology B 9926", "kinesiology block b, room 9926"]) expect(found(query), query).toEqual(["KNB 9926", "KNB 9926A"]);
  expect(found("knb 99")).toEqual(["KNB 993", "KNB 9926", "KNB 9926A"]);
  // Two blocks fit the word, and only one has the room.
  expect(found("kinesiology 9910")).toEqual(["KNA 9910"]);
  expect(goalOf(spotById("KNB")!, "9926")).toBe("KNB 9926");
});

test("a room that we do not know leads to its own building, not to the same number elsewhere", () => {
  know("KNA 9910");
  expect(search("Kinesiology B 9910")).toMatchObject([{ spot: { id: "KNB" }, room: "9910" }]);
  expect(goalOf(spotById("KNB")!, "9910")).toBe("KNB");
  expect(goalOf(spotById("KNB")!, null)).toBe("KNB");
});

test("the place stays while the number is being typed", () => {
  for (const typed of ["science theatres ", "science theatres 1", "science theatres 14"]) expect(first(typed), typed).toBe("ST");
});

test("a number that belongs to a name is no room", () => {
  for (const query of ["Electrical Switch Station 2", "SW68", "sw 68"]) expect(search(query)[0], query).toMatchObject({ spot: { id: "SW68" }, room: null });
});

test("small words round the one that counts do not stop a search", () => {
  for (const thing of ["coffee", "gym", "library", "train", "scurfeild", "st 148", "Science A", "Engineering Block A 201", "Science A room 148"]) {
    for (const ask of [`where can i get ${thing}`, `Where is the ${thing}?`, `how do I get to ${thing}`, `i am looking for a ${thing}, please`, `${thing} near me`]) {
      expect(search(ask), ask).toEqual(search(thing));
    }
  }
  expect(ids("where can i eat")).toEqual(ids("eat"));
});

test("\"building\" after the one that counts does not stop a search, and stays a word where a name has it", () => {
  for (const thing of ["math", "engg", "engineering", "science", "law", "gym", "residence"]) {
    for (const ask of [`${thing} building`, `${thing} bldg`, `where is the ${thing} building`]) expect(ids(ask), ask).toEqual(ids(thing));
  }
  expect(ids("math building")[0]).toBe("MS");
  for (const ask of ["general services building", "where is the general services building"]) expect(ids(ask), ask).toEqual(["GS"]);
  expect(ids("where is the grounds building")[0]).toBe("GR");
});

test("what is inside a building finds it, where nothing has that name itself", () => {
  const found = (query: string) => search(query).map(({ spot, via }) => `${spot.id} ${via}`);
  for (const ask of ["bookstore", "where is the bookstore", "the university bookstore"]) expect(found(ask), ask).toEqual(["MSC University of Calgary Bookstore"]);
  expect(found("starbucks").sort()).toEqual(["MSC Starbucks", "YA Starbucks"]);
  expect(found("tim hortons")).toEqual(["MSC Tim Hortons"]);
  // A library is a place of its own. What is in none of our lists stays unknown.
  expect(search("library").map(({ via }) => via)).not.toContain("Business Library");
  for (const query of ["washroom", "registrar", "bank", "medical"]) expect(search(query), query).toEqual([]);
});

test("who asks for an elevator or comes with a wheelchair is meant by ways without stairs", () => {
  for (const typed of ["elevator", "Elevators", "elev", "lift", "wheelchair", "wheel", "accessible", "accessibility", "no stairs", "without stairs", "step-free", "where is the elevator", "wheelchair library"]) expect(stairless(typed), typed).toBe(true);
  for (const typed of ["", "el", "stairs", "electrical", "lifting", "library", "ict 121", "math"]) expect(stairless(typed), typed).toBe(false);
  expect(search("wheelchair library")).toEqual(search("library"));
  expect(search("elevator")).toEqual([]);
});

test("nonsense and empty text find nothing", () => {
  for (const query of ["", "  -- ", "zzxqw", "(((", "148", "room 148", "zzxqw 148", "where can i", "where is a zzxqw", "where is room 148", "room 1", "where is room 2"]) expect(search(query)).toEqual([]);
});

test("nearer places come first when the match is equal", () => {
  expect(search("engineering", { x: -240, z: -164 })[0]!.spot.id).toBe("ENF");
});

test("a swap of two letters counts as one slip", () => {
  expect(slips("rosza", "rozsa")).toBe(1);
  expect(slips("sci", "science")).toBe(0);
});
