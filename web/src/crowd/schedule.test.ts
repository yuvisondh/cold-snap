import { describe, expect, it } from "vitest";
import { busy, calgary, changeover, commute, late } from "./schedule";

const at = (text: string) => calgary(Date.parse(text));

describe("the university day", () => {
  it("reads Calgary's clock wherever the visitor is", () => {
    expect(at("2026-10-07T16:52:00Z")).toMatchObject({ day: 3, month: 10, date: 7 });
    expect(at("2026-10-07T16:52:00Z").minute).toBeCloseTo(10 * 60 + 52);
  });

  it("fills the paths at ten to the hour on Monday, Wednesday and Friday", () => {
    expect(busy(at("2026-10-07T10:54:00-06:00"))).toBeGreaterThan(0.9);
    expect(busy(at("2026-10-07T10:30:00-06:00"))).toBeLessThan(0.45);
  });

  it("follows 75-minute classes on Tuesday and Thursday", () => {
    expect(changeover(at("2026-10-08T10:54:00-06:00"))).toBe(1);
    expect(changeover(at("2026-10-08T09:55:00-06:00"))).toBe(0);
    expect(changeover(at("2026-10-07T09:55:00-06:00"))).toBe(1);
  });

  it("is quiet at night, at weekends, over the holidays and in bitter cold", () => {
    expect(busy(at("2026-10-07T03:00:00-06:00"))).toBeLessThan(0.02);
    expect(busy(at("2026-10-10T13:00:00-06:00"))).toBeLessThan(0.16);
    expect(busy(at("2026-12-25T10:54:00-06:00"))).toBeLessThan(0.13);
    expect(busy(at("2027-01-20T10:54:00-06:00"), -32)).toBeLessThan(0.5);
  });

  it("brings people by train in the morning and takes them home in the afternoon", () => {
    const [morning, afternoon] = [commute(at("2026-10-07T08:30:00-06:00")), commute(at("2026-10-07T16:30:00-06:00"))];
    expect(morning.off).toBeGreaterThan(morning.on * 3);
    expect(afternoon.on).toBeGreaterThan(afternoon.off * 3);
  });

  it("knows when people are running late", () => {
    expect(late(at("2026-10-07T11:01:00-06:00"))).toBeGreaterThan(0.9);
    expect(late(at("2026-10-07T10:52:00-06:00"))).toBe(0);
  });
});
