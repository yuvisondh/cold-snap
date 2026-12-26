/*
 * Opens the site once, moves the camera from place to place and saves pictures of the station and the traffic.
 *   node web/src/vehicles/look.mjs <folder> [scene ...] [only=... tier=phone backend=webgl]
 * Scenes are listed below. Prints what each picture costs, in total and for this module alone.
 */
import { build, preview } from "vite";
import { chromium } from "playwright-core";

const DAY = "2026-12-14T09:35:46-07:00"; // northbound train at the platform
const SOUTH = "2026-12-14T09:33:46-07:00"; // southbound train at the platform
const NIGHT = "2026-12-14T17:35:46-07:00"; // southbound train at the platform
const NOON = "2026-12-14T12:33:46-07:00";
/** Camera x, z, eye height; the point it looks at as x, height above ground, z; time; weather preset. */
const SCENES = {
  bridge: [[412.7, -239, 7.8], [449.5, 2.5, -189.3], SOUTH, "clear"],
  platform: [[455.3, -181, 1.7], [435.8, 2.6, -227], DAY, "clear"],
  under: [[427.4, -240.9, 1.7], [452, 1.5, -190], SOUTH, "clear"],
  road: [[436, -196, 1.7], [431, 3, -215], SOUTH, "clear"],
  campus: [[358.5, -222.4, 2], [427, 5, -241], DAY, "clear"],
  east: [[463, -238, 1.7], [431, 5, -229], SOUTH, "clear"],
  high: [[395, -170, 60], [434, 0, -226], DAY, "clear"],
  upstairs: [[420.8, -241.5, 7.7], [433, 5.5, -228], DAY, "clear"],
  night: [[455.3, -181, 1.7], [435.8, 2.6, -227], NIGHT, "clear"],
  nightbridge: [[412.7, -239, 7.8], [449.5, 2.5, -189.3], NIGHT, "wet"],
  snow: [[455.3, -181, 1.7], [435.8, 2.6, -227], SOUTH, "snow"],
  snowroad: [[436, -196, 1.7], [431, 3, -215], SOUTH, "snowy"],
  rain: [[412.7, -239, 7.8], [449.5, 2.5, -189.3], DAY, "rain"],
  overpass: [[262, -540, 1.7], [240, 6, -568], NOON, "clear"],
  parking: [[262, 118, 1.7], [240, 1, 100], NOON, "clear"],
  cars: [[0, 0, 0], [0, 0, 0], NOON, "clear"],
  bus: [[0, 0, 0], [0, 0, 0], NOON, "clear"],
};
const WEATHER = {
  clear: { cloudCover: 0.15, snowDepth: 0, wetness: 0, precipitation: "none", temperature: -4 },
  wet: { temperature: 3, feelsLike: 1, cloudCover: 0.5, precipitation: "none", snowDepth: 0, wetness: 0.8 },
  rain: { temperature: 9, feelsLike: 7, cloudCover: 1, precipitation: "rain", intensity: 0.6, snowDepth: 0, wetness: 1 },
  snow: { temperature: -12, feelsLike: -19, cloudCover: 1, precipitation: "snow", intensity: 0.6, snowDepth: 0.18, wetness: 0 },
  snowy: { temperature: -9, feelsLike: -14, cloudCover: 0.3, precipitation: "none", snowDepth: 0.2, wetness: 0 },
};

