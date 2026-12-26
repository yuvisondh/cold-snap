/*
 * Runs the whole module in Node, without a graphics card, and measures what one frame leaves for the garbage collector
 * and which frames take long.
 *   node web/src/vehicles/garbage.mjs [scene ...] [top]
 * Ends with an error when a scene makes more than LIMIT per frame. `top` also lists the functions that make the most.
 */
import { readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { getHeapStatistics } from "node:v8";
import { createServer } from "vite";

/** Bytes per frame, the timetable's own 25 to 30 KB included. Node needs about twice Chrome's memory for the same objects. */
const LIMIT = 150_000;
/** Camera x, z, the point it looks at, and the time. All at busy hours. */
const SCENES = {
  tower: [100, 32, 20, 28, "2026-12-14T12:33:46-07:00"],
  platform: [455.3, -181, 435.8, -227, "2026-12-14T09:35:36-07:00"],
  parking: [-452, -262, -480, -285, "2026-12-14T08:33:46-07:00"],
  street: [20.7, -317.7, 35.3, -316.1, "2026-12-14T17:31:00-07:00"],
};
const WARM = 600;
const FRAMES = 300;
const STEP = 1 / 60;

const args = process.argv.slice(2);
const names = args.filter((a) => a in SCENES);

// What the module needs of a browser: a canvas for the signs, and a clock that runs as fast as the frames.
const nothing = new Proxy(() => {}, { get: () => nothing, apply: () => undefined, set: () => true });
globalThis.window = globalThis;
globalThis.OffscreenCanvas = class { constructor(width, height) { Object.assign(this, { width, height }); } getContext() { return nothing; } };
const real = performance.now.bind(performance);
let clock = 0;
performance.now = () => clock;

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true, include: [] } });
const load = (name) => server.ssrLoadModule(`/src/${name}.ts`);
let failed = false;
try {
  const { MeshStandardNodeMaterial, PerspectiveCamera, Scene, WebGPUCoordinateSystem } = await server.ssrLoadModule("three/webgpu");
  const { Terrain } = await load("world/terrain");
  const { shared } = await load("world/shared");
  const { create } = await load("vehicles/index");
  const file = readFileSync("data/city/terrain.bin");
  const terrain = new Terrain(new Uint16Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)));
  const stalls = JSON.parse(readFileSync("data/city/streets.json", "utf8")).stalls.map(([x, z, heading]) => ({ x, z, heading }));
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 20_000);
  camera.coordinateSystem = WebGPUCoordinateSystem;
  camera.updateProjectionMatrix();
  const world = {
    tier: "laptop", terrain, camera, stalls, scene: new Scene(), time: 0, lamps: [], posts: [], solids: [], seats: [], traffic: [], trains: [], doors: [], walkers: [], platform: null, settings: {},
    material: () => new MeshStandardNodeMaterial(), heightAt: (x, z) => terrain.heightAt(x, z), snowAt: () => 0,
    weather: { temperature: -8, feelsLike: -13, windSpeed: 3, windFrom: 290, cloudCover: 0.4, precipitation: "none", intensity: 0, snowDepth: 0.2, wetness: 0 },
    player: { x: 0, y: 0, z: 0, heading: 0, speed: 0, indoors: false },
  };
  shared.snowCover.value = 1;
  const { update } = await create(world);
  const frame = () => {
    clock += STEP * 1000;
    world.time += STEP * 1000;
    const began = real();
    update(STEP);
    return real() - began;
  };
  const session = new Session();
  session.connect();
  for (const name of names.length ? names : Object.keys(SCENES)) {
    const [x, z, tx, tz, time] = SCENES[name];
    const y = terrain.heightAt(x, z) + 1.65;
    camera.position.set(x, y, z);
    camera.lookAt(tx, y, tz);
    camera.updateMatrixWorld();
    Object.assign(world.player, { x, y: y - 1.65, z });
    world.time = Date.parse(time);
    for (let i = 0; i < WARM; i++) frame();
    const slow = [];
    const before = getHeapStatistics().total_allocated_bytes;
    for (let i = 0; i < FRAMES; i++) frame();
    const bytes = (getHeapStatistics().total_allocated_bytes - before) / FRAMES;
    failed ||= bytes > LIMIT;
    // The profiler itself allocates, so it gets frames of its own.
    if (args.includes("top")) {
      await session.post("HeapProfiler.startSampling", { samplingInterval: 8192, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      for (let i = 0; i < FRAMES; i++) frame();
      const { profile } = await session.post("HeapProfiler.stopSampling");
      const sums = new Map();
      const walk = ({ callFrame, selfSize, children }, from) => {
        const name = callFrame.functionName || "(nameless)";
        sums.set(`${name}, from ${from}`, (sums.get(`${name}, from ${from}`) ?? 0) + selfSize);
        for (const child of children) walk(child, name);
      };
      walk(profile.head, "");
      for (const [key, sum] of [...sums].sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log(`${(sum / FRAMES / 1000).toFixed(1).padStart(8)} KB  ${key}`);
    }
    // Half an hour in steps of a second, to see what a new bus costs.
    for (let i = 0; i < 1800; i++) { world.time += 1000; slow.push(frame()); }
    slow.sort((a, b) => b - a);
    console.log(`${name.padEnd(9)} ${(bytes / 1000).toFixed(0).padStart(5)} KB a frame; ${world.traffic.length} on the road; slowest frames of half an hour ${slow.slice(0, 5).map((ms) => ms.toFixed(1)).join(", ")} ms`);
  }
  session.disconnect();
} finally {
  await server.close();
}
process.exit(failed ? 1 : 0);
