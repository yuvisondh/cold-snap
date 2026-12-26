import { expect, test } from "vitest";
import doors from "../../../data/osm/doors.json";
import { openPassport } from "./passport";
import { hasReached, outlineOf, placeAt, placeById, PLACES, startOf } from "./places";
import { openSave } from "./save";

test("a place is stamped once, and the first visit is reported once", () => {
  const save = openSave(null);
  const passport = openPassport(save);
  const ict = placeById("ICT")!;
  expect(passport.visit(300, -300)).toBeNull();
  expect(passport.visit(ict.x, ict.z, 77)?.id).toBe("ICT");
  expect(passport.visit(ict.x, ict.z, 99)).toBeNull();
  expect(save.stamps).toEqual([{ placeId: "ICT", at: 77 }]);
  expect(openPassport(save).visit(ict.x, ict.z)).toBeNull();
});

test("progress adds up by category", () => {
  const save = openSave(null);
  const passport = openPassport(save);
  const before = passport.progress();
  const total = before.reduce((sum, row) => sum + row.total, 0);
  expect(before.every((row) => row.found === 0 && row.total > 0)).toBe(true);
  expect(total).toBe(passport.places.length);
  for (const place of passport.places) passport.visit(place.x, place.z);
  expect(passport.progress().every((row) => row.found === row.total)).toBe(true);
});

test("every building can be reached, starts lie outside, and shared buildings keep their own part", () => {
  for (const place of PLACES) {
    expect(outlineOf(place).length, place.id).toBeGreaterThan(0);
    expect(hasReached(place.id, place.x, place.z), place.id).toBe(true);
    if (place.id !== "STATION") expect(placeAt(startOf(place).x, startOf(place).z, 0), place.id).toBeNull();
  }
  expect(hasReached("ICT", -306, -267)).toBe(false);
  expect(placeAt(-306, -267)?.id).toBe("CCIT");
  for (const [id, spots] of Object.entries(doors)) for (const [x, z] of spots as [number, number][]) {
    expect(hasReached(id, x, z), `door of ${id} at ${x}, ${z}`).toBe(true);
    expect(placeAt(x, z)?.id).toBe(id);
  }
});