const [folder, ...rest] = process.argv.slice(2);
const options = rest.filter((a) => a.includes("=")).join("&");
const names = rest.filter((a) => !a.includes("="));
const phone = options.includes("tier=phone");
await build({ logLevel: "error" });
const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const { port } = server.httpServer.address();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
let failed = false;
try {
  const page = await browser.newPage(phone ? { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 720 } });
  page.on("console", (m) => m.type() === "error" && ((failed = true), console.log("  error:", m.text().slice(0, 300))));
  page.on("pageerror", (e) => ((failed = true), console.log("  error:", String(e).slice(0, 300))));
  const began = Date.now();
  await page.goto(`http://localhost:${port}/?at=436,-196&look=431,3,-215&${options}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 120000 });
  console.log(`ready after ${((Date.now() - began) / 1000).toFixed(0)} s`);
  // The fixed view sets the camera every frame through these two calls; here they take the scene's place instead.
  await page.evaluate(() => {
    const { camera, heightAt } = window.world;
    const [place, turn] = [camera.position.set.bind(camera.position), camera.lookAt.bind(camera)];
    window.shot = { at: [436, -196, 1.7], look: [431, 3, -215] };
    camera.position.set = () => place(shot.at[0], heightAt(shot.at[0], shot.at[1]) + shot.at[2], shot.at[1]);
    camera.lookAt = () => turn(shot.look[0], heightAt(shot.look[0], shot.look[2]) + shot.look[1], shot.look[2]);
  });
  const frames = (n) => page.evaluate((k) => new Promise((done) => {
    const next = () => (k-- > 0 ? requestAnimationFrame(next) : done());
    next();
  }), n);
  for (const name of names.length ? names : Object.keys(SCENES)) {
    const [at, look, time, weather] = SCENES[name];
    await page.evaluate(([at, look, time, weather, name]) => {
      const { world, vehicles, shot } = window;
      Object.assign(shot, { at, look });
      world.time = time - 6000;
      world.weatherWish = { ...world.weather, ...weather };
      if (name === "bus") {
        // Follow whichever bus is nearest to campus, from the pavement ahead of it.
        const near = [...vehicles.buses.all.values()].map((b) => ({ b, p: b.line.at(b.s + 11) })).sort((a, b) => Math.hypot(a.p.x, a.p.z) - Math.hypot(b.p.x, b.p.z))[0];
        if (near) Object.assign(shot, { at: [near.p.x - near.p.dz * 5, near.p.z + near.p.dx * 5, 1.7], look: [near.p.x - near.p.dx * 14, 1.4, near.p.z - near.p.dz * 14] });
      }
      if (name === "cars") {
        // Every kind of car side by side on the Lot next to the arts buildings.
        const [x, z] = [262, 100];
        Object.assign(shot, { at: [x + 4, z + 7.5, 1.6], look: [x + 4, 0.6, z] });
      }
    }, [at, look, Date.parse(time), WEATHER[weather], name]);
    await frames(phone ? 60 : 90);
    if (name === "cars") {
      await page.evaluate(() => {
        const list = vehicles.parked();
        const [x, z] = [262, 100];
        list.splice(0, list.length, ...["sedan", "suv", "pickup", "van", "plow"].flatMap((kind, i) => [0, 1].map((row) => {
          const turn = (row ? 2.5 : 0.5) + i * 0.02;
          const [px, pz] = [x - 3.4 + i * 3.7, z - row * 7.5];
          return { key: `show${i}${row}`, kind, rise: 0, back: { x: px, y: world.heightAt(px, pz), z: pz, dx: Math.sin(turn), dz: Math.cos(turn) }, paint: [[0.5, 0.02, 0.02, 0.2], [0.75, 0.75, 0.73, 0.35], [0.02, 0.05, 0.12, 0.1], [0.3, 0.31, 0.33, 0.5], [0.7, 0.7, 0.68, 0.4]][(i + row) % 5] };
        })));
      });
      await frames(30);
    }
    const count = () => page.evaluate(() => ({ draws: world.renderer.info.render.drawCalls, triangles: world.renderer.info.render.triangles }));
    const all = await count();
    await page.screenshot({ path: `${folder}/${name}.jpg`, type: "jpeg", quality: 90 });
    await page.evaluate(() => vehicles.show(false));
    await frames(2);
    const without = await count();
    await page.evaluate(() => vehicles.show(true));
    console.log(`${name}: ${all.draws} draws, ${(all.triangles / 1e6).toFixed(2)}M triangles; vehicles alone ${all.draws - without.draws} draws, ${Math.round((all.triangles - without.triangles) / 1000)}k triangles`);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
