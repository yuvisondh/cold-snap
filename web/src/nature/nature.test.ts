import { readFileSync } from "node:fs";
import { DataTexture, NodeMaterial, PerspectiveCamera, type InstancedBufferAttribute, type InstancedBufferGeometry, type Mesh } from "three/webgpu";
import { texture } from "three/tsl";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GroundKind } from "../world/ground";
import { seeded } from "../world/random";
import { CAMPUS, type World } from "../world/world";
import { Area, Planted, type GroundFile } from "./areas";
import { Grass, growth, tallest } from "./grass";
import { Impostors } from "./impostors";
import { Litter, lying } from "./litter";
import { sprigSheet } from "./pictures";
import { hedges, plant, plantCampus, withMapped, without, type GardenFile, type OsmFile, type Plant, type PlantingFile, type TreeFile } from "./place";
import { BUDGET, Library, PlantField, viewer } from "./plants";
import { Rocks } from "./rocks";
import { melt, surface } from "./sdf";
import { straw } from "./season";
import { growAll, growSprays } from "./species";

const read = <T>(file: string) => JSON.parse(readFileSync(new URL(`../../../data/${file}`, import.meta.url), "utf8")) as T;
const city = read<TreeFile>("city/trees.json");
const kinds = growAll();
const place = () => plant(city.rows.slice(0, 400), () => 3, (kind) => ({ kind, shape: kind, height: 10, spread: 3, evergreen: false }));

describe("shapes", () => {
  it("exist for every kind in the data, in the same order", () => {
    expect([...Object.keys(kinds).filter((name) => !["clipped", "willow"].includes(name)), "boulder"]).toEqual(city.kinds);
  });

  it("come in at least three sizes per tree", () => {
    for (const name of ["elm", "poplar", "aspen", "birch", "crabapple", "spruce", "pine"]) expect(kinds[name]!.shapes.length, name).toBeGreaterThanOrEqual(3);
  });

  it("have no broken numbers, no wood below the ground and no long stray pieces", () => {
    for (const [name, { shapes }] of Object.entries(kinds)) {
      for (const { wood, leaves, sprays, limbs } of shapes) {
        for (const list of [wood, leaves, sprays, limbs]) expect(list.every(Number.isFinite), name).toBe(true);
        let lowest = 0;
        let longest = 0;
        for (let i = 0; i < wood.length; i += 8) {
          lowest = Math.min(lowest, wood[i + 1]!, wood[i + 5]!);
          longest = Math.max(longest, Math.hypot(wood[i]! - wood[i + 4]!, wood[i + 1]! - wood[i + 5]!, wood[i + 2]! - wood[i + 6]!));
        }
        expect(lowest, name).toBeGreaterThan(-0.35);
        expect(longest, name).toBeLessThan(1.5);
      }
    }
  });

  it("stay within 60,000 triangles for a whole tree", () => {
    for (const [name, { shapes }] of Object.entries(kinds)) {
      for (const { wood, leaves, limbs, sprays } of shapes) expect((wood.length / 8 + leaves.length / 12 + sprays.length / 12 + (limbs.length / 12) * 12) * 2, name).toBeLessThan(60_000);
    }
  });

  it("have a full crown on every side, as spruces in the open do", () => {
    // Small ones have only a handful of boughs to a side.
    for (const { leaves, height } of kinds.spruce!.shapes.filter((s) => s.height > 10)) {
      const bands = Array.from({ length: 7 }, (_, band) => Array.from({ length: 6 }, (_, side) => {
        let reach = 0;
        for (let i = 0; i < leaves.length; i += 12) {
          const [x, y, z] = [leaves[i]!, leaves[i + 1]!, leaves[i + 2]!];
          const turn = (Math.atan2(z, x) / (2 * Math.PI) + 1) % 1;
          if (Math.floor((y / height) * 10) === band + 1 && Math.floor(turn * 6) === side) reach = Math.max(reach, Math.hypot(x, z));
        }
        return reach;
      }));
      const mean = bands.map((sides) => sides.reduce((sum, r) => sum + r, 0) / 6);
      bands.forEach((sides, band) => {
        expect(Math.min(...sides) / mean[band]!, `${height} m, band ${band}`).toBeGreaterThan(0.65);
        if (band) expect(mean[band]! / mean[band - 1]!, `${height} m, band ${band}`).toBeLessThan(1.1);
      });
    }
  });

  it("grow the same on every visit", () => {
    const again = growAll();
    for (const name of ["elm", "spruce", "dogwood"]) expect(again[name]!.shapes[1]!.wood).toEqual(kinds[name]!.shapes[1]!.wood);
    expect(growSprays()[0]!.leaves).toEqual(growSprays()[0]!.leaves);
  });
});

