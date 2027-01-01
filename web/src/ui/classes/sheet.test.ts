import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { typed } from "./sheet";

const NOW = Date.parse("2027-01-04T18:00:00Z");
beforeEach(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} }));
afterEach(() => vi.unstubAllGlobals());

it("makes a class out of what somebody types", () => {
  expect(typed({ course: " zqzq 301 ", place: "edc 281", days: [1, 3], time: "09:00" }, NOW)).toEqual({ course: "ZQZQ 301", spot: "EDC", room: "281", days: [1, 3], time: "09:00", from: "2027-01-04", until: "", every: 1, except: [] });
  expect(typed({ course: "", place: "Science Theatres 148", days: [2], time: "14:30" }, NOW)).toMatchObject({ course: "", spot: "ST", room: "148" });
});
it("says the one thing that is missing", () => {
  const full = { course: "", place: "EDC 281", days: [1], time: "09:00" };
  expect(typed({ ...full, place: "<b>ZQB 100" }, NOW)).toBe("No building found. Write the room like EDC\u00a0281.");
  expect(typed({ ...full, days: [] }, NOW)).toBe("Pick at least one day.");
  expect(typed({ ...full, time: "" }, NOW)).toBe("When does it begin?");
});
