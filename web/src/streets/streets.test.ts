import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BufferGeometry, DoubleSide, Float32BufferAttribute, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Ray, Raycaster, Vector3, Vector4, type Object3D } from "three";
import { describe, expect, test, vi } from "vitest";
import plaza from "../../../data/city/plaza.json";
import frame from "../../../data/city/terrain.json";
import { seeded } from "../world/random";
import { Terrain } from "../world/terrain";
import { Decks } from "./decks";
import { KINDS } from "./furniture";
import { heapHeights, heapPlace, mound } from "./heaps";
import { ringGrid } from "./ground";
import { gridOf, Heights, HIDE, kerb, lying, noiseTile, TILE, UNITS, type CityStreets, type MappedStreets, type Tracks } from "./heights";
import { Line } from "./lines";
import { Maker } from "./maker";
import { Ramps } from "./ramps";
import { sectorsSeen, SECTORS } from "./sectors";
import { pack, Shape } from "./shape";
import { SIGN_KINDS } from "./signs";
import { Runs } from "./stage";
import { Tiles, type Door } from "./tiles";

// The first test of a file builds many ground tiles, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 120000 });

const data = new URL("../../../data/", import.meta.url);
const MODELS = new URL("../../public/models/", import.meta.url);
const read = <T>(path: string) => JSON.parse(readFileSync(new URL(path, data), "utf8")) as T;
const bytes = readFileSync(new URL("city/terrain.bin", data));
const terrain = new Terrain(new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2));
const mapped = read<MappedStreets>("osm/streets.json");
const tiles = new Tiles(read<CityStreets>("city/streets.json"), mapped, read<Tracks>("osm/rail.json"));
const rough = tiles.rough();
const grid = gridOf(terrain, frame);
const maker = new Maker(read<CityStreets>("city/streets.json"), mapped, tiles, frame, grid, 4);
const { heights, steps } = maker;

describe("ground grid", () => {
  test("has no gaps between its rings", () => {
    const { position, index } = ringGrid(16, 0.125, 5);
    const at = (i: number) => `${position[i * 3]},${position[i * 3 + 1]}`;
    const open = new Map<string, number>();
    for (const list of index) {
      for (let i = 0; i < list.length; i += 3) {
        const [a, b, c] = [at(list[i]!), at(list[i + 1]!), at(list[i + 2]!)];
        // Rim points folded onto their neighbour leave triangles without an area.
        if (a === b || b === c || a === c) continue;
        for (const [p, q] of [[a, b], [b, c], [c, a]]) {
          if (open.get(`${q}>${p}`)) open.delete(`${q}>${p}`);
          else open.set(`${p}>${q}`, 1);
        }
      }
    }
    const edge = 8 * 0.125 * 2 ** 4;
    for (const name of open.keys()) {
      const [p, q] = name.split(">").map((v) => v.split(",").map(Number)) as [[number, number], [number, number]];
      expect(Math.max(Math.abs(p[0]), Math.abs(p[1])), name).toBe(edge);
      expect(Math.max(Math.abs(q[0]), Math.abs(q[1])), name).toBe(edge);
    }
  });
});

/** Level ground behind the walls of a ramp, where the City's survey slopes. */
const besideRamp = (x: number, z: number) => mapped.ramps.some((row) => new Line(row.p).near(x, z).away < row.w / 2 + 6);