describe("pictures of twigs", () => {
  it("stay in their frames, or leaves of one kind hang on the bare twigs of another", () => {
    for (const { leaves, height } of growSprays()) {
      let lowest = 0;
      for (let i = 0; i < leaves.length; i += 12) {
        const [, y, , length, , up, , half] = leaves.slice(i, i + 12) as unknown as number[];
        lowest = Math.min(lowest, y! + Math.min(0, up! * length!) - half! * Math.sqrt(1 - up! ** 2));
      }
      // The few needles that still do are cut off there.
      expect(lowest / height).toBeGreaterThan(-0.025);
    }
  });
});

describe("placement", () => {
  it("is the same on every visit", () => expect(place()).toEqual(place()));

  it("keeps a low shrub as grown until 20 m away, but not each of a thousand reeds", () => {
    const low = (juicy: boolean) => plant([[0, 0, 0, 0.8, 0.7, 0]], () => 0, (kind) => ({ kind, shape: 0, height: 1, spread: 0.8, evergreen: false, juicy }))[0]!;
    expect(low(false).importance * BUDGET.laptop.impostor).toBeGreaterThan(20);
    expect(low(true).importance * BUDGET.laptop.impostor).toBeLessThan(12);
  });

  it("moves a guessed tree onto a mapped one instead of adding a second", () => {
    const file: TreeFile = { kinds: city.kinds, rows: [[10, 10, 0, 9, 3, 0.2]] };
    const rows = withMapped(file, { rows: [[11, 10, 2], [80, 80, 1], [90, 90, 1]] }, (x) => x < 85);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.slice(0, 3)).toEqual([11, 10, city.kinds.indexOf("spruce")]);
  });
});

