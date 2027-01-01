import { afterEach, describe, expect, it, vi } from "vitest";
import { leaveAt, next, type Class } from "./classes";

const at = (wall: string) => Date.parse(`${wall}:00-06:00`);
const one = (change: Partial<Class> = {}): Class => ({ course: "ZQZQ 301", spot: "EDC", room: "281", days: [1, 3, 5], time: "09:00", from: "2027-01-11", until: "2027-04-09", every: 1, except: [], ...change });

describe("the next class", () => {
  it("is the one that begins first from now on", () => {
    const later = one({ course: "ZQZQ 302", time: "14:00", days: [1, 2] });
    expect(next([later, one()], at("2027-01-11T08:00"))).toEqual({ at: at("2027-01-11T09:00"), classes: [one()] });
    expect(next([later, one()], at("2027-01-11T12:00"))).toEqual({ at: at("2027-01-11T14:00"), classes: [later] });
    expect(next([later, one()], at("2027-01-15T12:00"))!.at).toBe(at("2027-01-18T09:00"));
  });
  it("stays for whoever is a few minutes late", () => {
    expect(next([one()], at("2027-01-11T09:10"))!.at).toBe(at("2027-01-11T09:00"));
    expect(next([one()], at("2027-01-11T09:16"))!.at).toBe(at("2027-01-13T09:00"));
  });
  it("is both when two begin at once", () => {
    const other = one({ course: "ZQZQ 302", spot: "ST", room: "148" });
    expect(next([one(), other], at("2027-01-11T08:00"))!.classes).toEqual([one(), other]);
  });
  it("is none when no class is left, or none was ever there", () => {
    expect(next([one()], at("2027-04-09T12:00"))).toBeNull();
    expect(next([], at("2027-01-11T08:00"))).toBeNull();
  });
  it("is found a holiday away, and without an end", () => {
    expect(next([one({ until: "" })], at("2029-07-01T08:00"))!.at).toBe(at("2029-07-02T09:00"));
    expect(next([one()], at("2026-08-01T08:00"))!.at).toBe(at("2027-01-11T09:00"));
  });
});

it("says when to leave, and never too late", () => {
  expect(leaveAt(at("2027-01-11T09:00"), 361)).toBe(at("2027-01-11T08:53"));
  expect(leaveAt(at("2027-01-11T09:00"), 360)).toBe(at("2027-01-11T08:54"));
});

describe("what stays on the device", () => {
  const store = new Map<string, string>();
  const local = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  afterEach(() => { vi.unstubAllGlobals(); store.clear(); });
  /** As after the page was opened anew. */
  const fresh = () => { vi.resetModules(); return import("./classes"); };
  it("comes back, and is gone after one press", async () => {
    vi.stubGlobal("localStorage", local);
    (await fresh()).keep([one()]);
    const again = await fresh();
    expect(again.kept()).toEqual([one()]);
    again.forget();
    expect([store.size, again.kept(), (await fresh()).kept()]).toEqual([0, [], []]);
  });
  it("is none when it is damaged, and only for the visit when nothing may be stored", async () => {
    vi.stubGlobal("localStorage", local);
    for (const text of ["{", "null", "{}", "[1]", '[{"course":"x"}]']) store.set("cold-snap-classes", text), expect((await fresh()).kept(), text).toEqual([]);
    const denied = () => { throw new Error("denied"); };
    vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied });
    const { kept, keep, forget } = await fresh();
    expect(kept()).toEqual([]);
    keep([one()]);
    expect(kept()).toEqual([one()]);
    forget();
    expect(kept()).toEqual([]);
  });
});
