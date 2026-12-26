import { expect, test } from "vitest";
import { challengeFor, raceBetween } from "./challenge";
import { finishRun } from "./results";
import { openSave, type Disk } from "./save";
import { MILD, runRace } from "./test-runner";

const disk = (text: string | null = null, full = false): Disk & { text: string | null } => ({
  text,
  get() { return this.text; },
  set(value) { if (full) return false; this.text = value; return true; },
});
const NOON = Date.UTC(2027, 1, 3, 18);
const DAY = 86_400_000;

test("broken saves start fresh or keep the parts that still make sense", () => {
  for (const bad of ["", "{", "null", "[]", "7", '{"player":5,"stamps":[1],"bests":"x","daysPlayed":-3,"friends":{}}']) {
    const save = openSave(disk(bad));
    expect(save.daysPlayed).toBe(0);
    expect(save.player).toMatch(/^[0-9a-f]{32}$/);
    expect(save.stamps).toEqual([]);
  }
  const half = openSave(disk('{"nickname":"Kestrel","daysPlayed":9,"lastDay":"2027-01-01","bests":{"A>B":{"ms":"fast"}},"stamps":{"ICT":5,"SB":"soon"}}'));
  expect([half.nickname, half.daysPlayed, half.bests, half.stamps]).toEqual(["Kestrel", 9, {}, [{ placeId: "ICT", at: 5 }]]);
});

test("a full or blocked disk still lets you play", () => {
  const save = openSave(disk(null, true));
  save.addStamp("ICT", 1);
  expect(save.stamps).toHaveLength(1);
  expect(save.working).toBe(false);
  const blocked = openSave({ get() { throw new Error("denied"); }, set() { throw new Error("denied"); } });
  blocked.addStamp("ICT", 1);
  expect(blocked.stamps).toHaveLength(1);
});

test("the player id survives a reload and two tabs do not erase each other", () => {
  const shared = disk();
  const one = openSave(shared);
  const two = openSave(shared);
  expect(two.player).toBe(one.player);
  one.addStamp("ICT", 1);
  two.addStamp("SB", 2);
  expect(openSave(shared).stamps.map((s) => s.placeId).sort()).toEqual(["ICT", "SB"]);
});

test("days played counts each day once and never goes down", () => {
  const store = disk();
  const save = openSave(store);
  const race = raceBetween("STATION", "ICT")!;
  for (const [day, count] of [["2027-02-01", 1], ["2027-02-01", 1], ["2027-02-09", 2], ["2027-01-01", 2]] as const) {
    finishRun(runRace({ ...race, date: day }, MILD, { save }), save);
    expect(save.daysPlayed).toBe(count);
  }
  expect(openSave(store).daysPlayed).toBe(2);
});

test("personal bests only improve and keep their ghost", () => {
  const save = openSave(disk());
  const race = raceBetween("STATION", "ICT")!;
  const slow = finishRun(runRace(race, MILD, { speed: 3.8 }), save)!;
  const quick = finishRun(runRace(race, MILD), save)!;
  const slowAgain = finishRun(runRace(race, MILD, { speed: 3 }), save)!;
  expect([slow.best, quick.best, slowAgain.best]).toEqual([true, true, false]);
  expect(save.bestOf(race)).toMatchObject({ ms: quick.ms, recording: quick.recording });
});

test("one ranked run a day, used from the moment it starts", () => {
  const save = openSave(disk());
  const race = challengeFor(NOON);
  expect(save.hasRacedToday(NOON)).toBe(false);
  const first = runRace(race, MILD, { save, mode: "ranked" });
  expect(first.mode).toBe("ranked");
  expect(save.hasRacedToday(NOON)).toBe(true);
  finishRun(first, save);
  expect(save.today).toMatchObject({ day: race.date, recording: first.recording, sent: false });
  expect(runRace(race, MILD, { save, mode: "ranked" }).mode).toBe("practice");
  expect(save.today!.recording).toBe(first.recording);
  expect(save.hasRacedToday(NOON + DAY)).toBe(false);
});

test("a practice race between chosen places can never be ranked", () => {
  const save = openSave(disk());
  expect(runRace(raceBetween("STATION", "ICT")!, MILD, { save, mode: "ranked" }).mode).toBe("practice");
});

test("friend codes are accepted the way people type them", () => {
  const save = openSave(disk());
  expect([save.addFriend("abcd-2345"), save.addFriend("ABCD2345"), save.addFriend("hello"), save.addFriend("ABCD10OI")]).toEqual([true, true, false, false]);
  expect(save.friends).toEqual(["ABCD2345"]);
});