describe("ramps", () => {
  const middle = (row: MappedStreets["ramps"][number], i: number, off: number) => {
    const line = new Line(row.p);
    const { x, z, lx, lz } = line.spot(line.corners[i]!);
    return [x + lx * off, z + lz * off] as const;
  };

  test("run on their floor between upright walls, with level ground behind them", () => {
    expect(mapped.ramps.length).toBe(13);
    const loose = [];
    for (const row of mapped.ramps) {
      if (row.track) continue; // Its floor is the trench under the stones.
      for (let i = 1; i < row.f.length - 1; i++) {
        const floor = heights.heightAt(...middle(row, i, 0));
        // Without a wall the floor slopes up to that side.
        if (Math.min(row.l[i]!, row.r[i]!) - row.f[i]! > 0.6 && Math.abs(floor - row.f[i]!) > 0.12) loose.push(`floor ${row.p[i * 2]} ${floor.toFixed(2)} not ${row.f[i]}`);
        for (const [side, rim] of [[1, row.l[i]!], [-1, row.r[i]!]] as const) {
          const foot = heights.heightAt(...middle(row, i, side * (row.w / 2 - 0.3)));
          const above = heights.heightAt(...middle(row, i, side * (row.w / 2 + 0.6)));
          if (rim - row.f[i]! < 0.6) continue; // Lower walls still rise out of the slope.
          if (Math.abs(foot - row.f[i]!) > 0.12) loose.push(`foot ${row.p[i * 2]} ${foot.toFixed(2)} not ${row.f[i]}`);
          if (Math.abs(above - rim) > 0.6) loose.push(`rim ${row.p[i * 2]} ${above.toFixed(2)} not ${rim}`);
        }
      }
    }
    expect(loose).toEqual([]);
  });

  test("have no step in the floor where a wall begins", () => {
    const steps: string[] = [];
    let seen = 0;
    mapped.ramps.forEach((row, i) => {
      if (row.track) return;
      const line = new Line(row.p);
      for (const [side, rim] of [[1, row.l], [-1, row.r]] as const) line.corners.slice(1).forEach((to, k) => {
        const from = line.corners[k]!;
        for (let s = from + 0.05, before = NaN; s < to; s += 0.1) {
          const { x, z, lx, lz } = line.spot(s);
          const [px, pz] = [x + lx * side * (row.w / 2 - 0.3), z + lz * side * (row.w / 2 - 0.3)];
          const here = heights.base(px, pz) - heights.deep(px, pz);
          const wall = [k, k + 1].map((j) => rim[j]! - row.f[j]!);
          const high = wall[0]! + ((wall[1]! - wall[0]!) * (s - from)) / (to - from);
          if (high > 0.2 && high < 0.8) {
            seen++;
            if (Math.abs(here - before) > 0.1) steps.push(`way ${i} at ${x.toFixed(1)}, ${z.toFixed(1)}: ${(here - before).toFixed(2)}`);
          }
          before = here;
        }
      });
    });
    expect(seen).toBeGreaterThan(50);
    expect(steps).toEqual([]);
  });

  test("the ground mesh knows where to break: low before every wall, high behind it", () => {
    const { fronts } = maker.plan(rough);
    expect(fronts.length).toBeGreaterThan(mapped.ramps.length);
    const wrong = fronts.filter(([ax, az, bx, bz]) => {
      const long = Math.hypot(bx - ax, bz - az);
      const at = (d: number) => heights.heightAt((ax + bx) / 2 + ((bz - az) / long) * d, (az + bz) / 2 - ((bx - ax) / long) * d);
      return at(0.7) - at(-0.4) < 0.25;
    });
    expect(wrong).toEqual([]);
  });

  test("the roller doors and the mouth of the tunnel face whoever comes down to them", () => {
    const shape = new Shape(true, seeded(4));
    new Ramps(mapped.ramps, heights, () => "here").build("here", shape);
    const meshes = [...shape.parts.values()].map(({ position, index }) => {
      const mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
      mesh.geometry.setAttribute("position", new Float32BufferAttribute(position, 3)).setIndex(index);
      return mesh;
    });
    const deep = mapped.ramps.filter((row) => row.end || row.track);
    expect(deep.length).toBe(3);
    for (const row of deep) {
      const line = new Line(row.p);
      const { x, z, lx, lz } = line.spot(line.length);
      // Along the way down, at eye height: into the opening and into the wall beside it.
      // The ground breaks off at the end of the way, with teeth up to 0.4 m before it, so a roller door stands further out.
      const [inner, face] = row.track ? [0.3, 0] : [-0.55, -0.8];
      for (const [side, up, behind] of [[0, 1.6, inner], [row.w / 2 - 0.2, 1.6, face], [0, row.l.at(-1)! - row.f.at(-1)! - 0.2, face]] as const) {
        const eye = new Vector3(x + lx * side + lz * 6, row.f.at(-1)! + up, z + lz * side - lx * 6);
        const hit = new Raycaster(eye, new Vector3(-lz, 0, lx), 0, 7).intersectObjects(meshes)[0];
        expect(hit?.distance, `${x} ${z} ${side}`).toBeCloseTo(6 + behind, 1);
      }
    }
  });

  test.runIf(existsSync(MODELS))("a door or a building closes every deep end from the floor to the rim", { timeout: 120000 }, async () => {
    const shape = new Shape(true, seeded(4));
    new Ramps(mapped.ramps, heights, () => "here").build("here", shape);
    const solid = (position: ArrayLike<number>, index: number[]) => {
      const mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ side: DoubleSide }));
      mesh.geometry.setAttribute("position", new Float32BufferAttribute(position, 3)).setIndex(index);
      return mesh;
    };
    const things: Object3D[] = [...shape.parts.values()].map(({ position, index }) => solid(position, index));
    const ends = mapped.ramps.filter((row) => !row.track).map((row) => ({ row, ...new Line(row.p).spot(new Line(row.p).length) }))
      .filter(({ row, x, z, lx, lz }) => heights.base(x - lz * 0.7, z + lx * 0.7) - row.f.at(-1)! >= 0.4); // The others run out into the ground.
    const near = (low: number[], high: number[]) => ends.some(({ x, z }) => x > low[0]! - 4 && x < high[0]! + 4 && z > low[2]! - 4 && z < high[2]! + 4);
    const models = read<{ id: string; shapes: string[]; low: number[]; high: number[] }[]>("../web/public/models/index.json");
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    for (const { id } of models.filter((m) => near(m.low, m.high))) {
      const { scene } = await loader.parseAsync(Uint8Array.from(gunzipSync(readFileSync(new URL(`${id}-0.glb.gz`, MODELS)))).buffer, "");
      scene.traverse((object) => { if (object instanceof Mesh) object.material = new MeshBasicMaterial({ side: DoubleSide }); });
      scene.updateMatrixWorld(true);
      things.push(scene);
    }
    // Buildings without a model are drawn from the City's shapes.
    const modelled = new Set(models.flatMap((m) => m.shapes));
    for (const { id, faces } of read<{ id: string; faces: number[][][] }[]>("city/buildings.json")) {
      const [low, high] = [Math.min, Math.max].map((most) => [0, 1, 2].map((k) => most(...faces.flat().map((p) => p[k]!)))) as [number[], number[]];
      if (!modelled.has(id) && near(low, high)) things.push(...faces.map((face) => solid(face.flat(), face.slice(2).flatMap((_, i) => [0, i + 1, i + 2]))));
    }
    const open: string[] = [];
    for (const { row, x, z, lx, lz } of ends) {
      const floor = row.f.at(-1)!;
      for (const share of [-0.9, -0.5, 0, 0.5, 0.9]) {
        const [ex, ez] = [x + lx * share * (row.w / 2), z + lz * share * (row.w / 2)];
        const high = heights.base(ex - lz * 0.4, ez + lx * 0.4) - floor;
        if (high < 0.5) continue; // No high ground on this side.
        for (const up of [0.15, high / 3, high / 2, high - 0.1]) {
          const hit = new Raycaster(new Vector3(ex + lz * 3, floor + up, ez - lx * 3), new Vector3(-lz, 0, lx), 0, 2.95).intersectObjects(things)[0]; // The ground breaks off behind the face, or its edge shows before the windows.
          if (!hit) open.push(`${ex.toFixed(1)}, ${ez.toFixed(1)}, ${up.toFixed(1)} m up`);
        }
      }
    }
    expect(ends.length).toBeGreaterThan(6);
    expect(open).toEqual([]);
  });

  test("no light comes in around the mouth of the tunnel, and its wall shows from both sides", () => {
    const shape = new Shape(true, seeded(4));
    const row = mapped.ramps.find((r) => r.track)!;
    new Ramps([row], heights, () => "here").build("here", shape);
    const meshes = [...shape.parts.values()].map(({ position, index }) => {
      const mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial());
      mesh.geometry.setAttribute("position", new Float32BufferAttribute(position, 3)).setIndex(index);
      return mesh;
    });
    const line = new Line(row.p);
    const { x, z, lx, lz } = line.spot(line.length);
    const floor = row.f.at(-1)!, top = Math.max(row.l.at(-1)!, row.r.at(-1)!) + 1;
    const at = (left: number, y: number, on: number) => new Vector3(x + lx * left - lz * on, y, z + lz * left + lx * on);
    const gaps: string[] = [];
    const see = (from: Vector3, to: Vector3) => {
      const way = to.clone().sub(from);
      if (!new Raycaster(from, way.clone().normalize(), 0, way.length() + 1.5).intersectObjects(meshes)[0]) gaps.push(`${to.x.toFixed(2)}, ${to.y.toFixed(2)}, ${to.z.toFixed(2)}`);
    };
    for (let left = -row.w / 2; left <= row.w / 2; left += 0.05) for (const eye of [-3, 0, 3]) for (const up of [0.1, 1, 2, 3, top - 1.35 - floor, top - 1.31 - floor, top - 1.25 - floor]) see(at(eye, floor + 1.2, -5), at(left, floor + up, 0));
    for (let left = -row.w / 2; left <= row.w / 2; left += 0.5) see(at(left, top - 0.3, 4), at(left, top - 0.4, 0.4));
    expect(gaps).toEqual([]);
  });

  test("their floor is known before the tile is here, however deep it lies", () => {
    const page = new Heights(frame, grid, noiseTile(), 4);
    page.rough = rough;
    page.deep = new Ramps(mapped.ramps, page, () => "0,0").depth;
    const off: string[] = [];
    for (const row of mapped.ramps) {
      if (row.track) continue; // The trench under the rails has edges of its own.
      for (let i = 1; i < row.f.length - 1; i++) {
        const [x, z] = middle(row, i, 0);
        const wrong = page.heightAt(x, z) - heights.heightAt(x, z);
        if (Math.abs(wrong) > 0.12) off.push(`${x.toFixed(1)}, ${z.toFixed(1)} by ${wrong.toFixed(2)}`);
      }
    }
    expect(off).toEqual([]);
  });

  test("stop people at the edge", () => {
    const { blocks } = maker.plan(rough);
    for (const row of mapped.ramps) {
      const i = Math.floor(row.f.length / 2);
      for (const [side, rim] of [[1, row.l[i]!], [-1, row.r[i]!]] as const) {
        if (rim - row.f[i]! < 0.7) continue;
        const [x, z] = middle(row, i, side * (row.w / 2 + 0.15));
        const ground = heights.base(...middle(row, i, side * (row.w / 2 + 0.6)));
        const wall = blocks.find(([bx, by, bz, w, h, , turn]) => {
          const [dx, dz] = [x - bx, z - bz];
          return Math.abs(dx * Math.cos(turn) - dz * Math.sin(turn)) < w / 2 + 0.1 && Math.abs(dx * Math.sin(turn) + dz * Math.cos(turn)) < 0.2 && by + h / 2 > ground + 0.9 && by - h / 2 < row.f[i]!;
        });
        expect(wall, `${x} ${z}`).toBeDefined();
      }
    }
  });
});

describe("ploughed heaps", () => {
  const heaps = [...read<CityStreets>("city/streets.json").heaps, ...mapped.heaps];
  const base = (x: number, z: number) => heights.base(x, z);
  const heapAt = heapHeights(heaps, base);

  test("are as high for feet as they are drawn", () => {
    const random = seeded(8);
    const mesh = new Mesh(mound(11), new MeshBasicMaterial({ side: DoubleSide }));
    mesh.matrixAutoUpdate = false;
    const down = new Raycaster();
    for (const depth of [0.05, 0.2, 0.5]) {
      let [sum, count] = [0, 0];
      heaps.forEach((heap) => {
        const [x, z, radius] = heap;
        mesh.matrixWorld.copy(heapPlace(heap, depth, base)!);
        for (let k = 0; k < 12; k++) {
          const [a, r] = [random() * Math.PI * 2, Math.sqrt(random()) * radius];
          const [px, pz] = [x + Math.cos(a) * r, z + Math.sin(a) * r];
          // Another heap beside it may be higher here.
          if (heaps.some((h) => h !== heap && Math.hypot(h[0] - px, h[1] - pz) < h[2] * 1.4)) continue;
          down.set(new Vector3(px, base(x, z) + 9, pz), new Vector3(0, -1, 0));
          const drawn = Math.max((down.intersectObject(mesh)[0]?.point.y ?? -99) - base(px, pz), 0);
          const off = Math.abs(drawn - heapAt(px, pz, depth));
          expect(off, `${heap} at ${px}, ${pz}`).toBeLessThan(0.3 * radius);
          sum += off;
          count++;
        }
      });
      expect(count).toBeGreaterThan(500);
      expect(sum / count, `depth ${depth}`).toBeLessThan(0.03);
    }
  });

  test("keep their shape when others go", () => {
    const fewer = heapHeights(heaps.slice(1), base);
    for (const [x, z, radius] of heaps.slice(60)) for (const [dx, dz] of [[0.5, 0], [0, 0.5], [-0.4, 0.3]] as const) {
      expect(fewer(x + dx * radius, z + dz * radius, 0.2)).toBeCloseTo(heapAt(x + dx * radius, z + dz * radius, 0.2), 6);
    }
  });

  test("are gone without snow", () => {
    for (const [x, z, radius] of heaps) {
      expect(heapAt(x, z, 0)).toBe(0);
      expect(heapAt(x, z, 0.2)).toBeGreaterThan(radius * 0.25);
    }
    expect(heapAt(60, -20, 0.2)).toBe(0);
  });
});

