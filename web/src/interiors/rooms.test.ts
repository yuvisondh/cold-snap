import { afterEach, expect, test, vi } from "vitest";
import type { Baked, Part } from "./build";
import { Rooms, type Wish } from "./rooms";

/** Every step of making a square takes this long on the clock of these tests. */
const STEP = 0.5;
let clock = 0;

/** A square of one triangle per material, made in twenty steps or so many. Its first corner lies at x = its number. */
function* square(name: string, families = ["paint"], steps = 20): Generator<void, Baked> {
  for (let i = 0; i < steps; i++) {
    clock += STEP;
    yield;
  }
  const part = (): Part => ({
    position: new Float32Array(9).fill(Number(name)), normal: new Float32Array(9), uv: new Float32Array(6),
    tint: new Uint8Array(12), color: new Uint8Array(12), sheet: new Uint16Array(6), index: new Uint32Array([0, 1, 2]),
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

/** Squares of 16 m without end, as someone at x wants them: their own, the next one on their way, rooms 72 m around, nearest first, then what is in sight far down a hall, then things 44 m around. */
function around(x: number, tick: number): { wanted: Wish[]; steps: number[] } {
  const within = (reach: number) => {
    const found: [number, string][] = [];
    for (let c = -5; c <= 5; c++) for (let r = -5; r <= 5; r++) if (Math.hypot(c, r) * 16 <= reach) found.push([Math.hypot(c, r), String((Math.floor(x / 16) + c) * 100 + r)]);
    return found.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
  };
  // A look around goes on in every picture and finds another square now and then.
  const sight = Array.from({ length: 6 }, (_, k) => String((Math.floor(x / 16) + 6 + k) * 100 + ((Math.floor(tick / 20) * 7 + k) % 40)));
  const ahead = String((Math.floor(x / 16) + 1) * 100);
  const first = (names: string[]) => [...new Set([names[0]!, ahead, ...names])];
  return {
    wanted: [...first(within(72)).map((name) => ["shell", name] as const), ...sight.map((name) => ["far", name] as const), ...within(44).map((name) => ["details", name] as const)],
    steps: [1, 2, within(24).length],
  };
}

test.each([["walking", 1.5], ["led", 3.8], ["running", 6.2]])("nobody is without the rooms of their own square while %s, and no frame works on them for much longer than six milliseconds", (_, speed) => {
  const { rooms, shown } = start((_, name) => square(name, ["paint"], 60));
  const without: number[] = [];
  let longest = 0;
  for (let tick = 0; tick * speed < 60 * 300; tick++) {
    const x = (tick / 60) * speed;
    const { wanted, steps } = around(x, tick);
    const before = clock;
    rooms.update(wanted, [], tick === 0, steps);
    if (tick) longest = Math.max(longest, clock - before);
    if (!shown.get("paint")?.includes(Number(wanted[0]![1]))) without.push(x);
  }
  expect(without).toEqual([]);
  expect(longest).toBeLessThanOrEqual(6 + 2 * STEP);
});

test("who comes out where nothing is made yet stands in rooms at once, and the others follow bit by bit", () => {
  const { rooms, shown } = start();
  rooms.update(wish(1, 2), [], true);
  rooms.update(wish(5, 6, 7, 8), [], false, [1, 1, 3]);
  expect(shown.get("paint")).toEqual([5]);
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    clock += 16;
    const before = clock;
    rooms.update(wish(5, 6, 7, 8), [], false, [1, 1, 3]);
    expect(clock - before).toBeLessThanOrEqual(2 + 2 * STEP);
    seen.add(String(shown.get("paint")));
  }
  expect([...seen]).toEqual(["5", "5,6,7", "5,6,7,8"]);
});

test("who steps over to rooms that are ready does not wait for those that are being made", () => {
  const { rooms, shown } = start();
  rooms.update(wish(1), [], true);
  for (let i = 0; i < 9; i++) rooms.update(wish(1), wish(2, 3), false);
  const before = clock;
  rooms.update(wish(2, 3), [], false, [1]);
  expect([shown.get("paint"), clock - before]).toEqual([[2], 2 + STEP]);
});

test("rooms far away come and go twice a second at most, those close by at once", () => {
  const { rooms, shown } = start((_, name) => square(name, ["paint"], 2));
  rooms.update(wish(1, 2), [], true);
  const seen: string[] = [];
  for (let i = 0; i < 120; i++) {
    clock += 16;
    // A look down a hall finds another square in every picture, and after a second someone steps over to the next room.
    rooms.update(wish(i < 60 ? 1 : 3, 2, 10 + i), [], false, [1, 2]);
    if (seen.at(-1) !== String(shown.get("paint"))) seen.push(String(shown.get("paint")));
    expect(shown.get("paint")).toContain(i < 60 ? 1 : 3);
  }
  expect(seen.length).toBeLessThanOrEqual(6);
});

test("the same rooms in another order make no other picture", () => {
  const { rooms, shown } = start((_, name) => square(name, name === "9" ? ["brick"] : ["paint"]));
  rooms.update(wish(1, 2, 3), [], true);
  rooms.update(wish(3, 1, 2), [], false, [1]);
  rooms.update(wish(2, 3, 1, 9), [], true);
  expect([shown.get("paint"), shown.get("brick")]).toEqual([[1, 2, 3], [9]]);
});

test("rooms stay on the screen until the same rooms are made anew, also while others are missing", () => {
  const { rooms, shown } = start();
  rooms.update(wish(1, 2), [], true);
  rooms.renew();
  for (let i = 0; i < 60; i++) {
    clock += 16;
    rooms.update(wish(1, 2, 3), [], false, [1]);
    expect(shown.get("paint")!.slice(0, 2)).toEqual([1, 2]);
  }
  expect(shown.get("paint")).toEqual([1, 2, 3]);
});
