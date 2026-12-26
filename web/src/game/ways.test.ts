import { expect, test } from "vitest";
import { nav, terrain } from "../player/walkers.testkit";
import { challengeFor } from "./challenge";
import { hasReached } from "./places";

/** Every daily race of a year: whoever follows the shown way must reach a finish that counts. */
test("the way of every daily race ends at its finish", () => {
  const seen = new Set<string>();
  const short: string[] = [];
  for (let day = 0; day < 366; day++) {
    const { from, to } = challengeFor(Date.UTC(2026, 11, 26, 19) + day * 864e5);
    if (seen.has(`${from.id} to ${to.id}`)) continue;
    seen.add(`${from.id} to ${to.id}`);
    for (const preferIndoor of [false, true]) for (const stepFree of [false, true]) {
      const route = nav.route(from.id, to.id, { preferIndoor, stepFree }, (x, z) => terrain.heightAt(x, z));
      // Not every place has a way without steps, and the page says so.
      if (!route && stepFree) continue;
      if (!route?.steps.some((step) => step.points.some((p) => hasReached(to.id, p.x, p.z)))) short.push(`${from.id} to ${to.id}${preferIndoor ? ", indoors" : ""}${stepFree ? ", no stairs" : ""}`);
    }
  }
  expect(seen.size).toBeGreaterThan(100);
  expect(short).toEqual([]);
}, 30_000);