describe("ground slices", () => {
  test("hold every point a camera can see", () => {
    const random = seeded(5);
    const camera = new PerspectiveCamera(62, 1.75, 0.1, 6000);
    const { position, index } = ringGrid(32, 0.25, 6);
    const hole = 16 * 0.25;
    let least = SECTORS;
    for (let i = 0; i < 300; i++) {
      const [x, z] = [random() * 2 - 1, random() * 2 - 1];
      camera.position.set(x, 1.7, z);
      const [yaw, pitch] = [random() * 7, (random() ** 2) * 1.5 * (i & 1 ? 1 : -1)];
      camera.lookAt(x + Math.sin(yaw) * Math.cos(pitch), 1.7 + Math.sin(pitch), z + Math.cos(yaw) * Math.cos(pitch));
      camera.updateMatrixWorld();
      const [first, count] = sectorsSeen(camera, 0, 0, hole, 3 / 32);
      least = Math.min(least, count);
      const drawn = new Set(Array.from({ length: count }, (_, k) => (first + k) % SECTORS));
      const view = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      index.slice(1).forEach((list, sector) => {
        if (drawn.has(sector)) return;
        for (const corner of list) {
          const p = new Vector4(position[corner * 3]!, 0, position[corner * 3 + 1]!, 1).applyMatrix4(view);
          expect(p.w > 0 && Math.abs(p.x) < p.w && Math.abs(p.y) < p.w, `slice ${sector} of picture ${i}`).toBe(false);
        }
      });
    }
    // Looking ahead, most of the circle is left out.
    expect(least).toBeLessThan(SECTORS / 2);
  });
});