describe("grass", () => {
  // A road west of 0, a path from 0 to 2, a wall east of 20, lawn between.
  const kindAt = (x: number): GroundKind => (x < 0 ? "road" : x < 2 ? "path" : x < 20 ? "grass" : "building");
  const grow = (x: number, near: Plant[] = []) => growth({ ground: { kindAt } as never }, near, x, 5);
  const average = (x: number) => Array.from({ length: 200 }, (_, i) => growth({ ground: { kindAt } as never }, [], x, i * 1.7).density).reduce((a, b) => a + b) / 200;

  it("never grows on roads or in buildings", () => {
    expect(grow(-3).density).toBe(0);
    expect(grow(25).density).toBe(0);
  });

  it("puts weeds on paving into the crack at a wall, and leaves the forecourt before it clean", () => {
    const court = { ground: { kindAt: (x: number) => (x < 20 ? "paved" : "building") } } as never;
    const weeds = (x: number) => Array.from({ length: 400 }, (_, i) => growth(court, [], x, i * 0.7).density).filter((d) => d > 0.05).length;
    // A few clumps, no row: 2 to 12 of 100 places.
    expect(weeds(19.9)).toBeGreaterThan(8);
    expect(weeds(19.9)).toBeLessThan(48);
    expect(weeds(19.6)).toBe(0);
  });

  it("ends with the campus, beyond which nobody knows where the roads are", () => {
    const lawn = (x: number, z: number) => growth({ ground: { kindAt: () => "grass" } as never }, [], x, z).density;
    expect(lawn(88, CAMPUS.minZ + 2)).toBeGreaterThan(0);
    expect(lawn(88, CAMPUS.minZ - 1)).toBe(0);
    expect(lawn(CAMPUS.maxX + 1, 0)).toBe(0);
  });

  it("is thinner beside the path and longer against the wall", () => {
    expect(average(2.2)).toBeLessThan(average(10) * 0.7);
    expect(grow(19.8).long).toBeGreaterThan(grow(10).long);
  });

  it("never grows on a flight of stairs or a deck, though the ground map calls half of them grass", () => {
    const { steps, decks } = read<Record<"steps" | "decks", { p: number[]; w: number }[]>>("osm/streets.json");
    const planted = new Planted({ prairie: [], beds: [] }, [], read<PlantingFile>("osm/planting.json").stairs);
    const lawn = (x: number, z: number) => growth({ ground: { kindAt: () => "grass" } } as never, [], x, z, planted).density;
    expect(steps.length).toBeGreaterThan(50);
    const [on, beside]: [number[], number[]] = [[], []];
    for (const { p, w } of [...steps, ...decks]) {
      for (let i = 0; i + 3 < p.length; i += 2) {
        const [ax, az, bx, bz] = p.slice(i, i + 4) as [number, number, number, number];
        const far = Math.hypot(bx - ax, bz - az);
        const at = (t: number, aside: number) => lawn(ax + (bx - ax) * t + ((bz - az) / far) * aside, az + (bz - az) * t - ((bx - ax) / far) * aside);
        for (const t of [0, 0.25, 0.5, 0.75, 1]) for (const aside of [-0.5, 0, 0.5]) on.push(at(t, aside * w));
        beside.push(at(0.5, w / 2 + 1), at(0.5, -w / 2 - 1));
      }
    }
    expect(Math.max(...on)).toBe(0);
    // The lawn goes on right beside them.
    expect(beside.filter((d) => d > 0).length / beside.length).toBeGreaterThan(0.6);
  });

  it("hardly grows under a spruce", () => {
    const spruce = { x: 10, z: 5, spread: 3, trunk: 0.2, evergreen: true } as Plant;
    expect(grow(10.5, [spruce]).density).toBeLessThan(grow(10.5).density * 0.4);
  });
});

describe("prairie and beds", () => {
  const square = (x: number, size: number): [number, number][] => [[x, 0], [x + size, 0], [x + size, size], [x, size], [x, 0]];
  const planted = new Planted({ prairie: [[square(0, 20)]], beds: [[square(30, 4)]] }, [[50, 5, 1]]);

  it("knows how far inside an outline a point lies, holes left out", () => {
    const ring = new Area([square(0, 20), [[8, 8], [12, 8], [12, 12], [8, 12], [8, 8]]]);
    expect(ring.depth(3, 10)).toBeCloseTo(3);
    expect(ring.depth(7, 10)).toBeCloseTo(1);
    expect(ring.depth(10, 10)).toBe(0);
    expect(ring.depth(-1, 10)).toBe(0);
  });

  it("keeps grass out of the bark", () => {
    expect(growth({ ground: { kindAt: () => "grass" } as never }, [], 32, 2, planted).density).toBeLessThan(0.05);
    expect(planted.bark(50.5, 5)).toBe(true);
    expect(planted.bark(52, 5)).toBe(false);
  });

  it("turns to straw when the photos of Swann Mall show it", () => {
    const on = (date: string) => straw(Date.parse(date));
    expect(on("2026-07-30")).toBe(0);
    expect(on("2026-09-14")).toBe(0);
    expect(on("2026-10-08")).toBeGreaterThan(0.3);
    expect(on("2026-10-08")).toBeLessThan(0.7);
    expect(on("2026-12-26")).toBe(1);
    expect(on("2027-02-01")).toBe(1);
  });

  it("leaves out what is not there without moving the other rows", () => {
    const { rows } = without(city, [1]);
    expect(rows[1]![2]).toBe(-1);
    expect(rows[2]).toEqual(city.rows[2]);
  });
});

