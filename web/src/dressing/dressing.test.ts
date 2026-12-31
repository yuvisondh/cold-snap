import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import frame from "../../../data/city/terrain.json";
import { gridOf, Heights, noiseTile, type MappedStreets } from "../streets/heights";
import { Line } from "../streets/lines";
import { LEAST } from "../streets/ramps";
import { pack, Shape } from "../streets/shape";
import { seeded } from "../world/random";
import { Terrain } from "../world/terrain";
import { CHUNK, KINDS, Maker, REACH, turnOf, type Dressing, type Level } from "./maker";
import type { Thing } from "./parts";
import { handrail, pieces, RAIL, stairRails, STYLES, type RailLook } from "./rails";
import { isOut, SEASONS, seasonOf, type Season } from "./season";

const read = (path: string) => readFileSync(new URL(`../../../data/${path}`, import.meta.url));
const json = <T>(path: string) => JSON.parse(read(path).toString()) as T;

const files = [json<Dressing>("city/dressing.json"), json<Dressing>("osm/dressing.json")];
const mapped = json<MappedStreets & { low: number[][][] }>("osm/streets.json");
const city = json<{ built: number[][][] }>("city/streets.json");
const paths = json<{
  nodes: { x: number; z: number }[];
  edges: { a: number; b: number; kind: string; pts?: [number, number][] }[];
  places: Record<string, { entrances: { wall: [number, number]; facing: number; kind: string }[] }>;
}>("osm/paths.json");
const bytes = read("city/terrain.bin");
const terrain = new Terrain(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer));
const make = (from = files, map = mapped, size: number = CHUNK.laptop) => new Maker(from, map, frame, gridOf(terrain, frame), size);
const maker = make();
/** Heights with the corrections from the map. */
const lifted = () => {
  const grid = gridOf(terrain, frame);
  for (const [i, y] of mapped.lift) grid[i] = y;
  return grid;
};
const plan = maker.plan();

/** Is a point inside a ring of x, z, x, z, ...? */
function inside(x: number, z: number, ring: number[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
  }
  return hit;
}

/** The box around points x, z, x, z, ..., half a metre wider on every side: what lies outside needs no exact look. */
function boxOf(p: number[]) {
  const [xs, zs] = [p.filter((_, i) => i % 2 === 0), p.filter((_, i) => i % 2 === 1)];
  return { x0: Math.min(...xs) - 0.5, x1: Math.max(...xs) + 0.5, z0: Math.min(...zs) - 0.5, z1: Math.max(...zs) + 0.5 };
}
const boxed = (areas: number[][][]) => areas.map(([outline, ...holes]) => ({ outline: outline!, holes, box: boxOf(outline!) }));
const [built, low] = [boxed(city.built), boxed(mapped.low)];
const within = (x: number, z: number, areas: typeof built) => areas.some(({ outline, holes, box }) => x > box.x0 && x < box.x1 && z > box.z0 && z < box.z1 && inside(x, z, outline) && !holes.some((h) => inside(x, z, h)));

/** Corners and middle of what a thing takes up on the ground, a little inside its outline. */
function footprint(thing: Thing): [number, number][] {
  const kind = KINDS[thing.k]!;
  if (!kind.box) {
    const r = Math.max((kind.post?.(thing) ?? 0.1) - 0.05, 0);
    return Array.from({ length: 13 }, (_, i) => [thing.x + (i && r) * Math.cos(i * 0.524), thing.z + (i && r) * Math.sin(i * 0.524)]);
  }
  const [w, , d] = kind.box(thing);
  const turn = turnOf(thing.h);
  return ([[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]) => {
    const [a, b] = [u * (w / 2 - 0.05), v * (d / 2 - 0.05)];
    return [thing.x + a * Math.cos(turn) + b * Math.sin(turn), thing.z - a * Math.sin(turn) + b * Math.cos(turn)];
  });
}