describe("heights", () => {
  test("the ground ends on the outline of a building, not in teeth", () => {
    let [edges, off] = [0, 0];
    for (const rings of read<CityStreets>("city/streets.json").inside) {
      const ring = rings[0]!;
      for (let i = 0; i + 3 < ring.length; i += 2) {
        const [ax, az, bx, bz] = [ring[i]!, ring[i + 1]!, ring[i + 2]!, ring[i + 3]!];
        const long = Math.hypot(bx - ax, bz - az);
        if (long < 6) continue;
        for (const t of [0.35, 0.42, 0.5, 0.58, 0.65]) {
          const [x, z] = [ax + (bx - ax) * t, az + (bz - az) * t];
          const [ox, oz] = [((bz - az) / long) * 0.05, (-(bx - ax) / long) * 0.05];
          const [one, other] = [heights.sample(x + ox, z + oz), heights.sample(x - ox, z - oz)];
          if (!one || !other) continue;
          edges++;
          if (one.clear > HIDE === other.clear > HIDE) off++;
        }
      }
    }
    expect(edges).toBeGreaterThan(2000);
    expect(off / edges).toBeLessThan(0.02);
  });

  test("trains and the lanes of Crowchild Trail keep the City's ground, whatever is levelled around them", () => {
    const untouched = new Maker(read<CityStreets>("city/streets.json"), { ...mapped, lift: [], ramps: [] }, new Tiles(read<CityStreets>("city/streets.json"), mapped, read<Tracks>("osm/rail.json")), frame, gridOf(terrain, frame), 4).heights;
    type Lines = { points: [number, number][] }[];
    const tracks = (read<{ tracks: unknown }>("osm/rail.json").tracks as Lines).map((t) => ({ ...t, train: true }));
    const moved: string[] = [];
    let seen = 0;
    for (const { points, train } of [...tracks, ...read<Lines>("osm/roads.json").map((r) => ({ ...r, train: false }))]) {
      if (points.length < 2) continue;
      const line = new Line(points.flat());
      for (let s = 0; s < line.length; s += 2) {
        const { x, z } = line.spot(s);
        if (!heights.sample(x, z) || (!train && (x < 430 || x > 500 || z < -275 || z > -180))) continue;
        seen++;
        const by = heights.heightAt(x, z) - untouched.heightAt(x, z);
        // The rails take their height from the City's grid itself. At the end of the platform the ground beside them is lowered to gravel.
        if (train && x > 452 && x < 500 && z > -176 && z < -103 && by < 0 && by > -0.65) continue;
        // In the cutting south of the station the land is level up to the walls and the ground under the stones a deep hole.
        if (train && x > 548 && z > 14) { expect(heights.heightAt(x, z), `${x} ${z}`).toBeLessThan(terrain.heightAt(x, z) - 0.3); continue; }
        // The walls beside Crowchild smooth its slope by a few centimetres.
        if (Math.abs(by) > 0.06) moved.push(`${x.toFixed(0)} ${z.toFixed(0)} by ${by.toFixed(2)}`);
      }
    }
    expect(seen).toBeGreaterThan(500);
    expect(moved).toEqual([]);
  });

  test("snow stays below the cap of the walls along the track, where the ground breaks off", () => {
    const high: string[] = [];
    let seen = 0;
    for (const { points } of read<{ tracks: { points: [number, number][] }[] }>("osm/rail.json").tracks) {
      const line = new Line(points.flat());
      for (let s = 0; s < line.length; s += 1) {
        const { x, z, lx, lz } = line.spot(s);
        for (const side of [1, -1]) {
          const at = (off: number) => [x + lx * side * off, z + lz * side * off] as const;
          // Vehicles put the cap 12 cm above the land behind the wall, from 2.5 to 3.15 m beside the track.
          const land = heights.sample(...at(3.6)) && heights.ground(...at(3.6), true);
          if (land == null || land < terrain.heightAt(x, z) + 0.1 || heights.sample(...at(3.6))!.sink > 0.018) continue;
          seen++;
          for (const off of [2.9, 2.96, 3.02, 3.08, 3.14]) {
            const over = heights.ground(...at(off), true) + heights.snowAt(...at(off), 0.2) - land - 0.12;
            if (over > 0) high.push(`${x.toFixed(0)} ${z.toFixed(0)} ${off} by ${over.toFixed(2)}`);
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(150);
    expect(high).toEqual([]);
  });

  test("snow thins out evenly towards the walls along the track", () => {
    const drops: number[] = [];
    for (const { points } of read<{ tracks: { points: [number, number][] }[] }>("osm/rail.json").tracks) {
      const line = new Line(points.flat());
      for (let s = 0; s < line.length; s += 1.7) for (const side of [1, -1]) {
        const { x, z, lx, lz } = line.spot(s);
        const at = (off: number) => [x + lx * side * off, z + lz * side * off] as const;
        // Lawns level with the wall, out of reach of other tracks, walks and curbs.
        const lawn = [3.6, 4.2, 4.8, 5.4].map((off) => heights.sample(...at(off)));
        if (lawn.some((one, i) => !one || one.clear > -0.3 || one.low > -2 || (i > 1 && one.sink > 0.001)) || heights.ground(...at(5), false) < terrain.heightAt(x, z) + 0.3) continue;
        const share = (off: number) => heights.snowAt(...at(off), 0.25) / heights.snowAt(...at(5.2), 0.25);
        drops.push(Math.max(...Array.from({ length: 12 }, (_, i) => share(3.6 + i * 0.1) - share(3.4 + i * 0.1))));
      }
    }
    drops.sort((a, b) => a - b);
    expect(drops.length).toBeGreaterThan(50);
    expect(drops[Math.floor(drops.length * 0.9)]).toBeLessThan(0.45); // Share of the full depth lost within 0.2 m. It once was 0.61.
  });

  test("a full curb is about 15 cm and a ramp nearly none", () => {
    expect(kerb(-0.15, 1) - kerb(0.02, 1)).toBeCloseTo(0.145, 1);
    expect(Math.abs(kerb(-0.15, 0.5) - kerb(0.02, 0.5))).toBeLessThan(0.035);
    expect(kerb(-0.15, 0)).toBeCloseTo(0);
  });

  test("stay close to the City's terrain away from stairs and holes", () => {
    const off: number[] = [];
    for (let x = -500; x < 400; x += 17.3) {
      for (let z = -400; z < 400; z += 16.1) {
        const s = heights.sample(x, z)!;
        // Behind walls the survey is levelled with the open ground in front (`behind_walls` in data/fetch_streets.py).
        if (s.sink > 0.004 || s.clear > HIDE || steps.heightAt(x, z) !== null || besideRamp(x, z)) continue;
        off.push(Math.abs(heights.heightAt(x, z) - terrain.heightAt(x, z)));
      }
    }
    off.sort((a, b) => a - b);
    // Smoothing rounds off sharp banks in the 2 m grid, so single points may be further away.
    expect(off[Math.floor(off.length * 0.95)]).toBeLessThan(0.16);
    expect(off.at(-1)).toBeLessThan(0.7);
  });

  test("have no steps higher than a person can climb on walks and roads", () => {
    const random = seeded(3);
    for (let i = 0; i < 4000; i++) {
      const [x, z, a] = [random() * 320 - 160, random() * 320 - 160, random() * 6.28];
      const s = heights.sample(x, z)!;
      if (s.wall < 0.5 || s.sink > 0.004 || steps.heightAt(x, z) !== null) continue;
      const [x2, z2] = [x + Math.cos(a) * 0.1, z + Math.sin(a) * 0.1];
      if (heights.sample(x2, z2)!.sink > 0.004 || steps.heightAt(x2, z2) !== null) continue;
      expect(Math.abs(heights.heightAt(x2, z2) - heights.heightAt(x, z))).toBeLessThan(0.35);
    }
  });

  test("are nearly the same from the rough map, which never waits for a tile", () => {
    const page = new Heights(frame, grid, noiseTile(), 4);
    page.rough = rough;
    page.over = heights.over;
    expect(page.sample(0, 0)).toBeNull();
    const random = seeded(8);
    const off: number[] = [];
    for (let i = 0; i < 3000; i++) {
      const [x, z] = [random() * 320 - 160, random() * 320 - 160];
      if (heights.sample(x, z)!.sink < 0.004 && !besideRamp(x, z)) off.push(Math.abs(page.heightAt(x, z) - heights.heightAt(x, z)));
    }
    off.sort((a, b) => a - b);
    expect(off[Math.floor(off.length * 0.95)]).toBeLessThan(0.05);
    expect(off.at(-1)).toBeLessThan(0.16);
  });

  test("a pond is level water between upright banks", () => {
    expect(mapped.pools.length).toBeGreaterThan(0);
    for (const { p, y } of mapped.pools) {
      const n = p.length / 2;
      const [cx, cz] = [0, 1].map((k) => p.reduce((sum, v, i) => sum + (i % 2 === k ? v : 0), 0) / n) as [number, number];
      expect(heights.heightAt(cx, cz)).toBe(y);
      expect(heights.sample(cx, cz)!.clear).toBeGreaterThan(HIDE);
      for (let i = 0; i < n; i++) {
        const [x, z] = [p[i * 2]!, p[i * 2 + 1]!];
        const away = Math.hypot(x - cx, z - cz);
        const [ox, oz] = [x + ((x - cx) / away) * 0.7, z + ((z - cz) / away) * 0.7];
        if (heights.heightAt(ox, oz) === y) continue;
        expect(heights.sample(ox, oz)!.clear).toBeLessThan(HIDE);
        expect(heights.heightAt(ox, oz) - y).toBeGreaterThan(0.2);
      }
    }
  });

  test("snow lies on lawns, not on cleared walks, and banks along full curbs", () => {
    const lawn = { low: -4, clear: -1.6, wall: 1.6, curb: 0 };
    expect(lying(lawn, 0.2, 0, 0, 0)).toBeGreaterThan(0.15);
    expect(lying({ ...lawn, clear: 1.2 }, 0.2, 0, 0, 0)).toBeLessThanOrEqual(0);
    expect(lying({ low: 0.3, clear: 1.2, wall: 1.6, curb: 1 }, 0.2, 0, 0, 0)).toBeGreaterThan(0.25);
    expect(lying({ low: 0.3, clear: 1.2, wall: 1.6, curb: 0.5 }, 0.2, 0, 0, 0)).toBeLessThanOrEqual(0);
  });

  test("drifts and tracks shape open lawns only", () => {
    const lawn = { low: -4, clear: -1.6, wall: 1.6, curb: 0 };
    expect(lying(lawn, 0.2, 0, 0, 0, 0.6)).toBeGreaterThan(lying(lawn, 0.2, 0, 0, 0) + 0.03);
    expect(lying(lawn, 0.2, 0, 0, 0, 0, 1)).toBeLessThan(lying(lawn, 0.2, 0, 0, 0) - 0.06);
    // Tracks cut through the bank at the rim of a walk, drifts end before it.
    const rim = { ...lawn, clear: -0.4 };
    expect(lying(rim, 0.2, 0, 0, 0, 1)).toBe(lying(rim, 0.2, 0, 0, 0));
    expect(lying(rim, 0.2, 0, 0, 0, 0, 1)).toBeLessThan(lying(rim, 0.2, 0, 0, 0) - 0.03);
    for (const depth of [0, 0.002]) expect(heights.snowAt(-30, -60, depth)).toBe(0);
  });

  test("wind leaves a wedge along walls, but not before a door", () => {
    const foot = { low: -4, clear: 1.6, wall: 0.1, curb: 0 };
    expect(lying(foot, 0.2, 0, 0.3, 0)).toBeGreaterThan(0.12);
    expect(lying({ ...foot, wall: 1.6 }, 0.2, 0, 0.3, 0)).toBeLessThan(0);
    expect(lying({ ...foot, trodden: 1 }, 0.2, 0, 0.3, 0)).toBeLessThan(0);
    expect(lying(foot, 0.2, 0, -0.2, 0)).toBeLessThan(0);
  });

  test("no snow stands in the way through a door, none rises beside it, and other walls keep theirs", () => {
    const doors = read<(Door & { kind: string; place: string })[]>("osm/openings.json").filter((d) => d.kind === "door");
    const [bare, swept] = [[], doors].map((list) => {
      const [city, own] = [read<CityStreets>("city/streets.json"), read<MappedStreets>("osm/streets.json")];
      const made = new Tiles(city, own, read<Tracks>("osm/rail.json"), [], list);
      return { tiles: made, heights: new Maker(city, own, made, frame, grid, 4).heights };
    }) as [{ tiles: Tiles; heights: Heights }, { tiles: Tiles; heights: Heights }];
    const faults: string[] = [];
    for (const d of doors) {
      let more = 0;
      for (let out = 0; out < 4; out += 0.15) {
        for (let side = -3; side <= 3; side += 0.15) {
          const [x, z] = [d.x + d.ax * out + d.az * side, d.z + d.az * out - d.ax * side];
          const [before, after] = [bare.heights.snowAt(x, z, 0.12), swept.heights.snowAt(x, z, 0.12)];
          // Nor a bank from shovels or ploughs, in deep snow.
          if (out <= 2 && Math.abs(side) < d.width / 2 + 0.3 && swept.heights.snowAt(x, z, 0.3) > 0.12) faults.push(`${d.place} ${d.x}, ${d.z}: a bank of snow ${out.toFixed(1)} m before the door`);
          // The bank a plough leaves beside the road is no blown snow.
          if (out < 1.4 && Math.abs(side) < 1.2 && after > 0.03 && after >= before + 0.001) faults.push(`${d.place} ${d.x}, ${d.z}: ${after.toFixed(2)} m of snow in the way`);
          if (after > before + 0.03) more++;
          const step = Math.abs(swept.heights.heightAt(x, z) - bare.heights.heightAt(x, z));
          if (step > 0.04) faults.push(`${d.place} ${d.x}, ${d.z}: the ground moves by ${step.toFixed(2)} m`);
        }
      }
      // A single point on the rim of the shovelled place may.
      if (more > 2) faults.push(`${d.place} ${d.x}, ${d.z}: more snow than without the door at ${more} points`);
    }
    expect(faults).toEqual([]);
    const squares = new Set(doors.slice(0, 40).map((d) => `${Math.floor((d.x + d.ax) / TILE)} ${Math.floor((d.z + d.az) / TILE)}`));
    for (const square of squares) {
      const [col, row] = square.split(" ").map(Number) as [number, number];
      const [before, after] = [bare.tiles.make(col, row, 128), swept.tiles.make(col, row, 128)];
      for (let i = 0; i < 128 * 128; i++) {
        if ([0, 1, 2, 3].every((k) => before[i * 4 + k] === after[i * 4 + k])) continue;
        const [x, z] = [col * TILE + ((i % 128) + 0.5) / 4, row * TILE + (Math.floor(i / 128) + 0.5) / 4];
        const near = doors.some((d) => {
          const out = (x - d.x) * d.ax + (z - d.z) * d.az;
          // The shovelled place and one and a half points of the map round it.
          return out > -0.6 && out < 2.2 + 0.38 && Math.abs((z - d.z) * d.ax - (x - d.x) * d.az) < d.width / 2 + 0.625 + 0.38;
        });
        if (!near) throw new Error(`changed far from any door at ${x}, ${z}`);
      }
    }
  });

  test.each([["laptop", 4], ["phone", 2]])("the paving before a door ends where its outline ends, in straight lines: %s", (_, perMetre) => {
    const doors = read<(Door & { kind: string; place: string })[]>("osm/openings.json").filter((d) => d.kind === "door");
    const [bare, swept] = [[], doors].map((list) => {
      const [city, own] = [read<CityStreets>("city/streets.json"), read<MappedStreets>("osm/streets.json")];
      return new Maker(city, own, new Tiles(city, own, read<Tracks>("osm/rail.json"), [], list), frame, grid, perMetre).heights;
    }) as [Heights, Heights];
    const faults: string[] = [];
    for (const [i, d] of doors.entries()) {
      const spot = (out: number, side: number) => [d.x + d.ax * out - d.az * side, d.z + d.az * out + d.ax * side] as const;
      const half = d.width / 2 + 0.625;
      let wrong = 0;
      for (let out = 0.5; out < 2.6; out += 0.05) {
        for (let side = -half - 0.7; side < half + 0.7; side += 0.05) {
          const before = bare.sample(...spot(out, side))!;
          if (before.wall < 0.5 || before.clear > 2) continue;
          // Where the slab is narrower than the shovelled place, that place is paved as well, up to its own straight edge. Corners come out a little round.
          const edge = Math.max(before.clear, Math.min(2.2 - out, half - Math.abs(side)));
          if (Math.abs(edge) > 0.25 / perMetre && edge > 0 !== swept.sample(...spot(out, side))!.clear > 0) wrong++;
        }
      }
      if (wrong) faults.push(`${d.place} ${i}: paving and lawn mixed up at ${wrong} points`);
      // These slabs stand alone in a lawn.
      if (perMetre < 4 || !["KA 62", "MFH 71", "MH 79", "RT 100", "RU 102", "ST 117"].includes(`${d.place} ${i}`)) continue;
      for (const way of [-1, 1]) {
        const ends: number[] = [];
        // The paving at MFH 71 has a corner 1 m before the door.
        for (let out = 1.1; out <= 1.9; out += 0.05) {
          let [a, b] = [half - 0.3, half + 0.4];
          if (swept.sample(...spot(out, a * way))!.clear < 0 || swept.sample(...spot(out, b * way))!.clear > 0) continue;
          for (let k = 0; k < 12; k++) {
            const m = (a + b) / 2;
            if (swept.sample(...spot(out, m * way))!.clear > 0) a = m;
            else b = m;
          }
          ends.push(a);
        }
        const n = ends.length - 1;
        const stray = Math.max(...ends.map((s, k) => Math.abs(s - ends[0]! - ((ends[n]! - ends[0]!) * k) / n)));
        if (stray > 0.04) faults.push(`${d.place} ${i}: its edge strays ${(stray * 100).toFixed(0)} cm from a straight line`);
      }
    }
    expect(faults).toEqual([]);
  });

  test("snow sinks around a trunk", () => {
    const bare = tiles.make(-3, 2, 128);
    const spot = Array.from({ length: 128 * 128 }, (_, i) => i).find((i) => bare[i * 4 + 1]! < -1.5 * UNITS && bare[i * 4 + 2]! < -1.5 * UNITS && i % 128 > 10 && i % 128 < 118 && i > 1280 && i < 15000)!;
    const [x, z] = [-3 * TILE + ((spot % 128) + 0.5) / 4, 2 * TILE + (Math.floor(spot / 128) + 0.5) / 4];
    const planted = new Tiles(read<CityStreets>("city/streets.json"), mapped, read<Tracks>("osm/rail.json"), [[x, z, 1]]).make(-3, 2, 128);
    expect(planted[spot * 4 + 2]! / UNITS).toBeCloseTo(0, 2);
    expect(planted[(spot + 2) * 4 + 2]! / UNITS).toBeCloseTo(-0.8, 1);
    expect(planted[(spot + 5) * 4 + 2]).toBe(bare[(spot + 5) * 4 + 2]);
  });
});

describe("stairs", () => {
  test("carry snow in their corners, trodden thin in the middle, never through the step", () => {
    for (const stair of steps.stairs) {
      for (const near of [true, false]) {
        const shape = new Shape(near, seeded(4));
        steps.build(stair, shape);
        const { position, index } = shape.parts.get("snow")!;
        const highest = { middle: 0, side: 0 };
        for (let i = 0; i < index.length; i += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(position, index[i + k]! * 3)) as [Vector3, Vector3, Vector3];
          expect(b.clone().sub(a).cross(c.clone().sub(a)).y).toBeGreaterThan(0);
          for (const q of [a, b, c]) {
            const { s, left } = stair.line.near(q.x, q.z);
            // The back edge reaches 2 mm into the riser.
            const tread = stair.treads.find(([, to]) => s < to + 0.003)!;
            const over = q.y - tread[2];
            expect(over).toBeGreaterThan(0);
            expect(over).toBeLessThan(0.14);
            const part = Math.abs(left) < stair.half * 0.4 ? "middle" : Math.abs(left) > stair.half * 0.97 ? "side" : null;
            if (part) highest[part] = Math.max(highest[part], over);
          }
        }
        expect(highest.middle).toBeLessThan(0.02);
        expect(highest.side).toBeGreaterThan(0.05);
      }
    }
  });

  test("tell walkers of the snow that is drawn on them, not of the snow on the lawn below", () => {
    const off: number[][] = [];
    let many = 0;
    for (const { line, half, treads } of steps.stairs) {
      for (const [from, to] of treads.slice(0, -1)) {
        // Nobody gets closer to a side wall than this.
        for (const o of [-1, -0.5, 0, 0.5, 1].map((k) => (k * (half - 0.2)) / half)) {
          for (const t of [0.1, 0.5, 0.95]) {
            const q = line.spot(from + (to - from) * t);
            const [x, z] = [q.x + q.lx * half * o, q.z + q.lz * half * o];
            const snow = heights.snowAt(x, z, 0.2);
            many++;
            // The snow before the lowest step runs out on it.
            if (snow > (from < 0.05 ? 0.4 : Math.abs(o) < 0.45 ? 0.02 : 0.1)) off.push([x, z, t, o, snow].map((v) => Math.round(v * 100) / 100));
          }
        }
      }
    }
    expect(many).toBeGreaterThan(5000);
    expect(off).toEqual([]);
  });

  test("have a dark strip along every edge, so a flight seen from above is no slide", () => {
    for (const stair of steps.stairs) {
      const shape = new Shape(true, seeded(4));
      steps.build(stair, shape);
      const { position, tint } = shape.parts.get("concrete")!;
      const seen = stair.treads.map(() => ({ strip: 255, plain: 0 }));
      for (let i = 0; i < position.length / 3; i++) {
        const [x, y, z] = [position[i * 3]!, position[i * 3 + 1]!, position[i * 3 + 2]!];
        const { s, left } = stair.line.near(x, z);
        const k = stair.treads.findIndex(([, , h]) => Math.abs(h - y) < 0.001);
        if (k < 0 || Math.abs(left) > stair.half * 0.5) continue;
        const [from, to] = stair.treads[k]!;
        const light = tint[i * 4]!;
        if (s > from + 0.02 && s < from + 0.09) seen[k]!.strip = Math.min(seen[k]!.strip, light);
        if (s > from + 0.02 && s < to - 0.02) seen[k]!.plain = Math.max(seen[k]!.plain, light);
      }
      seen.forEach(({ strip, plain }, k) => {
        if (stair.treads[k]![1] - stair.treads[k]![0] > 0.24) expect(strip).toBeLessThan(plain * 0.65);
      });
    }
  });

  test("reach over the edge of the walk at the top, down into the ground, so no slit is left", () => {
    for (const stair of steps.stairs) {
      const shape = new Shape(true, seeded(4));
      steps.build(stair, shape);
      const { position } = shape.parts.get("concrete")!;
      const end = stair.line.spot(stair.line.length);
      const lip: number[] = [];
      for (let i = 0; i < position.length; i += 3) {
        const [x, y, z] = [position[i]! - end.x, position[i + 1]!, position[i + 2]! - end.z];
        if (x * -end.lz + z * end.lx > 0.08 && Math.abs(x * end.lx + z * end.lz) < stair.half * 0.5) lip.push(y);
      }
      // Where the lip ends, at the two inner lines across that it is made of.
      const ground = Math.max(...[-0.33, 0.33].map((k) => heights.heightAt(end.x + end.lx * k * stair.half - end.lz * 0.3, end.z + end.lz * k * stair.half + end.lx * 0.3)));
      expect(Math.max(...lip)).toBeGreaterThan(ground - 0.02);
      expect(Math.min(...lip)).toBeLessThan(ground - 0.1);
    }
  });

  test("carry and hold people at their turns, on side walls that reach the ground", () => {
    const blocks = steps.solids();
    let turns = 0;
    for (const stair of [...steps.stairs, ...steps.slopes]) {
      const { line, half, treads, slope } = stair;
      for (const s of line.corners.slice(1, -1)) {
        const { x, z, lx, lz } = line.spot(s);
        for (const side of [1, -1]) {
          const on = steps.heightAt(x + lx * side * half * 0.97, z + lz * side * half * 0.97);
          expect(slope ? Math.abs(on! - steps.heightAt(x, z)!) < 0.001 : treads.some(([from, to, y]) => y === on && s > from - 1.5 && s < to + 1.5), `${x}, ${z}`).toBe(true);
          const [wx, wz] = [x + lx * side * (half + 0.11), z + lz * side * (half + 0.11)];
          const ends = blocks.filter(([bx, , bz, long, , , turn]) => [1, -1].some((e) => Math.hypot(bx + (e * Math.cos(turn) * long) / 2 - wx, bz - (e * Math.sin(turn) * long) / 2 - wz) < 0.05));
          expect(ends.length, `${wx}, ${wz}`).toBe(2);
        }
        turns++;
      }
      const shape = new Shape(true, seeded(4));
      steps.build(stair, shape);
      const { position } = shape.parts.get("concrete")!;
      for (let i = 0; i < position.length; i += 3) {
        const [x, z] = [position[i]!, position[i + 2]!];
        const { s, left, away } = line.near(x, z);
        if (s < 0.05 || s > line.length - 0.05 || Math.abs(Math.abs(left) - half - 0.22) > 0.01 || away > Math.abs(left) + 0.01) continue;
        const foot = Math.min(...Array.from({ length: position.length / 3 }, (_, k) => (Math.hypot(position[k * 3]! - x, position[k * 3 + 2]! - z) < 0.01 ? position[k * 3 + 1]! : Infinity)));
        expect(foot, `${x}, ${z}`).toBeLessThan(heights.ground(x, z, false));
      }
    }
    expect(turns).toBeGreaterThan(5);
  });

  test("start with a riser that reaches the ground across the whole width", () => {
    for (const stair of steps.stairs) {
      const { line, half } = stair;
      const shape = new Shape(true, seeded(4));
      steps.build(stair, shape);
      const { position } = shape.parts.get("concrete")!;
      const { x, z, lx, lz } = line.spot(0);
      for (const side of [-half, -half * 0.33, half * 0.33, half]) {
        const [px, pz] = [x + lx * side, z + lz * side];
        const foot = Math.min(...Array.from({ length: position.length / 3 }, (_, k) => (Math.hypot(position[k * 3]! - px, position[k * 3 + 2]! - pz) < 0.01 ? position[k * 3 + 1]! : Infinity)));
        expect(foot, `${px}, ${pz}`).toBeLessThan(heights.ground(px, pz, false));
      }
    }
  });

  test("give wheelchairs a ramp without a step where the map has one", () => {
    expect(steps.slopes.length).toBe(1);
    for (const stair of steps.slopes) {
      const { line, half, flights } = stair;
      for (const { from, to, low, high } of flights) expect((high - low) / (to - from)).toBeLessThan(1 / 12);
      const at = (s: number, o: number) => { const q = line.spot(s); return [q.x + q.lx * o, q.z + q.lz * o] as const; };
      for (const s of [-0.4, line.length + 0.4]) {
        const end = line.spot(s < 0 ? 0 : line.length);
        const over = s < 0 ? s : s - line.length;
        const [x, z] = [end.x - end.lz * over, end.z + end.lx * over];
        expect(Math.abs(heights.heightAt(x, z) - steps.heightAt(end.x, end.z)!)).toBeLessThan(0.04);
      }
      // Both ends meet the paving flush where wheels roll: no lip over 1 cm on 10 cm of way, in what feet find and in what is drawn.
      const drawnRamp = new Shape(true, seeded(4));
      steps.build(stair, drawnRamp);
      for (const other of steps.stairs) if ([0, line.length].some((s) => other.line.near(line.spot(s).x, line.spot(s).z).away < 6)) steps.build(other, drawnRamp);
      const concrete = drawnRamp.parts.get("concrete")!;
      const surface = new Mesh(new BufferGeometry().setAttribute("position", new Float32BufferAttribute(concrete.position, 3)).setIndex(concrete.index), new MeshBasicMaterial({ side: DoubleSide }));
      const plate = (x: number, z: number) => new Raycaster(new Vector3(x, 60, z), new Vector3(0, -1, 0)).intersectObject(surface)[0]?.point.y ?? -Infinity;
      // Phones read a coarser map of the ground. In front of doors holes reach a little further.
      const swept = new Tiles(read<CityStreets>("city/streets.json"), mapped, read<Tracks>("osm/rail.json"), [], read<(Door & { kind: string })[]>("osm/openings.json").filter((d) => d.kind === "door"));
      const laptop = new Maker(read<CityStreets>("city/streets.json"), mapped, swept, frame, grid, 4).heights;
      const phone = new Heights(frame, heights.grid, heights.noise, 2, (col, row, n) => swept.make(col, row, n));
      [phone.over, phone.deep] = [laptop.over, laptop.deep];
      // No paving comes through the plates at the ends, and no hole shows beside them, with the ground straight between the points of its mesh.
      for (const [device, page, cell] of [["laptop", laptop, 0.125], ["phone", phone, 0.25]] as const) for (const end of [0, line.length]) {
        const q = line.spot(end);
        const drawn = (x: number, z: number) => {
          const [c, r] = [Math.floor(x / cell), Math.floor(z / cell)], [u, v] = [x / cell - c, z / cell - r];
          const y = (i: number, k: number) => page.ground((c + i) * cell, (r + k) * cell, true);
          return (y(0, 0) * (1 - u) + y(1, 0) * u) * (1 - v) + (y(0, 1) * (1 - u) + y(1, 1) * u) * v;
        };
        let [least, deepest] = [Infinity, 0];
        for (let d = end ? -0.29 : -0.6; d < (end ? 1.3 : 0.6); d += 0.04) for (let o = -0.71; o < (end ? 1.2 : 0.72); o += 0.04) {
          const [x, z] = [q.x + q.lx * o - q.lz * d, q.z + q.lz * o + q.lx * d];
          const [top, ground] = [plate(x, z), drawn(x, z)];
          if (Math.abs(o) < 0.72 && (end ? d > -0.45 && d < 0.29 : d < 0.45 && d > -0.29)) least = Math.min(least, top - ground);
          deepest = Math.max(deepest, (top > -Infinity ? page.heightAt(x, z) : page.ground(x, z, false)) - Math.max(top, ground));
        }
        expect(least, `${device}, plate above the ground, ${end ? "upper" : "lower"} end`).toBeGreaterThan(0.0005);
        // Behind top steps the coarse map of phones still leaves a slit.
        if (device === "laptop") expect(deepest, `hole, ${end ? "upper" : "lower"} end`).toBeLessThan(0.015);
      }
      for (const [device, page] of Object.entries({ laptop, phone })) for (const end of [0, line.length]) for (const o of [-0.35, 0, 0.35]) {
        const q = line.spot(end);
        const feet: number[] = [], seen: number[] = [];
        const inWay = steps.solids().filter(([bx, , bz, long, , wide, turn]) => [0.1, 0.4, 0.7].some((d) => {
          const [dx, dz] = [q.x + q.lx * o - q.lz * (end ? d : -d) - bx, q.z + q.lz * o + q.lx * (end ? d : -d) - bz];
          return Math.abs(dx * Math.cos(turn) - dz * Math.sin(turn)) < long / 2 && Math.abs(dx * Math.sin(turn) + dz * Math.cos(turn)) < wide / 2;
        }));
        expect(inWay, `walls in the mouth, ${end ? "upper" : "lower"} end, ${o} m aside`).toEqual([]);
        for (let d = -1.2; d <= 1.2; d += 0.05) {
          const [x, z] = [q.x + q.lx * o - q.lz * d, q.z + q.lz * o + q.lx * d];
          feet.push(page.heightAt(x, z));
          seen.push(Math.max(page.ground(x, z, true), plate(x, z)));
        }
        for (const y of [feet, seen]) expect(Math.max(...y.slice(2).map((v, i) => Math.abs(v - y[i]!))), `${device}, ${end ? "upper" : "lower"} end, ${o} m aside`).toBeLessThan(0.01);
      }
      // The ground beside its walls never bulges over them.
      stair.cheeks.forEach((top, i) => {
        for (const [s, y] of top) {
          const [x, z] = at(s, (i ? -1 : 1) * (half + 0.42));
          expect(heights.base(x, z) - heights.deep(x, z), `${x}, ${z}`).toBeLessThan(y);
        }
      });
      let before = steps.heightAt(...at(0.01, 0))!;
      for (let s = 0.1; s < line.length; s += 0.1) {
        const here = steps.heightAt(...at(s, 0))!;
        expect(here - before).toBeGreaterThan(-1e-6);
        expect(here - before).toBeLessThan(0.01);
        before = here;
      }
      const shape = new Shape(true, seeded(4));
      steps.build(stair, shape);
      expect([...shape.parts].filter(([, part]) => part.index.length).map(([name]) => name)).toEqual(["concrete"]); // Its rails are in web/src/dressing.
      const { position, index } = shape.parts.get("concrete")!;
      let flat = 0;
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(position, index[i + k]! * 3)) as [Vector3, Vector3, Vector3];
        const middle = a.clone().add(b).add(c).divideScalar(3);
        const { s, left, away } = line.near(middle.x, middle.z);
        const up = b.clone().sub(a).cross(c.clone().sub(a));
        if (s < 0.05 || s > line.length - 0.05 || Math.abs(left) > half - 0.05 || away > half || Math.abs(up.y) < 1e-6) continue;
        flat += up.y / 2;
        expect(Math.abs(middle.y - steps.heightAt(middle.x, middle.z)!)).toBeLessThan(0.03);
      }
      expect(flat).toBeGreaterThan(line.length * half * 2 * 0.97);
    }
  });

  test("climb evenly from the ground at one end to the ground at the other", () => {
    expect(steps.stairs.length).toBeGreaterThan(25);
    for (const { treads, bottom, line } of steps.stairs) {
      // Behind the top step a plate runs out over the hole under the steps, and feet stay on it.
      const end = line.spot(line.length);
      const at = (d: number) => [end.x - end.lz * d, end.z + end.lx * d] as const;
      const land = heights.base(...at(0.3)) - heights.deep(...at(0.3));
      expect(Math.abs(heights.heightAt(...at(0.15)) - (treads.at(-1)![2] + land) / 2), `${end.x}, ${end.z}`).toBeLessThan(0.01);
      let below = bottom;
      for (const [from, to, y] of treads) {
        expect(to).toBeGreaterThan(from);
        expect(y - below).toBeGreaterThan(0.05);
        expect(y - below).toBeLessThan(0.25);
        below = y;
      }
      expect(treads.at(-1)![1]).toBeCloseTo(line.length);
      const { x, z } = line.spot(line.length / 2);
      expect(heights.heightAt(x, z)).toBeGreaterThan(bottom);
    }
  });
});

test("runs of a list are handed out, taken back and joined", () => {
  const runs = new Runs(100);
  const [a, b, c] = [runs.take(40), runs.take(30), runs.take(20)];
  expect([a, b, c, runs.take(20), runs.end]).toEqual([0, 40, 70, -1, 90]);
  runs.give(b!, 30);
  runs.give(a!, 40);
  expect(runs.take(70)).toBe(0);
  runs.give(c!, 20);
  expect([runs.end, runs.take(30)]).toEqual([70, 70]);
});

test("lines know their own points", () => {
  const line = new Line([0, 0, 10, 0, 10, 5]);
  const q = line.spot(12);
  expect([q.x, q.z]).toEqual([10, 2]);
  expect(line.near(10.5, 2)).toMatchObject({ s: 12 });
  // Walking east, left is north, which is negative z.
  expect(line.spot(3)).toMatchObject({ lx: 0, lz: -1 });
});

test("people stand on the paving of the plaza at Murray Fraser Hall, and on the ground in the courts below", () => {
  let paved = 0;
  const landing = new Decks(mapped.decks, heights, () => "0,0");
  for (let f = 0; f < plaza.i.length; f += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => plaza.v.slice(plaza.i[f + n]! * 3, plaza.i[f + n]! * 3 + 3)) as [number[], number[], number[]];
    const flat = Math.abs((b[2]! - a[2]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[2]! - a[2]!));
    if (flat < 0.02 && Math.max(a[1]!, b[1]!, c[1]!) - Math.min(a[1]!, b[1]!, c[1]!) > 0.5) continue; // a barrier
    const middle = [0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3) as [number, number, number];
    if (landing.heightAt(middle[0], middle[2]) !== null) continue; // the bridge walk ends on the terrace
    const over = middle[1] - heights.base(middle[0], middle[2]);
    if (Math.abs(over - 0.5) < 0.1) continue;
    if (over < 0.5) paved++;
    if (over < 0.5) expect(heights.heightAt(middle[0], middle[2]), middle.join()).toBeCloseTo(middle[1], 3);
    else expect(heights.heightAt(middle[0], middle[2]), middle.join()).toBeLessThan(middle[1] - 0.4);
  }
  expect(paved).toBeGreaterThan(100);
  for (const { id, x, z, ax, az, y } of read<{ id: number; x: number; y: number; z: number; ax: number; az: number }[]>("osm/openings.json").filter((d) => d.id === 72 || d.id === 73)) {
    for (const out of [1, 2]) expect(Math.abs(heights.heightAt(x + ax * out, z + az * out) - y), `door ${id}, ${out} m out`).toBeLessThan(0.3);
  }
});