describe("the whole campus", () => {
  it("finds a shape of the right kind and a sound size for every plant in the data", () => {
    const library = new Library(kinds, growSprays());
    const planting = read<PlantingFile>("osm/planting.json");
    const beyond = read<GardenFile>("distance/trees.json");
    const { plants, gardens } = plantCampus(library, city, read<OsmFile>("osm/trees.json"), planting, beyond, () => true, () => 0);
    const real = city.rows.filter(([, , kind]) => city.kinds[kind] !== "boulder").length;
    expect(plants.length).toBeGreaterThan(real - planting.gone.length + planting.rows.length);
    const { names } = library;
    expect(gardens.length).toBe(beyond.rows.length);
    const wrong = [...plants, ...gardens].filter((p) => {
      const shape = library.shapes[p.shape];
      return !shape || !kinds[names[p.kind]!]!.shapes.includes(shape) || ![p.x, p.y, p.z, p.wide, p.tall].every(Number.isFinite) || p.tall <= 0 || p.wide <= 0;
    });
    expect(wrong).toEqual([]);
    expect(plants.filter((p) => names[p.kind] === "clipped").length).toBeGreaterThan(100);
  });
});

describe("lawns", () => {
  it("are mown: 5 to 8 cm at 200 points in courts and beside walks, longer only in tufts at walls and trunks", () => {
    const ground = read<GroundFile & { lawns: GroundFile["beds"] }>("osm/ground.json");
    const lawns = [...ground.lawns, ...ground.prairie].map((r) => new Area(r));
    const on = (x: number, z: number) => lawns.some((a) => a.depth(x, z) > 0);
    const world = { ground: { kindAt: (x: number, z: number) => (on(x, z) ? "grass" : "path") } } as never;
    const planted = new Planted(ground, []);
    const random = seeded(200);
    const heights: number[] = [];
    while (heights.length < 200) {
      const { x0, x1, z0, z1 } = lawns[Math.floor(random() * lawns.length)]!.bounds;
      const [x, z] = [x0 + (x1 - x0) * random(), z0 + (z1 - z0) * random()];
      if (!on(x, z)) continue;
      const { long } = growth(world, [], x, z, planted);
      heights.push(long);
      // The longest single blade, stalks included, stays below the knee.
      expect(tallest(long)).toBeLessThan(0.4);
    }
    heights.sort((a, b) => a - b);
    expect(heights[10]!).toBeGreaterThan(0.045);
    expect(heights[190]!).toBeLessThan(0.085);
  });
});

describe("hedges", () => {
  it("stand close enough on their line to grow together", () => {
    const row = hedges([[[0, 0], [10, 0], [10, 4]]], 10);
    expect(row.every(([x, z]) => z === 0 || x === 10)).toBe(true);
    for (let i = 1; i < row.length; i++) expect(Math.hypot(row[i]![0] - row[i - 1]![0], row[i]![1] - row[i - 1]![1])).toBeLessThan(0.8);
    const { height, spread } = kinds["clipped"]!.shapes[0]!;
    expect(spread / height).toBeGreaterThan(0.45);
  });
});

describe("fallen leaves", () => {
  it("lie thick in October, thin in summer, and some stay until spring", () => {
    expect(lying(1, 0.4)).toBeGreaterThan(0.8);
    expect(lying(0, 1)).toBeLessThan(0.1);
    expect(lying(0, 0)).toBeCloseTo(0.4);
  });
});