describe("things", () => {
  const solid = maker.things.filter((t) => KINDS[t.k]!.box || KINDS[t.k]!.post);
  const bollards = new Set(["bollard", "bollard_lit"]);

  // To the City all asphalt is one kind, and here it is the tennis courts.
  const onCourts = ({ k, x, z }: Thing) => k === "court" || (x > -601 && x < -562 && z > 116.5 && z < 176);

  it("stand outside buildings and off the roads", () => {
    const bad = solid.filter((t) => !onCourts(t) && footprint(t).some(([x, z]) => (t.y === undefined && within(x, z, built)) || (!bollards.has(t.k) && t.k !== "vent" && within(x, z, low))));
    expect(bad.map((t) => `${t.k} ${t.x},${t.z}`)).toEqual([]);
  });

  it("keep the whole length of a rack out of buildings and roads", () => {
    const bad = maker.things.filter((t) => t.k === "rack").filter((t) => {
      const [turn, half] = [turnOf(t.h), ((t.n ?? 5) - 1) * (t.c === "coil" ? 0.31 : 0.4)];
      return [-1, -0.5, 0, 0.5, 1].some((u) => {
        const [x, z] = [t.x + u * half * Math.cos(turn), t.z - u * half * Math.sin(turn)];
        return within(x, z, built) || within(x, z, low);
      });
    });
    expect(bad.map((t) => `rack ${t.x},${t.z}`)).toEqual([]);
  });

  it("leave every route line clear", () => {
    const lines = paths.edges.filter((e) => e.kind === "outdoor").map((e) => {
      const p = [paths.nodes[e.a]!, ...(e.pts ?? []).map(([x, z]) => ({ x, z })), paths.nodes[e.b]!].flatMap((p) => [p.x, p.z]);
      return { line: new Line(p), box: boxOf(p) };
    });
    const bad = solid.filter((t) => !bollards.has(t.k) && t.y === undefined).filter((t) => {
      const foot = footprint(t);
      const own = boxOf(foot.flat());
      const close = lines.filter(({ box }) => box.x0 < own.x1 && own.x0 < box.x1 && box.z0 < own.z1 && own.z0 < box.z1);
      return foot.some(([x, z]) => close.some(({ line }) => line.near(x, z).away < 0.45));
    });
    expect(bad.map((t) => `${t.k} ${t.x},${t.z}`)).toEqual([]);
  });

  it("keep doorways free", () => {
    const doors = Object.values(paths.places).flatMap((p) => p.entrances).flatMap((e) => {
      const a = (e.facing * Math.PI) / 180;
      return [0.5, 1.5, 2.5].map((d): [number, number] => [e.wall[0] + Math.sin(a) * d, e.wall[1] - Math.cos(a) * d]);
    });
    const bad = solid.filter((t) => !bollards.has(t.k) && footprint(t).some(([x, z]) => doors.some(([a, b]) => Math.hypot(a - x, b - z) < 0.7)));
    expect(bad.map((t) => `${t.k} ${t.x},${t.z}`)).toEqual([]);
  });

  it("let people round the edge of an open leaf", () => {
    // A leaf stands open with its edge 1.23 m out of the wall and 1.17 m aside, and a body is 0.56 m wide.
    const edges = json<{ kind: string; id: number; x: number; z: number; ax: number; az: number; inwards?: boolean }[]>("osm/openings.json")
      .filter((o) => o.kind === "door" && !o.inwards)
      .flatMap((o) => [-1.17, 1.17].map((s) => ({ id: o.id, x: o.x + o.ax * 1.23 - o.az * s, z: o.z + o.az * 1.23 + o.ax * s })));
    const bad = solid.filter((t) => t.y === undefined).flatMap((t) => {
      const [kind, turn] = [KINDS[t.k]!, turnOf(t.h)];
      const [w, , d] = kind.box?.(t) ?? [0, 0, 0];
      return edges.filter(({ x, z }) => {
        const [dx, dz] = [x - t.x, z - t.z];
        const [u, v] = [Math.abs(dx * Math.cos(turn) - dz * Math.sin(turn)) - w / 2, Math.abs(dx * Math.sin(turn) + dz * Math.cos(turn)) - d / 2];
        return Math.hypot(Math.max(u, 0), Math.max(v, 0)) - (kind.box ? 0 : (kind.post?.(t) ?? 0)) < 0.6;
      }).map(({ id }) => `${t.k} ${t.x},${t.z} at door ${id}`);
    });
    expect(bad).toEqual([]);
  });

  it("stand on the floor of every way cut into the ground", () => {
    expect(mapped.ramps.length).toBe(13);
    const ground = new Heights(frame, lifted(), new Uint8Array(0), 4);
    mapped.ramps.forEach(({ p, w, f, l, r }, way) => {
      // Where a side has no wall, the floor rises to the ground there. That slope runs out while a wall grows to 0.6 m.
      const spots = f.map((y, i) => ({ x: p[i * 2]!, z: p[i * 2 + 1]!, y: [l[i]!, r[i]!].reduce((sum, rim) => sum + (rim - y < LEAST ? rim : y + Math.max(3 * LEAST - 2 * (rim - y), 0)) / 2, 0) })).slice(1, -1);
      // Beside a single wall the smoothed ground comes down to the floor before the middle.
      const across = (x: number, z: number) => { const line = new Line(p), { lx, lz } = line.spot(line.near(x, z).s); return [-w / 2, 0, w / 2].map((o) => ground.base(x + lx * o, z + lz * o)); };
      expect(Math.max(...spots.flatMap(({ x, z, y }) => across(x, z).map((high) => high - y))), `way ${way}`).toBeGreaterThan(0.4);
      spots.forEach(({ x, z, y }, i) => expect(Math.abs(maker.foot({ k: "rack", x, z, h: 0 }) - y), `rack ${i} in way ${way}`).toBeLessThan(0.05));
      spots.slice(1).forEach((to, i) => {
        const [first] = pieces({ k: "chain_link", p: [spots[i]!.x, spots[i]!.z, to.x, to.z] }, maker.floor);
        if (first) expect(Math.abs(first.spots[0]![1] - spots[i]!.y), `fence ${i} in way ${way}`).toBeLessThan(0.05);
      });
    });
  });

  it("do not stand in each other", () => {
    const allowed = new Set(["platform flagpole"]);
    const bad: string[] = [];
    solid.forEach((a, i) => {
      for (const b of solid.slice(i + 1)) {
        if ((a.s && b.s && a.s !== b.s) || Math.hypot(a.x - b.x, a.z - b.z) > 9 || allowed.has([a.k, b.k].sort().reverse().join(" "))) continue;
        const kind = KINDS[a.k]!;
        const [w, , d] = kind.box?.(a) ?? [2 * kind.post!(a), 0, 2 * kind.post!(a)];
        const turn = turnOf(a.h);
        const hit = footprint(b).some(([x, z]) => {
          const [ex, ez] = [x - a.x, z - a.z];
          return Math.abs(ex * Math.cos(turn) - ez * Math.sin(turn)) < w / 2 - 0.04 && Math.abs(ex * Math.sin(turn) + ez * Math.cos(turn)) < d / 2 - 0.04;
        });
        if (hit) bad.push(`${a.k} ${a.x},${a.z} and ${b.k} ${b.x},${b.z}`);
      }
    });
    expect(bad).toEqual([]);
  });
});