test("the bridge walk rises evenly to the terrace, faces up and out, and people stand on it", () => {
  const { p, y, w, doors } = mapped.decks[0]!;
  const [ax, az, bx, bz] = p as [number, number, number, number];
  const at = (t: number) => heights.heightAt(ax + (bx - ax) * t, az + (bz - az) * t);
  expect(at(0.999)).toBeCloseTo(y, 1);
  for (let t = 0.05; t < 0.95; t += 0.05) expect(at(t + 0.05) - at(t)).toBeCloseTo((y - at(0.01)) / 20, 1);
  // Level with the paving in front of it.
  const long = Math.hypot(bx - ax, bz - az);
  const before = heights.heightAt(ax - (bx - ax) / long, az - (bz - az) / long);
  expect(Math.abs(at(0.01) - before)).toBeLessThan(0.12);
  for (const near of [true, false]) {
    const shape = new Shape(near, seeded(3));
    new Decks(mapped.decks, heights, () => "0,0").build("0,0", shape);
    const { position, normal, index } = shape.parts.get("concrete")!;
    // Lines through the door in the side wall, and one just over it.
    const line = new Line(p);
    const [dx, dz, floor, , tall] = doors[0]!;
    const { s, left } = line.near(dx, dz);
    const { x: mx, z: mz, lx, lz } = line.spot(s);
    const rays = [0.1, tall / 2, tall - 0.1, tall + 0.2].map((up) => new Ray(new Vector3(mx + lx * Math.sign(left) * 6, floor + up, mz + lz * Math.sign(left) * 6), new Vector3(-lx, 0, -lz).multiplyScalar(Math.sign(left))));
    const hits = rays.map(() => 0);
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(position, index[i + k]! * 3)) as [Vector3, Vector3, Vector3];
      rays.forEach((ray, k) => { if (ray.intersectTriangle(a, b, c, true, new Vector3())) hits[k]!++; });
      const face = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      const middle = a.clone().add(b).add(c).divideScalar(3);
      const out = new Vector3(middle.x - (ax + bx) / 2, 0, middle.z - (az + bz) / 2);
      const across = Math.abs(out.x * (bz - az) - out.z * (bx - ax)) / long;
      if (across > w / 2 - 0.01) expect(face.dot(out)).toBeGreaterThan(0);
      else expect(face.y).toBeGreaterThan(0.99);
      expect(face.dot(new Vector3().fromArray(normal, index[i]! * 3))).toBeGreaterThan(0.99);
    }
    expect(hits).toEqual([0, 0, 0, 1]);
  }
});

  test("a person can walk the bridge walk from both ends, with no hole and no wall in the way", () => {
    // The mapped path: from the mall up the walk, over the terrace and along it.
    const way = [[78, 38.3], [84.6, 50.7], [94.5, 68.6], [97.5, 73.8], [100.6, 84.2], [101.9, 92.7]] as const;
    const spots: [number, number, number][] = [];
    way.slice(1).forEach(([bx, bz], i) => {
      const [ax, az] = way[i]!;
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.25);
      for (let k = 0; k < n; k++) {
        const [x, z] = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
        spots.push([x, heights.heightAt(x, z), z]);
      }
    });
    // A step this small works up and down alike.
    for (let i = 1; i < spots.length; i++) expect(Math.abs(spots[i]![1] - spots[i - 1]![1]), `at ${spots[i]}`).toBeLessThan(0.13);
    // Also at arm's length to both sides on the walk and where it meets the terrace.
    const line = new Line(mapped.decks[0]!.p);
    for (let s = 0.2; s < line.length + 3; s += 0.25) {
      const { x, z, lx, lz } = line.spot(line.length);
      const past = s - line.length;
      for (const side of [-3, -1.5, 1.5, 3]) {
        const [px, pz] = [x - lz * past + lx * side, z + lx * past + lz * side];
        const ahead = heights.heightAt(px - lz * 0.25, pz + lx * 0.25);
        expect(Math.abs(ahead - heights.heightAt(px, pz)), `at ${px}, ${pz}`).toBeLessThan(0.13);
      }
    }
    // Upright faces of City buildings and our own solids, against a body from a step's height to head height.
    const city = read<{ id: string; faces: [number, number, number][][] }[]>("city/buildings.json");
    const flat = (f: [number, number, number][]) => Math.abs(f.reduce((sum, [x, , z], i) => { const [u, , v] = f[(i + 1) % f.length]!; return sum + x * v - u * z; }, 0)) > 0.6;
    const walls = city.flatMap((b) => b.faces.map((f) => ({ id: b.id, f }))).filter(({ f }) => !flat(f) && f.some(([x, , z]) => x > 70 && x < 112 && z > 35 && z < 100));
    expect(walls.length).toBeGreaterThan(20);
    for (let i = 1; i < spots.length; i++) {
      const [[ax, y, az], [bx, , bz]] = [spots[i - 1]!, spots[i]!];
      for (const { id, f } of walls) {
        const [low, high] = [Math.min(...f.map((q) => q[1])), Math.max(...f.map((q) => q[1]))];
        if (high < y + 0.35 || low > y + 1.9 || high - low < 0.3) continue;
        f.forEach(([cx, , cz], k) => {
          const [dx, , dz] = f[(k + 1) % f.length]!;
          const side = (px: number, pz: number, qx: number, qz: number, x: number, z: number) => (qx - px) * (z - pz) - (qz - pz) * (x - px);
          const crossed = side(ax, az, bx, bz, cx, cz) * side(ax, az, bx, bz, dx, dz) < 0 && side(cx, cz, dx, dz, ax, az) * side(cx, cz, dx, dz, bx, bz) < 0;
          expect(crossed, `City wall of ${id} across the way at ${ax}, ${az}`).toBe(false);
        });
      }
    }
    for (const [x, y, z, w, h, d, t] of maker.plan(rough).blocks) {
      for (const [px, py, pz] of spots) {
        const [ox, oz] = [px - x, pz - z];
        const [u, v] = [ox * Math.cos(t) - oz * Math.sin(t), ox * Math.sin(t) + oz * Math.cos(t)];
        const hit = Math.abs(u) < w / 2 + 0.25 && Math.abs(v) < d / 2 + 0.25 && y + h / 2 > py + 0.35 && y - h / 2 < py + 1.9;
        expect(hit, `solid at ${x}, ${z}`).toBe(false);
      }
    }
  });

