import { afterEach, describe, expect, it, vi } from "vitest";
import { calgary } from "../format";
import { placeOf, read, take } from "./calendar";
import { next } from "./classes";

/*
 * Every file here is invented. No calendar of the university has been seen yet, so how it writes the place ("EDC 281") is an
 * assumption, and so is that the course stands in the title.
 */

const NOW = Date.parse("2027-01-04T18:00:00Z"); // Monday noon in Calgary
const file = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\r\n");
const event = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const WEEKLY = ["SUMMARY:ZQZQ 301 - Lecture 01", "LOCATION:EDC 281", "DTSTART;TZID=America/Edmonton:20270111T090000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20270410T055959Z"];
const classes = (...events: string[]) => read(file(...events), NOW)!.classes;
/** When the classes of a file begin, on Calgary's clock. */
const starts = (events: string[], count: number) => {
  const found = classes(...events), at: string[] = [];
  for (let now = NOW; at.length < count;) {
    const one = next(found, now);
    if (!one) break;
    at.push(calgary(one.at).toISOString().slice(0, 16).replace("T", " "));
    now = one.at + 3_600_000;
  }
  return at;
};

describe("a class that comes back every week", () => {
  it("is kept as course, room, days and time", () => {
    expect(classes(event(...WEEKLY))).toEqual([{ course: "ZQZQ 301", spot: "EDC", room: "281", days: [1, 3, 5], time: "09:00", from: "2027-01-11", until: "2027-04-09", every: 1, except: [] }]);
  });
  it("leaves out excluded dates, however they are written", () => {
    const less = event(...WEEKLY, "EXDATE;TZID=America/Edmonton:20270113T090000,20270115T090000", "EXDATE;VALUE=DATE:20270118", "EXDATE:20270120T150000Z");
    expect(starts([less], 3)).toEqual(["2027-01-11 09:00", "2027-01-22 09:00", "2027-01-25 09:00"]);
  });
  it("ends with its last date", () => {
    expect(next(classes(event(...WEEKLY)), Date.parse("2027-04-09T16:00:00Z"))).toBeNull();
    // A repeat that ends at eight does not have the class at nine of that day.
    expect(classes(event(...WEEKLY.slice(0, 3), "RRULE:FREQ=WEEKLY;BYDAY=FR;UNTIL=20270122T140000Z"))[0]!.until).toBe("2027-01-21");
  });
  it("ends after a number of times, and comes every second week", () => {
    expect(starts([event(...WEEKLY.slice(0, 3), "RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=3;BYDAY=MO,WE")], 9)).toEqual(["2027-01-11 09:00", "2027-01-13 09:00", "2027-01-25 09:00"]);
  });
  it("comes on the day it began where no day is named", () => {
    expect(classes(event(...WEEKLY.slice(0, 3), "RRULE:FREQ=WEEKLY"))[0]).toMatchObject({ days: [1], until: "" });
  });
  it("moves to another room for one day", () => {
    const moved = event("UID:zq1", "RECURRENCE-ID;TZID=America/Edmonton:20270113T090000", "SUMMARY:ZQZQ 301", "LOCATION:ST 148", "DTSTART;TZID=America/Edmonton:20270113T100000");
    const found = classes(event("UID:zq1", ...WEEKLY), moved);
    const second = next(found, Date.parse("2027-01-12T18:00:00Z"))!;
    expect(second.classes).toMatchObject([{ spot: "ST", room: "148", time: "10:00" }]);
    expect(starts([event("UID:zq1", ...WEEKLY), moved], 3)).toEqual(["2027-01-11 09:00", "2027-01-13 10:00", "2027-01-15 09:00"]);
  });
});

