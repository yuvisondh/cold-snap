import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { later } from "./later";

it("settles when it is told to, and not before", async () => {
  const { promise, resolve } = later<string>();
  expect(await Promise.race([promise, Promise.resolve("still open")])).toBe("still open");
  resolve("done");
  expect(await promise).toBe("done");
});

it("does without what Safari before 17.4 does not have, everywhere in the site", () => {
  const root = new URL("../", import.meta.url);
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"));
  expect(files.length).toBeGreaterThan(100);
  const code = (name: string) => readFileSync(new URL(name, root), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
  expect(files.filter((name) => /\bwithResolvers\b|\b(?:Map|Object)\.groupBy\b/.test(code(name)))).toEqual([]);
});