describe("models", () => {
  const samples = new Map<string, Thing>();
  for (const thing of maker.things) samples.set(`${thing.k} ${thing.c ?? ""}`, thing);
  for (const k of Object.keys(KINDS)) if (![...samples.keys()].some((name) => name.startsWith(`${k} `))) samples.set(`${k} `, { k, x: 0, z: 0, h: 0 });

  const views = [true, false].flatMap((near) => SEASONS.map((season) => [near, season] as const));

  it.each([...samples])("%s is sound and stands on the ground", (_, thing) => {
    for (const [near, season] of views) {
      if (season !== "summer" && !KINDS[thing.k]!.turns) continue;
      const shape = new Shape(near, seeded(5));
      KINDS[thing.k]!.make(shape, thing, season);
      let [lowest, corners] = [Infinity, 0];
      for (const [look, part] of pack(shape)) {
        corners += part.index.length;
        expect(part.position.every(Number.isFinite)).toBe(true);
        expect(Math.max(...part.index)).toBeLessThan(part.position.length / 3);
        for (let i = 0; i < part.normal.length; i += 3) expect(Math.abs(Math.hypot(part.normal[i]!, part.normal[i + 1]!, part.normal[i + 2]!) - 1)).toBeLessThan(0.02);
        if (look !== "snow") for (let i = 1; i < part.position.length; i += 3) lowest = Math.min(lowest, part.position[i]!);
      }
      if (KINDS[thing.k]!.box || KINDS[thing.k]!.post) expect(lowest).toBeLessThan(0.02);
      expect(corners / 3).toBeLessThan(near ? 14000 : 1600);
    }
  });
});

