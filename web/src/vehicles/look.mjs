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
const JULY = "2026-07-15T15:00:46-06:00";
const ARRIVE = "2026-12-14T09:35:26-07:00"; // northbound train running into the station
/** Camera x, z, eye height; the point it looks at as x, height above ground, z; time; weather preset. */
const SCENES = {
  bridge: [[412.7, -239, 7.8], [449.5, 2.5, -189.3], SOUTH, "clear"],
  platform: [[455.3, -181, 1.7], [435.8, 2.6, -227], DAY, "clear"],
  platformjuly: [[455.3, -181, 1.7], [435.8, 2.6, -227], "2026-07-15T15:01:50-06:00", "warm"],
  platformwinter: [[455.3, -181, 1.7], [435.8, 2.6, -227], "2027-01-12T12:33:50-07:00", "snowy"],
  under: [[427.4, -240.9, 1.7], [452, 1.5, -190], SOUTH, "clear"],
  road: [[436, -196, 1.7], [431, 3, -215], SOUTH, "clear"],
  campus: [[374, -236, 1.7], [425, 5, -231], DAY, "clear"],
  stairs: [[424, -247, 1.7], [436, 2, -224], DAY, "clear"],
  east: [[463, -238, 1.7], [431, 5, -229], SOUTH, "clear"],
  high: [[395, -170, 60], [434, 0, -226], DAY, "clear"],
  upstairs: [[420.8, -241.5, 7.7], [433, 5.5, -228], DAY, "clear"],
  night: [[455.3, -181, 1.7], [435.8, 2.6, -227], NIGHT, "clear"],
  nightbridge: [[412.7, -239, 7.8], [449.5, 2.5, -189.3], NIGHT, "wet"],
  snow: [[455.3, -181, 1.7], [435.8, 2.6, -227], SOUTH, "snow"],
  snowroad: [[436, -196, 1.7], [431, 3, -215], SOUTH, "snowy"],
  rain: [[412.7, -239, 7.8], [449.5, 2.5, -189.3], DAY, "rain"],
  busjuly: [[-283.2, 385.6, 1.7], [-269.2, 1.4, 390.1], "2026-07-15T12:31:22-06:00", "warm"],
  busrain: [[-283.2, 385.6, 1.7], [-269.2, 1.4, 390.1], "2026-10-14T12:31:22-06:00", "rain"],
  bussnow: [[-283.2, 385.6, 1.7], [-269.2, 1.4, 390.1], "2026-12-14T12:31:22-07:00", "snow"],
  spray: [[0, 0, 0], [0, 0, 0], "2026-10-14T12:33:46-06:00", "rain"],
  overpass: [[262, -540, 1.7], [240, 6, -568], NOON, "clear"],
  parking: [[-452, -262, 1.7], [-480, 1, -285], NOON, "clear"],
  lotjuly: [[-452, -262, 1.7], [-480, 1, -285], JULY, "warm"],
  carjuly: [[-135.2, 238.1, 1.6], [-133.2, 0.75, 234], JULY, "warm"],
  carwinter: [[-135.2, 238.1, 1.6], [-133.2, 0.75, 234], NOON, "snowy"],
  carrain: [[-135.2, 238.1, 1.6], [-133.2, 0.75, 234], "2026-10-14T16:30:46-06:00", "rain"],
  screenrain: [[-134.9, 235.4, 1.75], [-133.7, 1.3, 234.1], "2026-10-14T16:30:46-06:00", "rain"],
  screenwinter: [[-134.9, 235.4, 1.75], [-133.7, 1.3, 234.1], NOON, "snowy"],
  cars: [[0, 0, 0], [0, 0, 0], NOON, "clear"],
  carsjuly: [[0, 0, 0], [0, 0, 0], JULY, "warm"],
  bus: [[-283.2, 385.6, 1.7], [-269.2, 1.4, 390.1], "2026-12-14T12:31:22-07:00", "clear"],
  longbus: [[-43.4, -421.5, 1.7], [-55, 1.4, -428.1], "2026-12-14T12:34:32-07:00", "clear"],
  tower: [[100, 32, 1.65], [20, 28, 53], NOON, "snowy"],
  towerjuly: [[100, 32, 1.65], [20, 28, 53], JULY, "warm"],
  train: [[462, -196, 1.7], [448, 2, -205], ARRIVE, "clear"],
  turn: [[0, 0, 0], [0, 0, 0], NOON, "clear"],
};
/** Scenes that show something on the move: seconds to wait before each picture. */
const MOVING = { spray: [0, 0.4], train: [0, 4, 5, 8, 22, 4], turn: [0, 1.2, 1.2, 1.2] };
const WEATHER = {
  clear: { cloudCover: 0.15, snowDepth: 0, wetness: 0, precipitation: "none", temperature: -4 },
  warm: { cloudCover: 0.15, snowDepth: 0, wetness: 0, precipitation: "none", temperature: 24, feelsLike: 24 },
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
    // Eye heights count from the City terrain: the drawn ground has a trench along the tracks.
    const { camera } = window.world;
    const heightAt = (x, z) => window.world.terrain.heightAt(x, z);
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
      if (name.startsWith("cars")) {
        // Every kind of car side by side on the Lot next to the arts buildings.
        const [x, z] = [262, 100];
        Object.assign(shot, { at: [x + 4, z + 7.5, 1.6], look: [x + 4, 0.6, z] });
      }
    }, [at, look, Date.parse(time), WEATHER[weather], name]);
    await frames(phone ? 60 : 90);
    if (/bus/.test(name)) {
      // Waits up to 20 s for the bus to stand at this stop with open doors.
      const found = await page.evaluate(async () => {
        for (let k = 0; k < 40; k++) {
          for (const bus of vehicles.buses.all.values()) {
            const { x, z } = bus.line.at(bus.s);
            if (bus.doors > 0.9 && Math.hypot(x - shot.look[0], z - shot.look[2]) < 15) return `route ${bus.route} after ${k / 2} s`;
          }
          await new Promise((done) => setTimeout(done, 500));
        }
        return "none at the stop";
      });
      console.log("  bus:", found);
      await frames(4);
    }
    if (name.startsWith("cars")) {
      await page.evaluate(() => {
        const list = vehicles.parked();
        const [x, z] = [262, 100];
        list.splice(0, list.length, ...["sedan", "suv", "pickup", "van", "plow"].flatMap((kind, i) => [0, 1].map((row) => {
          const turn = (row ? 2.5 : 0.5) + i * 0.02;
          const [px, pz] = [x - 3.4 + i * 3.7, z - row * 7.5];
          return { key: `show${i}${row}`, kind, rise: 0, settled: true, stood: null, back: { x: px, y: world.heightAt(px, pz), z: pz, dx: Math.sin(turn), dz: Math.cos(turn) }, paint: [[0.5, 0.02, 0.02, 0.2], [0.75, 0.75, 0.73, 0.35], [0.02, 0.05, 0.12, 0.1], [0.3, 0.31, 0.33, 0.5], [0.7, 0.7, 0.68, 0.4]][(i + row) % 5] };
        })));
      });
      await frames(30);
    }
    if (MOVING[name]) {
      for (const [k, wait] of MOVING[name].entries()) {
        await page.waitForTimeout(wait * 1000);
        const now = await page.evaluate(([name, first]) => {
          const place = ({ line, s }) => line.at(s);
          if (first && name === "turn") {
            // The moving bus with the sharpest bend a little ahead of it, seen from inside the bend.
            let best = 0.6;
            window.watched = null;
            for (const bus of vehicles.buses.all.values()) for (let d = 12; d < 60; d += 3) {
              const [a, b, p] = [bus.line.at(bus.s + d - 8), bus.line.at(bus.s + d + 8), bus.line.at(bus.s + d)];
              const bend = Math.atan2(a.dx * b.dz - a.dz * b.dx, a.dx * b.dx + a.dz * b.dz);
              if (bus.v < 2 || Math.abs(bend) < best || Math.abs(p.x) > 560 || Math.abs(p.z) > 640) continue;
              best = Math.abs(bend);
              window.watched = bus;
              const side = Math.sign(bend) * -1;
              Object.assign(shot, { at: [p.x - p.dz * side * 22, p.z + p.dx * side * 22, 5], look: [p.x, 1, p.z] });
            }
          }
          if (first && name === "spray") {
            // Behind and beside the fastest vehicle that is well inside the campus; the camera stays, the vehicle drives on.
            const all = [...vehicles.buses.all.values()].map((b) => ({ v: b.v, long: 12, key: `bus ${b.route}`, p: b.line.at(b.s), line: b.line, s: b.s, doors: 0 }))
              .concat(vehicles.traffic.cars.map((c) => ({ v: c.v, long: c.length, key: `car ${c.id}`, p: vehicles.traffic.at(c, c.length / 2), doors: 0 })));
            window.watched = all.filter(({ p }) => Math.abs(p.x) < 560 && Math.abs(p.z) < 640).sort((a, b) => b.v + b.long / 4 - a.v - a.long / 4)[0];
            const { p } = watched;
            watched.line ??= { at: () => p };
            Object.assign(shot, { at: [p.x - p.dx * 7 - p.dz * 5, p.z - p.dz * 7 + p.dx * 5, 1.6], look: [p.x + p.dx * 6, 0.8, p.z + p.dz * 6] });
          }
          if (first && name === "train") window.watched = [...vehicles.trains.all.values()].sort((a, b) => Math.hypot(place(a).x - 445, place(a).z + 205) - Math.hypot(place(b).x - 445, place(b).z + 205))[0];
          if (!window.watched) return "nothing to watch";
          const p = place(watched);
          return `${watched.key ?? watched.id} at ${p.x.toFixed(1)}, ${p.z.toFixed(1)}, ${watched.v.toFixed(1)} m/s, doors ${watched.doors.toFixed(2)}, ${new Date(world.time).toISOString()}`;
        }, [name, k === 0]);
        await frames(2);
        await page.screenshot({ path: `${folder}/${name}${k + 1}.jpg`, type: "jpeg", quality: 88 });
        console.log(`  ${name}${k + 1}: ${now}`);
      }
    }
    // Shadows are refreshed in turns, so one frame says little: the average of twelve.
    const count = () => page.evaluate(() => new Promise((done) => {
      const sum = { draws: 0, triangles: 0 };
      let k = 0;
      const next = () => {
        const { drawCalls, triangles } = world.renderer.info.render;
        if (k++) (sum.draws += drawCalls / 12), (sum.triangles += triangles / 12);
        if (k > 12) done(sum); else requestAnimationFrame(next);
      };
      requestAnimationFrame(next);
    }));
    const all = await count();
    await page.screenshot({ path: `${folder}/${name}.jpg`, type: "jpeg", quality: 90 });
    await page.evaluate(() => vehicles.show(false));
    await frames(2);
    const without = await count();
    await page.evaluate(() => vehicles.show(true));
    if (name.startsWith("tower")) {
      for (const part of ["station", "tracks", "overpass", "trains", "buses", "cars", "shadows"]) {
        await page.evaluate((part) => vehicles.show(false, part), part);
        await frames(2);
        const rest = await count();
        await page.evaluate((part) => vehicles.show(true, part), part);
        console.log(`  ${part}: ${(all.draws - rest.draws).toFixed(0)} draws, ${((all.triangles - rest.triangles) / 1000).toFixed(1)}k triangles`);
      }
    }
    console.log(`${name}: ${all.draws.toFixed(0)} draws, ${(all.triangles / 1e6).toFixed(2)}M triangles; vehicles alone ${(all.draws - without.draws).toFixed(0)} draws, ${Math.round((all.triangles - without.triangles) / 1000)}k triangles`);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