describe("signed distance fields", () => {
  it("make a closed skin at the right place", () => {
    const ball = surface((x, y, z) => Math.hypot(x, y, z) - 0.5, [-0.7, -0.7, -0.7], [0.7, 0.7, 0.7], 0.1);
    const [position, index] = [ball.getAttribute("position"), ball.getIndex()!.array];
    const far = Array.from({ length: position.count }, (_, i) => Math.hypot(position.getX(i), position.getY(i), position.getZ(i)));
    expect(Math.min(...far)).toBeGreaterThan(0.48);
    expect(Math.max(...far)).toBeLessThan(0.52);
    const edges = new Set<string>();
    for (let i = 0; i < index.length; i += 3) for (let e = 0; e < 3; e++) edges.add(`${index[i + e]},${index[i + ((e + 1) % 3)]}`);
    expect([...edges].every((e) => edges.has(e.split(",").reverse().join(",")))).toBe(true);
  });

  it("melt two shapes where they meet and leave them alone elsewhere", () => {
    expect(melt(0.1, 0.1, 0.2)[0]).toBeLessThan(0.1);
    expect(melt(0.1, 0.9, 0.2)).toEqual([0.1, 0]);
    expect(melt(0.9, 0.1, 0.2)).toEqual([0.1, 1]);
  });
});

describe("pictures of trees", () => {
  it("wait until the leaves are painted", () => {
    const picture = (size: number) => new DataTexture(new Uint8Array(size * size * 4), size, size);
    const node = texture(picture(1));
    const leaf = new NodeMaterial();
    leaf.maskNode = node.a.greaterThan(0.5) as never;
    const world = { material: () => leaf };
    expect(sprigSheet(world)).toBeNull();
    const painted = picture(4);
    node.value = painted;
    expect(sprigSheet(world)).toBe(painted);
  });
});