describe("rails", () => {
  it("lay the lines of a playing field on the bumps of its lawn", () => {
    const heights = new Heights(frame, gridOf(terrain, frame), noiseTile(), 4);
    const parts = new Map(maker.chunk("-27,2", 3, "summer"));
    const position = [...parts.get("paint")!.position, ...parts.get("tinted")!.position];
    expect(position.length).toBeGreaterThan(100);
    const above = Array.from({ length: position.length / 3 }, (_, i) => {
      const [x, y, z] = [position[i * 3]!, position[i * 3 + 1]!, position[i * 3 + 2]!];
      return y - heights.base(x, z) - 0.022 * heights.noiseAt(x, z, 0) - 0.03 * heights.noiseAt(x, z, 1) - 0.004;
    });
    // The mark itself, and the blades that stand in it.
    expect(above.filter((y) => Math.abs(y - 0.015) < 0.004).length).toBeGreaterThan(100);
    expect(Math.min(...above)).toBeGreaterThan(-0.02);
    expect(Math.max(...above)).toBeLessThan(0.09);
  });

  /** Corners of all metal parts of the handrails on both sides: metres along the steps, metres to the left, height. */
  const corners = (stair: Maker["steps"]["stairs"][number], look?: RailLook) => stair.line.corners.slice(1).flatMap((end, piece) => {
    const shape = new Shape(true, seeded(1));
    stairRails(stair, shape, look, piece);
    const { position } = shape.parts.get("tinted")!;
    const start = stair.line.corners[piece]!;
    const { x, z, lx, lz } = stair.line.spot((start + end) / 2);
    return Array.from({ length: position.length / 3 }, (_, i) => {
      const [dx, dz] = [position[i * 3]! - x, position[i * 3 + 2]! - z];
      return { s: Math.min(Math.max((start + end) / 2 + dz * lx - dx * lz, start), end), left: dx * lx + dz * lz, y: position[i * 3 + 1]! };
    });
  });

  it("follow their steps within 5 cm", () => {
    for (const stair of maker.steps.stairs) {
      const line = handrail(stair);
      const at = (s: number) => {
        const i = Math.max(line.findIndex(([q]) => q >= s - 1e-6), 1);
        const [[s0, y0], [s1, y1]] = [line[i - 1]!, line[i]!];
        return y0 + ((y1 - y0) * (s - s0)) / (s1 - s0);
      };
      // Over the front edge of every step, and at the end of every landing.
      for (const [from, , y] of stair.treads) expect(Math.abs(at(from) - y - RAIL)).toBeLessThan(0.05);
      for (const { y } of corners(stair)) {
        expect(y).toBeGreaterThan(stair.bottom - 0.05);
        expect(y).toBeLessThan(stair.treads.at(-1)![2] + RAIL + 0.03);
      }
    }
  });

  // Ground that rises beside a ramp lifts the walls the rails stand on; the ramp itself stays, or moves with its ends.
  it.each([0, 0.5, -0.5, 1.5])("run along both sides of a ramp when the ground beside it lies %s m higher", (more) => {
    const ground = lifted();
    const beside = [...ground.keys()].filter((i) => Math.hypot(frame.x + (i % frame.cols) * frame.cell + 339, frame.z + Math.floor(i / frame.cols) * frame.cell + 273) < 3);
    expect(beside.length).toBeGreaterThan(3);
    const { steps } = make([], { ...mapped, lift: [...mapped.lift, ...beside.map((i): [number, number] => [i, ground[i]! + more])] });
    expect(steps.slopes.length).toBeGreaterThan(0);
    for (const ramp of steps.slopes) {
      const { line, half, slope, cheeks } = ramp;
      const on = (list: [number, number][], s: number) => {
        const i = Math.min(Math.max(list.findIndex(([at]) => at >= s), 1), list.length - 1);
        const [[s0, y0], [s1, y1]] = [list[i - 1]!, list[i]!];
        return y0 + ((y1 - y0) * (s - s0)) / (s1 - s0);
      };
      const all = corners(ramp, { mesh: "#45161a" });
      for (const side of [1, -1]) {
        const mine = all.filter(({ left }) => left * side > 0);
        for (const { left } of mine) expect(Math.abs(Math.abs(left) - half)).toBeLessThan(0.16);
        // The hand finds the rail at the same height everywhere, and it has a post at least every 1.6 metres.
        const top = mine.filter(({ s, y }) => Math.abs(y - on(slope!, s) - RAIL) < 0.03).map(({ s }) => s).sort((a, b) => a - b);
        expect(top[0]!).toBeLessThan(0.05);
        expect(top.at(-1)!).toBeGreaterThan(line.length - 0.05);
        top.slice(1).forEach((s, i) => expect(s - top[i]!).toBeLessThan(1.6 + half));
        for (const { s, y } of mine) expect(y - on(slope!, s) - RAIL).toBeLessThan(0.03);
        // Posts stand on the wall, or in front of it on the ramp where the wall is as high as the rail.
        const wall = cheeks[side > 0 ? 0 : 1];
        const front = Math.abs(mine[0]!.left) < half;
        for (const { s, y } of mine) expect(y - on(front ? slope! : wall, s)).toBeGreaterThan(-0.08);
      }
    }
  });

  it("stand on the ground at every post and end where they should", () => {
    for (const run of files.flatMap((f) => f.runs)) {
      const cut = pieces(run, maker.floor);
      expect(cut.length, `${run.k} ${run.p.slice(0, 2)}`).toBeGreaterThan(0);
      expect(cut[0]!.first && cut.at(-1)!.last).toBe(true);
      cut.slice(1).forEach((piece, i) => expect(piece.spots[0]).toEqual(cut[i]!.spots.at(-1)));
      if (run.y || STYLES[run.k]!.smooth) continue;
      for (const [x, y, z] of cut.flatMap((c) => c.spots)) expect(Math.abs(y - maker.floor(x, z))).toBeLessThan(0.05);
    }
  });

  it("never lay a railing of a raised terrace on the ground below it", () => {
    const fences = json<{ kind: string; points: [number, number][]; tags: Record<string, string> }[]>("osm/street.json").filter((t) => t.kind === "barrier=fence");
    const raised = fences.filter(({ tags }) => Number(tags.layer ?? 0) > 0 || Number(tags.level ?? 0) > 0);
    expect(raised.length).toBeGreaterThan(0);
    const beside = files.flatMap((f) => f.runs).filter((run) => raised.some(({ points }) => new Line(points.flat()).near(run.p[0]!, run.p[1]!).away < 0.3));
    // What is left of them stands on the walk that carries it, near its upper end.
    for (const { p, y } of beside) expect(Math.min(...(y ?? [-9])), `${p.slice(0, 2)}`).toBeGreaterThan(mapped.decks[0]!.y - 0.2);
    // The map does not say of every railing that it is raised.
    const under = files.flatMap((f) => f.runs).filter(({ p, y }) => !y && mapped.decks.some((deck) => p.some((x, i) => i % 2 === 0 && new Line(deck.p).near(x, p[i + 1]!).away < deck.w / 2)));
    expect(under.map(({ p }) => p)).toEqual([]);
  });
});