describe("Calgary's clock", () => {
  it("has not changed since spring 2026, whatever old rules a file brings along", () => {
    const old = ["BEGIN:VTIMEZONE", "TZID:America/Edmonton", "BEGIN:STANDARD", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "TZOFFSETFROM:-0600", "TZOFFSETTO:-0700", "END:STANDARD", "END:VTIMEZONE"].join("\r\n");
    const found = classes(old, event(...WEEKLY));
    // The second Sunday of March was the old day of the change.
    const [before, after] = ["2027-03-12T06:00:00Z", "2027-03-15T06:00:00Z"].map((at) => new Date(next(found, Date.parse(at))!.at).toISOString());
    expect([before, after]).toEqual(["2027-03-12T15:00:00.000Z", "2027-03-15T15:00:00.000Z"]);
  });
  it("is what a time in UTC is turned into, also over midnight", () => {
    expect(classes(event("SUMMARY:ZQZQ 301", "LOCATION:EDC 281", "DTSTART:20270112T003000Z"))[0]).toMatchObject({ time: "18:30", from: "2027-01-11", until: "2027-01-11", days: [1] });
    // A repeat that begins in UTC keeps its hour over the old day of the change, and the hour is the same in June.
    expect(starts([event("SUMMARY:ZQZQ 301", "LOCATION:EDC 281", "DTSTART:20270301T150000Z", "RRULE:FREQ=WEEKLY;COUNT=3")], 3)).toEqual(["2027-03-01 09:00", "2027-03-08 09:00", "2027-03-15 09:00"]);
    expect(classes(event("LOCATION:EDC 281", "DTSTART:20270621T150000Z"))[0]!.time).toBe("09:00");
  });
  it("is what a time without a zone is on", () => {
    expect(classes(event("LOCATION:EDC 281", "DTSTART:20270111T090000"))[0]).toMatchObject({ time: "09:00", from: "2027-01-11" });
  });
  describe("on a device that lives elsewhere or still changes Alberta's clock", () => {
    const home = process.env.TZ;
    afterEach(() => { if (home === undefined) delete process.env.TZ; else process.env.TZ = home; vi.unstubAllGlobals(); });
    it("stays the same, because nothing asks the device for a zone", () => {
      vi.stubGlobal("Intl", undefined);
      for (const zone of ["America/Denver", "Asia/Tokyo"]) {
        process.env.TZ = zone;
        // Denver goes back an hour in winter, as Alberta did.
        expect(new Date("2027-01-11T15:00:00Z").getHours()).toBe(zone === "Asia/Tokyo" ? 0 : 8);
        expect(next(classes(event(...WEEKLY)), NOW)!.at, zone).toBe(Date.parse("2027-01-11T15:00:00Z"));
        expect(classes(event("LOCATION:EDC 281", "DTSTART:20270111T150000Z"))[0]!.time, zone).toBe("09:00");
      }
    });
  });
});

describe("the place", () => {
  it("is a building's code or name, with a room", () => {
    expect(["EDC 281", "EDC281", "EDC-281", "Main Campus, EDC 281 (Lecture)", "Education Classroom Block 281", "Room 281, Education Classroom Block"].map(placeOf)).toEqual(Array(6).fill({ spot: "EDC", room: "281" }));
    expect(["SS 06", "EDC 281O", "TFDL", "Olympic Oval"].map(placeOf)).toEqual([{ spot: "SS", room: "06" }, { spot: "EDC", room: "281O" }, { spot: "TFDL", room: "" }, { spot: "OO", room: "" }]);
  });
  it("is never guessed", () => {
    expect(["", "Online", "Home", "TBA", "ZQB 100", "Gym", "281"].map(placeOf)).toEqual(Array(7).fill(null));
    expect(read(file(event("SUMMARY:ZQZQ 301", "LOCATION:Online", "DTSTART:20270112T003000Z")), NOW)).toMatchObject({ classes: [], left: 1 });
  });
});

