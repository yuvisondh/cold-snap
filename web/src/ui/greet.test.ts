import { existsSync, readdirSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { Door } from "../ranked";
import { greeting, progress, still } from "./greet";
import { entrance } from "./pictures";
import { fakePage, look } from "./page.testkit";

beforeAll(fakePage);

test("every prepared picture is there, one for each season and shape of screen, and none too many", () => {
  const wanted = (["july", "october", "snow"] as const).flatMap((season) => [true, false].map((upright) => still(season, upright)));
  for (const url of wanted) expect(existsSync(new URL(`../../public${url}`, import.meta.url)), url).toBe(true);
  expect(readdirSync(new URL("../../public/start", import.meta.url)).filter((name) => /laptop|phone/.test(name) && !wanted.includes(`/start/${name}`))).toEqual([]);
});

test("both ways in have a picture for summer and for snow", () => {
  for (const way of ["explore", "ranked"] as const) for (const when of ["july", "snow"] as const) expect(existsSync(new URL(`../../public${entrance(way, when)}`, import.meta.url)), `${way} ${when}`).toBe(true);
});

test("the first page says what it is and offers two ways in", () => {
  const { name, choices } = greeting({ explore: () => {}, ranked: () => {} });
  expect(look(name).words.join(" ")).toBe("Unofficial student project Cold Snap");
  expect(look(choices).controls).toBe(2);
  expect(look(choices).words.length).toBeLessThanOrEqual(12);
});

test("the dots show today's round once it has begun, and none before", () => {
  const doors = (["fits", "nothing", "out", "open", "closed", "closed"] as const).map((state, i) => ({ door: i + 1, state }) as Door);
  expect(progress(null)).toBeNull();
  expect(progress({ doors })).toEqual({ done: 3, of: 6 });
});