test("chunks have one part per look, near and far", () => {
  for (const near of [true, false]) {
    const parts = maker.chunk("3,4", near);
    expect(new Set(parts.map(([look]) => look)).size).toBe(parts.length);
    expect(parts.length).toBeGreaterThan(1);
    for (const [, { position, index }] of parts) expect(index.reduce((most, i) => Math.max(most, i), 0)).toBeLessThan(position.length / 3);
  }
});

describe("furniture", () => {
  const all = { ...KINDS, ...SIGN_KINDS };
  test("name boards show every word of every name, inside the board", () => {
    const boards = mapped.things.filter(({ k }) => k === "monolith");
    expect(boards.length).toBeGreaterThan(20);
    const text = vi.spyOn(Shape.prototype, "text");
    for (const board of boards) {
      text.mockClear();
      KINDS.monolith!.make(new Shape(true, seeded(5)), board);
      const lines = text.mock.calls.slice(0, text.mock.calls.length / 2);
      // The last line is the short name.
      expect(lines.slice(0, -1).map(([line]) => line).join(" ")).toBe(board.t);
      expect(lines.length).toBeLessThan(8);
      for (const { value } of text.mock.results) expect(value).toBeLessThan(0.93);
    }
    text.mockRestore();
  });

  test.each(Object.keys(all))("%s is a clean model that stands on the ground", (k) => {
    for (const near of [true, false]) {
      const shape = new Shape(near, seeded(5));
      all[k]!.make(shape, { k, x: 0, z: 0, h: 0, t: k === "sign" ? "stop:0:|name:1.57:MAIN ST NW" : "Science Theatres", c: k === "monolith" ? "ST" : undefined });
      let [low, corners] = [9, 0];
      for (const part of pack(shape).values()) {
        corners += part.index.length;
        expect(part.position.every(Number.isFinite) && part.normal.every(Number.isFinite)).toBe(true);
        expect(Math.max(...part.index)).toBeLessThan(part.position.length / 3);
        for (let i = 1; i < part.position.length; i += 3) low = Math.min(low, part.position[i]!);
        for (let i = 0; i < part.normal.length; i += 3) expect(Math.hypot(part.normal[i]!, part.normal[i + 1]!, part.normal[i + 2]!)).toBeCloseTo(1, 1);
      }
      expect(corners).toBeGreaterThan(0);
      expect(corners / 3).toBeLessThan(near ? 16000 : 4200);
      // The foot of a name board reaches deep, for slopes.
      expect(low).toBeGreaterThan(k === "monolith" ? -0.55 : -0.2);
      expect(low).toBeLessThan(0.13);
    }
  });
});