describe("what else stands in a file", () => {
  it("is dropped: names, numbers, notes and text that wants to be code", () => {
    const text = JSON.stringify(read(file("X-WR-CALNAME:Zq Student 30099999", event(...WEEKLY.slice(1), "SUMMARY:<img src=x onerror=alert(1)> ZQZQ 301 Zq Teacher", "DESCRIPTION:Student 30099999", "ATTENDEE;CN=Zq Student:mailto:zq@example.com", "BEGIN:VALARM", "SUMMARY:QZQZ 999", "END:VALARM")), NOW));
    expect(text).toContain("ZQZQ 301");
    for (const gone of ["Zq", "30099999", "<", "example", "QZQZ"]) expect(text).not.toContain(gone);
  });
  it("does not become a course where none is named", () => {
    expect(classes(event(...WEEKLY.slice(1), "SUMMARY:<b>Chess</b> in EDC 281"))[0]!.course).toBe("");
  });
  it("may be folded, quoted and in lower case", () => {
    expect(classes(["begin:vevent", "summary:ZQZ", " Q 301", 'dtstart;tzid="(UTC-07:00) Mountain Time":20270111T090000', "location:Main\\, EDC 281", "end:vevent"].join("\n"))[0]).toMatchObject({ course: "ZQZQ 301", spot: "EDC", time: "09:00" });
  });
  it("counts as left out: whole days, called off, and repeats that are not weekly", () => {
    const odd = [event("LOCATION:EDC 281", "DTSTART;VALUE=DATE:20270111"), event(...WEEKLY, "STATUS:CANCELLED"), event("SUMMARY:Zq", ...WEEKLY.slice(1, 3), "RRULE:FREQ=MONTHLY")];
    expect(read(file(...odd), NOW)).toMatchObject({ classes: [], left: 3 });
  });
});

describe("a file somebody gives us", () => {
  const give = (text: string) => take(new Blob([text]), NOW);
  it("says one plain sentence when it cannot be used", async () => {
    expect(await give("PK\u0003\u0004 not a calendar")).toEqual({ classes: [], said: "No calendar is in this file. Look for one that ends in .ics." });
    expect(await give("x".repeat(5_000_001))).toEqual({ classes: [], said: "This file is too large for a class calendar." });
    expect(await give(file())).toEqual({ classes: [], said: "No class with a campus room is in this file." });
    expect(await give(file(event("SUMMARY:ZQZQ 301", "LOCATION:EDC 281", "DTSTART:20260912T150000Z")))).toEqual({ classes: [], said: "All classes in this file are over." });
  });
  it("says what was found and what was left out, each class once", async () => {
    const online = (title: string) => event(`SUMMARY:${title}`, "LOCATION:Online", "DTSTART:20270112T003000Z");
    const day = (date: string) => event("SUMMARY:ZQZQ 303", "LOCATION:ST 148", `DTSTART:${date}T140000`);
    expect((await give(file(event(...WEEKLY)))).said).toBe("1 class found.");
    expect((await give(file(event(...WEEKLY), day("20270112"), day("20270119"), online("ZQZQ 302"), online("ZQZQ 302")))).said).toBe("2 classes found. 1 left out: no campus room or time we can read.");
    expect((await give(file(event(...WEEKLY), online("ZQZQ 302"), online("Zq")))).said).toBe("1 class found. 2 left out: no campus room or time we can read.");
  });
  it("never throws and never hangs on broken ones", async () => {
    const broken = ["BEGIN:VCALENDAR", "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:99999999T999999Z\nLOCATION:EDC 281\nRRULE:FREQ=WEEKLY;BYDAY=ZZ;INTERVAL=0;COUNT=-1\nEND:VEVENT",
      file(event("DTSTART", "LOCATION", "RRULE:")), file(event(...WEEKLY.slice(0, 3), "RRULE:FREQ=WEEKLY;INTERVAL=0;COUNT=999999999;UNTIL=x", "EXDATE:x,,"))];
    for (const text of broken) expect((await give(text)).said, text).toEqual(expect.any(String));
    const before = performance.now();
    await give("BEGIN:VCALENDAR\n" + "BEGIN:VEVENT\nBEGIN:VALARM\n".repeat(190_000));
    await give("BEGIN:VCALENDAR\nBEGIN:VEVENT\nLOCATION:" + "EDC ".repeat(1_200_000));
    expect(performance.now() - before).toBeLessThan(3000);
  });
});