describe("the seasons", () => {
  it.each([[1, 14, "winter"], [4, 10, "winter"], [4, 11, "spring"], [7, 15, "summer"], [10, 10, "autumn"], [11, 1, "winter"], [12, 26, "winter"]] as const)("month %i, day %i is %s", (month, date, season) => {
    expect(seasonOf({ month, date })).toBe(season);
  });

  const winter = new Set(["grit", "shovel", "rope"]);
  const warm = new Set(["cafe", "red_chair", "chalk", "bag", "wire_flag", "goal", "field_line"]);

  // Photographs of August 2020 and of an October show this sand box, at the end of the raised walk.
  const kept = files[0]!.things.find((t) => t.k === "grit" && Math.hypot(t.x - 78.85, t.z - 46.6) < 0.1);

  it("leave the sand box of the raised walk outside all year", () => {
    expect(kept).toBeDefined();
    expect(kept!.s).toBeUndefined();
  });

  it("are written on everything that belongs to one of them", () => {
    const all = files.flatMap((f) => [...f.things, ...f.runs]).filter((t) => t !== kept);
    for (const kind of [...winter, ...warm]) expect(all.some((t) => t.k === kind), kind).toBe(true);
    const bad = all.filter((t) => t.s !== (winter.has(t.k) ? "winter" : warm.has(t.k) ? "warm" : undefined));
    expect(bad.map((t) => `${t.k} ${t.s}`)).toEqual([]);
  });

  // One maker serves every season in which the same things are away.
  const makers = new Map<string, Maker>();
  const lacking = (other: "winter" | "warm") => {
    if (!makers.has(other)) makers.set(other, make(files.map((f) => ({ ...f, things: f.things.filter((t) => t.s !== other), runs: f.runs.filter((r) => r.s !== other) }))));
    return makers.get(other)!;
  };

  // The squares must look as if the things of the other seasons had never been in the data.
  it.each([["summer", "winter"], ["autumn", "winter"], ["spring", "winter"], ["winter", "warm"]] as const)("leave no trace in %s of what belongs to %s", (season, other) => {
    const without = lacking(other);
    const left = without.plan();
    const known = new Set(left.chunks);
    const kinds = other === "winter" ? winter : warm;
    const count = (m: Maker, name: string) => m.chunk(name, 3, season).reduce((sum, [, p]) => sum + p.index.length, 0);
    for (const name of plan.changing) {
      const here = maker["squares"].get(name)!;
      // The same things make the same square. Models are shared within a kind, so no thing of these kinds may be here either.
      if (![...here.things, ...here.pieces.map((p) => p.run)].some((t) => kinds.has(t.k)) && isDeepStrictEqual(here, without["squares"].get(name))) continue;
      expect(count(maker, name), name).toBe(known.has(name) ? count(without, name) : 0);
    }
    expect(left.posts).toEqual(plan.posts);
    expect(left.blocks).toEqual(plan.blocks);
    expect(left.out[other]).toEqual({ blocks: [], seats: [], loose: [] });
    expect(isOut(other, season)).toBe(false);
  });

  it("bring flowers only in summer and most bicycles in autumn", () => {
    const size = (thing: Thing, season: Season) => {
      const shape = new Shape(true, seeded(5));
      KINDS[thing.k]!.make(shape, thing, season);
      return [...pack(shape).values()].reduce((sum, p) => sum + p.index.length, 0);
    };
    const tub = maker.things.find((t) => t.k === "tub")!;
    for (const season of ["winter", "spring", "autumn"] as const) expect(size(tub, season)).toBeLessThan(size(tub, "summer") * 0.8);
    const racks = maker.things.filter((t) => t.k === "rack");
    const bikes = SEASONS.map((season) => racks.reduce((sum, t) => sum + size(t, season), 0));
    expect(bikes[0]!).toBeLessThan(bikes[1]!);
    expect(bikes[1]!).toBeLessThan(bikes[3]!);
    expect(bikes[2]!).toBeLessThan(bikes[3]!);
  });
});

