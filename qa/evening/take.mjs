/*
 * Pictures for the evening of the daily round: one view by day, in gold light, at dusk and at night, and at night twice more, with every
 * room dark and with every room lit. A last one says which pixel belongs to which room. The site itself is not changed: the build
 * for these pictures goes to its own folder and gets a switch for the lamps and a picture of the rooms' numbers.
 *   node qa/evening/take.mjs <folder> <snow | july | list.json> [reuse]
 * The list: [{ file, at, look, fov, region, time, weather, lamps, rooms, wide, high, sharp }]. `lamps`: 0 all dark, 1 all lit, left out as usual.
 * `rooms`: a file for the numbers. `fov`: degrees from top to bottom. `region`: only this part of the view, [left, top, width, height] as shares of it,
 * so a near picture lies exactly over the far one it is cut from.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { shots as of } from "./views.mjs";
import { settled } from "../settled.mjs";

const [folder, listed, reuse] = process.argv.slice(2);
const shots = listed.endsWith(".json") ? JSON.parse(readFileSync(listed, "utf8")) : of(listed);
const swap = (code, pairs) => pairs.reduce((all, [from, to]) => {
  if (all.split(from).length !== 2) throw new Error(`The source has changed, look here again: ${from}`);
  return all.replace(from, to);
}, code);
const switches = {
  name: "evening", enforce: "pre",
  transform(code, id) {
    if (id.endsWith("/materials/glass.ts")) return swap(code, [
      ["const STOREY = 3.9;", `import { uniform as evenly, MeshBasicNodeMaterial as Flat } from "three/webgpu";\nimport { uniform as number } from "three/tsl";\nexport const lamps = number(-1);
// Red: the number of the room. Green and blue: how far from its left wall and from its floor, so a room ends where they start again.
export function roomNumbers(framed: boolean): any {
  const m = new Flat();
  m.colorNode = Fn(() => { const c = surfaceUv().toVar(); return vec3(surfaceWear().a.mul(0.98).add(0.02), (framed ? fract(c.x.div(4.5)).mul(4.5) : c.x.max(0)).div(8).min(1), fract(c.y.div(3.9))); })();
  return m;
}
const STOREY = 3.9;`.replace('import { uniform as evenly, MeshBasicNodeMaterial as Flat }', "import { MeshBasicNodeMaterial as Flat }")],
      ["const lit = step(luck(9), mix(float(0.42), float(0.56), shared.night)).toVar();", "const lit = select(lamps.lessThan(-0.5), step(luck(9), mix(float(0.42), float(0.56), shared.night)), lamps).toVar();"],
    ]);
    // A narrow lens looks closer, so the houses have to be made for it.
    if (id.endsWith("/buildings/index.ts")) return swap(code, [["return Math.hypot(gap(x,", "return ((window as any).closer ?? 1) * Math.hypot(gap(x,"], ["loading.size < 2", "loading.size < 6"]]);
    if (id.endsWith("/world/app.ts")) return swap(code, [
      ["type Create = ", `import { lamps, roomNumbers } from "../materials/glass";\nimport { MeshBasicNodeMaterial, NearestFilter, RenderTarget, Color } from "three/webgpu";\ntype Create = `],
      ["Object.assign(window, { world, show });", `
  const glass = roomNumbers(false), curtain = roomNumbers(true), wall = new MeshBasicNodeMaterial({ color: 0 });
  const rooms = async (wide: number, high: number) => {
    const target = new RenderTarget(wide, high, { minFilter: NearestFilter, magFilter: NearestFilter }), kept: (() => void)[] = [];
    const of = (m: any) => (/^curtainwall/.test(m?.name) ? curtain : /^glass/.test(m?.name) ? glass : wall);
    world.scene.traverse((o: any) => {
      if (!o.isMesh) return;
      const names = [o.material].flat().map((m: any) => m?.name ?? "");
      // Only houses: what stands in front of a window looks the same with and without lamps, so it does no harm.
      const house = names.some((n: string) => /^(curtainwall|glass)(#|$)/.test(n)) || ((o as any).userData.house) || (names.every((n: string) => n.endsWith("#vertex")) && !o.isInstancedMesh && o.geometry.hasAttribute("tint"));
      const was = o.material, seen = o.visible;
      kept.push(() => { o.material = was; o.visible = seen; });
      if (house) o.material = Array.isArray(was) ? was.map(of) : of(was);
      else o.visible = false;
    });
    const back = world.scene.background, before = renderer.getClearColor(new Color()).clone();
    world.scene.background = null; renderer.setClearColor(0, 1); renderer.setRenderTarget(target);
    await renderer.renderAsync(world.scene, world.camera);
    renderer.setRenderTarget(null); renderer.setClearColor(before, 1); world.scene.background = back; kept.forEach((undo) => undo());
    const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, wide, high);
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  };
  Object.assign(window, { world, show, lamps, rooms, stop: () => renderer.setAnimationLoop(null) });`],
    ]);
    return null;
  },
};
const out = "../dist/evening";
if (!reuse) await build({ logLevel: "error", plugins: [switches], build: { outDir: out, emptyOutDir: true } });
const server = await preview({ preview: { port: 0 }, build: { outDir: out }, logLevel: "error" });
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"] });
const problems = new Set();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => problems.add(String(e).slice(0, 300)));
  page.on("console", (m) => m.type() === "error" && problems.add(m.text().slice(0, 300)));
  const options = ({ at, look, time, weather }) => `at=${at}&look=${look}&time=${time}&weather=${weather}`;
  // Nobody walks or drives: with somebody in the way two pictures of the same view would differ.
  await page.goto(`http://localhost:${server.httpServer.address().port}/?only=weather,buildings,interiors,streets,dressing,nature,distance&${options(shots[0])}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 90000 });
  let last = options(shots[0]);
  for (const shot of shots) {
    const { file, fov = 60, region = [0, 0, 1, 1], lamps = -1, rooms, wide = 1280, high = 720, sharp: scale = 1 } = shot, wish = options(shot);
    await page.setViewportSize({ width: wide, height: high });
    await page.evaluate(([fov, region, lamps, scale, wide, high]) => {
      const { camera, renderer, settings } = window.world;
      settings.quality = "high"; window.lamps.value = lamps; window.closer = (region[3] * Math.tan((fov * Math.PI) / 360)) / Math.tan(Math.PI / 6);
      Object.defineProperty(camera, "fov", { configurable: true, get: () => fov, set: () => {} });
      renderer.setPixelRatio(scale); renderer.setSize(wide, high); camera.aspect = wide / high;
      camera.setViewOffset(wide, high, region[0] * wide, region[1] * high, region[2] * wide, region[3] * high);
    }, [fov, region, lamps, scale, wide, high]);
    if (wish !== last) {
      await page.evaluate((o) => window.show(o), wish);
      await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
    }
    last = wish;
    await settled(page, 20000);
    await page.waitForTimeout(1200);
    if (file) {
      const png = await page.screenshot({ type: "png", timeout: 60000 });
      let image = sharp(png);
      if (scale === 1) image = image.resize(wide, high);
      await (file.endsWith(".png") ? image.png() : image.jpeg({ quality: 88 })).toFile(`${folder}/${file}`);
    }
    if (rooms) {
      const [w, h] = [wide * scale, high * scale], data = Buffer.from(await page.evaluate(async ([w, h]) => {
        const all = await window.rooms(w, h); let text = "";
        for (let i = 0; i < all.length; i += 32768) text += String.fromCharCode(...all.subarray(i, i + 32768));
        return btoa(text);
      }, [w, h]), "base64");
      await sharp(data, { raw: { width: w, height: h, channels: data.length / (w * h) } }).removeAlpha().png().toFile(`${folder}/${rooms}`);
    }
    console.log("done", file ?? "", rooms ?? "");
  }
} catch (e) { console.log("FAILED", String(e).slice(0, 600)); } finally { await browser.close(); await server.close(); }
for (const p of problems) console.log("problem:", p);
process.exit(0);
