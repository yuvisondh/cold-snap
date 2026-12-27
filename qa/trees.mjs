/*
 * Checks that the pictures drawn for far plants have leaves in them, and not only bare wood.
 *   node qa/trees.mjs ["tier=phone" ...]        uses the last `vite build`
 * Reads the sheet of pictures itself, so light, weather and view do not matter. Fails when any kind has too few leaves. Reeds have none, only blades.
 * Looks at a free-standing elm from the side on a clear July afternoon, and fails when its lower leaves in the shade are much darker than those the sun reaches.
 * Then puts the picture of each shrub 21 m in front of the eye, where it takes over from the grown shape, in July and in October, and fails when it is a flat patch.
 */
import { preview } from "vite";
import { chromium } from "playwright-core";

/** Share of a picture that leaves must cover. The thinnest kind, see the printed list, has about twice as much. */
const LEAST = 0.04;
const SHRUBS = ["dogwood", "rose", "hedge", "juniper", "lilac"];
/** Least contrast (deviation / mean brightness) between single pixels of a shrub, its leaves, and between patches of 6 x 6, its light and dark sides.
 * Red and yellow leaves differ less in brightness than green ones. A smooth patch, light above and dark below, would have about 0.02 of the first. */
const DETAIL = { "07": 0.15, "10": 0.08 };
const TONES = 0.08;

/** The elm by Engineering, 19 m from any other tree: x, z, radius of the crown, and the height of its lower and upper edge. */
const ELM = { x: -101.17, z: -306.97, spread: 3.8, low: 3.5, high: 9.5 };
/** Least brightness of shaded leaves as a share of sunlit ones. Photos of the mall show about a third. */
const SHADED = 0.33;
/** Sides that differ less than this were not lit by the sun, and prove nothing. */
const SUNLIT = 0.8;

const server = await preview({ preview: { port: 0 }, logLevel: "error" });
const { port } = server.httpServer.address();
const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist"],
});
let failed = false;

