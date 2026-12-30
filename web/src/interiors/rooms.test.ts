import { afterEach, expect, test, vi } from "vitest";
import type { Baked, Part } from "./build";
import { Rooms, type Wish } from "./rooms";

/** Every step of making a square takes this long on the clock of these tests. */
const STEP = 0.5;
let clock = 0;

/** A square of one triangle per material, made in twenty steps. Its first corner lies at x = its number. */
function* square(name: string, families = ["paint"]): Generator<void, Baked> {
  for (let i = 0; i < 20; i++) {
    clock += STEP;
    yield;
  }
  const part = (): Part => ({
    position: new Float32Array(9).fill(Number(name)), normal: new Float32Array(9), uv: new Float32Array(6),
    tint: new Uint8Array(12), color: new Uint8Array(12), indoor: new Float32Array(12), index: new Uint32Array([0, 1, 2]),
  });
  return new Map(families.map((family) => [family, part()]));
}

/** Rooms, and the numbers of the squares that each material shows. */
function start(make = (_: string, name: string) => square(name), ready: (family: string) => boolean = () => true) {
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const shown = new Map<string, number[]>();
  const rooms = new Rooms(make, (family, geometry, visible) => {
    const { array } = geometry.getAttribute("position");
    shown.set(family, visible ? Array.from({ length: array.length / 9 }, (_, i) => array[i * 9]!) : []);
  }, ready);
  return { rooms, shown };
}

const wish = (...names: number[]): Wish[] => names.map((n) => ["shell", String(n)]);

afterEach(() => { vi.restoreAllMocks(); });

test("a frame never works on rooms for much longer than two milliseconds, and shows them when all are ready", () => {
  const { rooms, shown } = start();
  let frames = 0;
  for (; !shown.get("paint")?.length; frames++) {
    const before = clock;
    rooms.update(wish(1, 2, 3), [], false);
    expect(clock - before).toBeLessThanOrEqual(2 + 2 * STEP);
    expect(frames).toBeLessThan(100);
  }
  expect(frames).toBeGreaterThan(8);
  expect(shown.get("paint")).toEqual([1, 2, 3]);
});

test("after a jump everything is there in the same frame", () => {
  const { rooms, shown } = start();
  rooms.update(wish(1), [], true);
  expect(shown.get("paint")).toEqual([1]);
  rooms.update(wish(7, 8), wish(9), true);
  expect(shown.get("paint")).toEqual([7, 8]);
});

test("rooms that come next are made ahead and then need no work", () => {
  let made = 0;
  const { rooms, shown } = start((_, name) => {
    made++;
    return square(name);
  });
  rooms.update(wish(1), [], true);
  for (let i = 0; i < 60; i++) rooms.update(wish(1), wish(1, 2), false);
  expect([made, shown.get("paint")]).toEqual([2, [1]]);
  rooms.update(wish(1, 2), [], false);
  expect([made, shown.get("paint")]).toEqual([2, [1, 2]]);
});

test("the old picture stays until wet floors are ready", () => {
  const { rooms, shown } = start();
  rooms.update(wish(1, 2), [], true);
  rooms.renew();
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    rooms.update(wish(1, 2), [], false);
    seen.add(String(shown.get("paint")));
  }
  expect([...seen]).toEqual(["1,2"]);
});

test("a new material is handed over hidden before it is in sight, and hidden again when nothing is made of it", () => {
  const { rooms, shown } = start((_, name) => square(name, name === "2" ? ["paint", "brick"] : ["paint"]));
  rooms.update(wish(1), [], true);
  expect(shown.has("brick")).toBe(false);
  for (let i = 0; i < 60; i++) rooms.update(wish(1), wish(2), false);
  expect(shown.get("brick")).toEqual([]);
  rooms.update(wish(2), [], true);
  expect(shown.get("brick")).toEqual([2]);
  rooms.update(wish(1), [], true);
  expect(shown.get("brick")).toEqual([]);
});

test("rooms wait for the surface of a new material, but not for ever and not after a jump", () => {
  const surfaces = new Set(["paint"]);
  const { rooms, shown } = start((_, name) => square(name, name === "1" ? ["paint"] : ["paint", "brick"]), (family) => surfaces.has(family));
  rooms.update(wish(1), [], true);
  for (let i = 0; i < 40; i++) rooms.update(wish(1, 2), [], false);
  expect([shown.get("paint"), shown.get("brick")]).toEqual([[1], []]);
  surfaces.add("brick");
  for (let i = 0; i < 3; i++) rooms.update(wish(1, 2), [], false);
  expect([shown.get("paint"), shown.get("brick")]).toEqual([[1, 2], [2]]);

  surfaces.delete("brick");
  rooms.update(wish(1), [], true);
  for (let i = 0; i < 200; i++) rooms.update(wish(1, 3), [], false);
  expect(shown.get("brick")).toEqual([3]);
  rooms.update(wish(4), [], true);
  expect(shown.get("brick")).toEqual([4]);
});

test("rooms that nobody asked for in a minute are forgotten, on the screen or not, and made again when they are wanted", () => {
  const made: string[] = [];
  const { rooms, shown } = start((_, name) => {
    made.push(name);
    return square(name);
  });
  const wait = (seconds: number, wanted: Wish[], next: Wish[]) => {
    for (let i = 0; i < seconds; i++) {
      clock += 1000;
      rooms.update(wanted, next, false);
    }
  };
  rooms.update(wish(1, 2), [], true);
  wait(50, wish(1), wish(3));
  rooms.update(wish(1, 2), [], true);
  expect(made).toEqual(["1", "2", "3"]);
  wait(80, wish(1), wish(3));
  rooms.update(wish(1, 3), [], true);
  expect(made).toEqual(["1", "2", "3"]);
  rooms.update(wish(1, 2), [], true);
  expect(made).toEqual(["1", "2", "3", "2"]);
  wait(80, [], []);
  expect(shown.get("paint")).toEqual([]);
  rooms.update(wish(1, 2), [], true);
  expect([made.length, shown.get("paint")]).toEqual([6, [1, 2]]);
});