describe("surfaces", () => {
  afterEach(() => void vi.restoreAllMocks());

  it("are built without a complaint from three.js, which leaves out what it complains about", () => {
    const said = [vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    const material = () => ({ with: (parts: object) => Object.assign(new NodeMaterial(), parts) });
    for (const tier of ["laptop", "phone"] as const) {
      const world = { tier, posts: [], material, terrain: { heightAt: () => 0 }, heightAt: () => 0, ground: { kindAt: () => "grass" } } as unknown as World;
      const [library, planted] = [new Library(kinds, growSprays()), new Planted({ prairie: [], beds: [] }, [])];
      for (const Part of [PlantField, Impostors]) new Part(world, library, place(), new DataTexture(new Uint8Array(4), 1, 1));
      new Grass(world, [], planted);
      new Litter(world, library, [], planted);
      new Rocks(world, city);
    }
    for (const spy of said) expect(spy.mock.calls).toEqual([]);
  });
});

describe("walking", () => {
  afterEach(() => void vi.restoreAllMocks());

  // Every question to the ground moves this clock on, so the load of the machine does not matter. The steps are chosen
  // so that a strip of lawn and a row of leaves cost what they did when measured, about 10 and 15 ms, or more.
  let clock = 0;

  /** Grass and leaves in a made-up park. */
  function park() {
    const kindAt = (x: number, z: number): GroundKind => ((clock += 0.0007), Math.abs(z) < 2 ? "path" : Math.hypot(x % 40, z - 14) < 4 ? "building" : "grass");
    const camera = new PerspectiveCamera(60, 1.6, 0.1, 500);
    const material = () => ({ with: () => new NodeMaterial() });
    const world = { tier: "laptop", posts: [], camera, material, ground: { kindAt }, heightAt: (x: number, z: number) => ((clock += 0.001), Math.sin(x / 9) + z / 50) } as unknown as World;
    const trees = Array.from({ length: 200 }, (_, i) => ({ x: (i % 40) * 5, z: Math.floor(i / 40) * 7 - 14, spread: 3, trunk: 0.2, evergreen: i % 5 === 0, kind: i % 3 }) as Plant);
    const planted = new Planted({ prairie: [], beds: [[[[30, 4], [40, 4], [40, 9], [30, 9]]]] }, []);
    const library = new Library(kinds, growSprays());
    const [grass, litter] = [new Grass(world, trees, planted), new Litter(world, library, trees, planted)];
    const step = (x: number, slice: number) => {
      camera.position.set(x, 1.7, 0.5);
      camera.lookAt(x + 10, 1.5, 0.5);
      camera.updateMatrixWorld();
      viewer.value.copy(camera.position);
      const from = clock;
      grass.update(from + slice);
      litter.update(from + slice);
      return clock - from;
    };
    const finished = () => {
      const count = (litter.mesh.geometry as InstancedBufferGeometry).instanceCount;
      const lying = ["spot", "sort"].map((name) => (litter.mesh.geometry.getAttribute(name).array as Float32Array).slice(0, count * 4));
      return { grass: (grass["data"] as Float32Array).slice(), lying };
    };
    return { step, finished };
  }

  it("never holds up a frame, and grows the same as all at once", () => {
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const [slow, hasty] = [park(), park()];
    slow.step(20, 2);
    hasty.step(20, Infinity);
    // Whoever arrives looks round first.
    for (let frame = 0; frame < 240; frame++) slow.step(20, 2);
    let [longest, before] = [0, 0];
    // Then a jog of 4 m/s at 60 frames a second, and a second of rest at the end.
    for (let frame = 1; frame <= 900; frame++) {
      const x = 20 + Math.min(frame, 840) / 15;
      longest = Math.max(longest, slow.step(x, 2));
      before = Math.max(before, hasty.step(x, Infinity));
    }
    expect(before).toBeGreaterThan(20);
    expect(longest).toBeLessThan(5);
    expect(slow.finished()).toEqual(hasty.finished());
    expect(slow.finished().lying[0]!.length).toBeGreaterThan(1000);
  });

  it.each(["laptop", "phone"])("fits the pictures of all far plants on one sheet that WebGPU allows on a %s", (tier) => {
    const world = { tier, material: () => ({ with: (parts: object) => Object.assign(new NodeMaterial(), parts) }) } as unknown as World;
    const library = new Library(kinds, growSprays());
    const { target } = new Impostors(world, library, place(), new DataTexture(new Uint8Array(4), 1, 1)).pictures;
    expect(Math.max(target.width, target.height)).toBeLessThanOrEqual(8192);
    // Every plant keeps a whole number of pixels, and enough of them.
    expect(target.height % library.shapes.length).toBe(0);
    expect(target.height / library.shapes.length).toBeGreaterThan(tier === "phone" ? 90 : 160);
  });

  it("gets a new list of far plants over several frames, but at once after a jump", () => {
    const world = { tier: "laptop", material: () => ({ with: (parts: object) => Object.assign(new NodeMaterial(), parts) }) } as unknown as World;
    const library = new Library(kinds, growSprays());
    const [walker, jumper, fresh] = [0, 1, 2].map(() => new Impostors(world, library, place(), new DataTexture(new Uint8Array(4), 1, 1))) as [Impostors, Impostors, Impostors];
    const list = ({ objects }: Impostors) => (objects[0] as Mesh).geometry.getAttribute("place") as InstancedBufferAttribute;
    for (const far of [walker, jumper]) far.update({ x: 0, z: 0 });
    expect(list(walker).version).toBe(1);
    walker.update({ x: 12, z: 5 });
    expect(list(walker).version).toBe(1);
    for (let frame = 0; frame < 60; frame++) walker.update({ x: 13, z: 5 });
    fresh.update({ x: 12, z: 5 });
    expect(list(walker).version).toBe(2);
    expect(list(walker).array).toEqual(list(fresh).array);
    jumper.update({ x: 400, z: 5 });
    expect(list(jumper).version).toBe(2);
  });
});