/** Mean light of the leaves at the sunny top and low on the shaded side of the elm, both in one picture and so equally exposed. */
async function sides(options) {
  const { x, z, spread, low, high } = ELM;
  // At three the July sun stands in the south-west. Seen from the south-east, the sunny side is on the left.
  const [cx, cz] = [x + 16 * 0.77, z + 16 * 0.64];
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`http://localhost:${port}/?only=nature,weather&at=${cx},${cz},1.65&look=${x},6,${z}&time=2026-07-15T15:00-06:00&weather=clear&${options}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
  const picture = async () => {
    await page.evaluate(async () => { for (let i = 0; i < 40; i++) await new Promise(requestAnimationFrame); });
    return (await page.screenshot({ type: "png" })).toString("base64");
  };
  const full = await picture();
  const boxes = await page.evaluate(({ x, z, spread, low, high }) => {
    const { scene, camera } = window.world;
    for (const o of scene.children) if (["leaves", "sprays"].includes(o.name)) o.layers.disableAll();
    const at = (u, y) => { const p = camera.position.clone().set(x + 0.64 * u, y, z - 0.77 * u); p.y += camera.position.y - 1.65; return p.project(camera); };
    const middle = (low + high) / 2;
    return [[-0.9, 0, high, middle + 1], [0, 0.8, middle, low]].map(([a, b, top, bottom]) => {
      const [p, q] = [at(a * spread, top), at(b * spread, bottom)];
      return [(p.x + 1) * 640, (1 - p.y) * 360, (q.x + 1) * 640, (1 - q.y) * 360].map(Math.round);
    });
  }, ELM);
  const [sunny, shaded] = await page.evaluate(async ([boxes, ...pictures]) => {
    const [bare, leafy] = await Promise.all(pictures.map(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
      canvas.drawImage(image, 0, 0);
      return canvas.getImageData(0, 0, image.width, image.height);
    }));
    const linear = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return boxes.map(([left, top, right, bottom]) => {
      let [sum, count] = [0, 0];
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        const i = (y * leafy.width + x) * 4;
        const [a, b] = [leafy.data, bare.data];
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 40) continue;
        sum += 0.2126 * linear(a[i]) + 0.7152 * linear(a[i + 1]) + 0.0722 * linear(a[i + 2]);
        count++;
      }
      return count > 2000 ? sum / count : NaN;
    });
  }, [boxes, await picture(), full]);
  const share = shaded / sunny;
  const fault = share < SHADED ? `too dark, at least ${SHADED * 100}%` : share < SUNLIT ? "" : "the sun does not reach the sunny side";
  console.log(`elm in July, sunny leaves ${sunny.toFixed(3)}, shaded ${shaded.toFixed(3)}: ${(share * 100).toFixed(0)}%${fault && `\n  ${fault}`}`);
  failed ||= !!fault;
  await page.close();
}

/** Shows one shrub after the other alone at 21 m, and measures the pixels it changes. */
async function shrubs(month, options) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`http://localhost:${port}/?only=nature,weather&at=60,-20,1.65&look=60,0.8,-35&time=2026-${month}-10T14:00-06:00&weather=clear&${options}`);
  await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
  const settle = () => page.evaluate(async () => { for (let i = 0; i < 24; i++) await new Promise(requestAnimationFrame); });
  await settle();
  const show = (name) => page.evaluate((name) => {
    const { scene, camera } = window.world;
    const far = scene.getObjectByName("far plants");
    // Without a layer, because fallen leaves turn themselves visible again.
    for (const o of scene.children) if (o !== far && o.userData.module !== "lighting") o.layers.disableAll();
    const { names, first } = far.userData;
    const kind = names.indexOf(name);
    const [x, y, z] = camera.matrixWorld.elements.slice(12, 15);
    const { place, form, detail } = far.geometry.attributes;
    for (const [buffer, values] of [[place, [x, y - 1.65, z - 21, 1]], [form, [1, 1, first[kind], kind]], [detail, [0.5, 0.2, 0, 0]]]) {
      buffer.array.set(values);
      buffer.clearUpdateRanges();
      buffer.needsUpdate = true;
    }
    far.geometry.instanceCount = kind < 0 ? 0 : 1;
    // The part of the picture the shrub can reach: clouds move and change pixels too.
    const at = (u, v) => camera.position.clone().set(x + u, y - 1.65 + v, z - 21).project(camera);
    const [low, high] = [at(-1.7, 0), at(1.7, 2.7)];
    return [(low.x + 1) * 640, (1 - high.y) * 360, (high.x + 1) * 640, (1 - low.y) * 360].map(Math.round);
  }, name);
  const picture = async () => (await settle(), (await page.screenshot({ type: "png" })).toString("base64"));
  const flat = [];
  const line = [];
  for (const name of SHRUBS) {
    const box = await show("none");
    const empty = await picture();
    await show(name);
    const [detail, tones, size] = await page.evaluate(async ([box, ...pictures]) => {
      const [back, front] = await Promise.all(pictures.map(async (data) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
        canvas.drawImage(image, 0, 0);
        return canvas.getImageData(0, 0, image.width, image.height);
      }));
      const { width } = front;
      const [left, top, right, bottom] = box;
      const own = [];
      const patches = new Map();
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        const i = (y * width + x) * 4;
        const [a, b] = [front.data, back.data];
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 30) continue;
        const light = 0.3 * a[i] + 0.6 * a[i + 1] + 0.1 * a[i + 2];
        own.push(light);
        const key = `${Math.floor(x / 6)},${Math.floor(y / 6)}`;
        patches.set(key, [...(patches.get(key) ?? []), light]);
      }
      const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
      const contrast = (list) => Math.sqrt(mean(list.map((v) => (v - mean(list)) ** 2))) / mean(list);
      const full = [...patches.values()].filter((p) => p.length > 24);
      const inner = full.flatMap((p) => { const m = mean(p); return p.map((v) => (v - m) / m); });
      return [Math.sqrt(mean(inner.map((v) => v * v))), contrast(full.map(mean)), own.length];
    }, [box, empty, await picture()]);
    line.push(`${name} ${detail.toFixed(2)}/${tones.toFixed(2)} (${size} pixels)`);
    if (!(detail > DETAIL[month] && tones > TONES)) flat.push(name);
  }
  console.log(`shrubs at 21 m, month ${month}, leaves/tones: ${line.join(", ")}${flat.length ? `\n  flat: ${flat.join(", ")}` : ""}`);
  failed ||= flat.length > 0;
  await page.close();
}

try {
  for (const options of process.argv.length > 2 ? process.argv.slice(2) : [""]) {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.log("  error:", String(e).slice(0, 300)));
    await page.goto(`http://localhost:${port}/?only=nature&${options}`);
    await page.waitForSelector("body[data-ready]", { state: "attached", timeout: 60000 });
    const kinds = await page.evaluate(async () => {
      const { scene, renderer } = window.world;
      const { target, rows, names, first } = scene.getObjectByName("far plants").userData;
      const { width, height } = target;
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
      const [stride, tall] = [pixels.length / height, height / rows];
      const leaves = new Array(rows).fill(0);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[y * stride + x * 4 + 2] > 127) leaves[Math.floor(y / tall)] += 1 / (width * tall);
      // Two kinds may share their shapes: a kind ends where the next other shape begins.
      return names.map((name, i) => [name, Math.min(...leaves.slice(first[i], first.slice(i).find((f) => f > first[i])))]);
    });
    const bare = kinds.filter(([name, share]) => share < LEAST && name !== "reed").map(([name]) => name);
    console.log(`${options || "laptop"}: ${kinds.map(([name, share]) => `${name} ${(share * 100).toFixed(0)}%`).join(", ")}${bare.length ? `\n  too few leaves: ${bare.join(", ")}` : ""}`);
    failed ||= bare.length > 0;
    await page.close();
    if (!options.includes("tier=phone")) await sides(options);
    if (!options.includes("tier=phone")) for (const month of ["07", "10"]) await shrubs(month, options);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