describe("the whole layer", () => {
  const triangles = (m: Maker, name: string, level: Level, season: Season) => m.chunk(name, level, season).reduce((sum, [, p]) => sum + p.index.length / 3, 0);

  it("comes out the same every time", () => {
    const again = make();
    expect(again.plan()).toEqual(plan);
    for (const name of plan.chunks.slice(0, 12)) expect(again.chunk(name, 3, "summer")).toEqual(maker.chunk(name, 3, "summer"));
  });

  const phone = make(files, mapped, CHUNK.phone);
  const squares = { laptop: { own: maker, ...plan }, phone: { own: phone, ...phone.plan() } };

  // In the worst frame every shadow map is drawn at once: three on a laptop, two on a phone.
  it.each(SEASONS.flatMap((season) => [["laptop", season, 3, 200_000], ["phone", season, 2, 67_000]] as const))("stays inside its budget on a %s in %s", (tier, season, maps, most) => {
    const [near, shaded, middle, far] = REACH[tier];
    const size = CHUNK[tier];
    const { own, chunks, tall } = squares[tier];
    for (const [x, z] of [[76, 34], [45, 0], [93, 70], [-118, 71], [-190, 60], [-110, -190], [-200, -70], [57, -100], [-357, 227], [-343, -276], [-586, 132], [375, 455]] as const) {
      let [drawn, again] = [0, 0];
      for (const name of chunks) {
        const [c, r] = name.split(",").map(Number) as [number, number];
        const away = Math.hypot(Math.max(c * size - x, 0, x - c * size - size), Math.max(r * size - z, 0, z - r * size - size));
        const level = away < near ? 3 : away < shaded ? 2 : away < middle ? 1 : away < far && tall.includes(name) ? 0 : null;
        if (level === null) continue;
        const count = triangles(own, name, level, season);
        drawn += count;
        if (level > 1) again += count;
      }
      expect(drawn + again * maps, `${x},${z}: ${drawn} drawn, ${again} with shadows`).toBeLessThan(most);
    }
  });

  it("offers seats that face the right way", () => {
    expect(plan.seats.length).toBeGreaterThan(300);
    const seat = plan.seats.find((s) => Math.hypot(s.x - 81.4, s.z - 30.35) < 2.4)!;
    expect(Math.abs(seat.heading - 199)).toBeLessThan(1);
    for (const s of [...plan.seats, ...plan.out.warm.seats]) expect(s.y - maker.floor(s.x, s.z)).toBeGreaterThan(0.2);
  });
});
