import { expect, test } from "vitest";
import { nav, terrain } from "../player/walkers.testkit";
import { hasReached } from "./reached";
import { WALKS } from "./walks.testkit";

test("whoever follows the shown way reaches the place", () => {
  const short: string[] = [];
  for (const { from, to } of WALKS) {
    for (const preferIndoor of [false, true]) for (const stepFree of [false, true]) {
      const route = nav.route(from.id, to, { preferIndoor, stepFree }, (x, z) => terrain.heightAt(x, z));
      // Not every place has a way without steps, and the page says so.
      if (!route && stepFree) continue;
      if (!route?.steps.some((step) => step.points.some((p) => hasReached(to, p.x, p.z)))) short.push(`${from.id} to ${to}${preferIndoor ? ", indoors" : ""}${stepFree ? ", no stairs" : ""}`);
    }
  }
  expect(short).toEqual([]);
}, 30_000);
